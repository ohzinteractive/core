import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type ColorSpace, Mesh, NoColorSpace, PlaneGeometry, RenderTarget, SRGBColorSpace } from 'three';
import { color } from 'three/tsl';
import { MeshBasicNodeMaterial } from 'three/webgpu';

import { CameraManager } from '../../src/CameraManager';
import { Graphics } from '../../src/Graphics';
import { SceneManager } from '../../src/SceneManager';
import { BaseRender } from '../../src/render_mode/BaseRender';
import { NormalRender } from '../../src/render_mode/NormalRender';
import { UnrealBloomRender } from '../../src/render_mode/UnrealBloomRender';
import { AbstractScene } from '../../src/scenes/AbstractScene';
import { type Backend, BACKENDS, create_harness, type Harness, type Pixels, SIZE } from '../helpers/webgpu_harness';

// An 8x8 white quad spanning pixels 12..20 on both axes, counted from the top left corner.
const QUAD_CENTER = { x: 16, y: 16 };
// 2px outside the quad edge. One probe per blur pass direction.
const HORIZONTAL_GLOW_PROBE = { x: 22, y: 16 };
const VERTICAL_GLOW_PROBE = { x: 16, y: 22 };
// Where the quad and its near glow would land if the image were flipped vertically.
const MIRRORED_PROBE = { x: 16, y: 48 };
const MIRRORED_GLOW_PROBE = { x: 22, y: 48 };

const CONFIGURATIONS = [
  { name: 'default', antialiasing: false, half_float: false, high_pass: false },
  { name: 'antialiasing', antialiasing: true, half_float: false, high_pass: false },
  { name: 'half float', antialiasing: false, half_float: true, high_pass: false },
  { name: 'luminosity high pass', antialiasing: false, half_float: false, high_pass: true },
  { name: 'everything enabled', antialiasing: true, half_float: true, high_pass: true }
];

const TARGET_OPTIONS = [
  { half_float: false, high_pass: false },
  { half_float: false, high_pass: true },
  { half_float: true, high_pass: false },
  { half_float: true, high_pass: true }
];

function build_scene(): AbstractScene
{
  const scene = new AbstractScene({ name: 'unreal_bloom_test', compilators: {} });
  const quad = new Mesh(new PlaneGeometry(8, 8), new MeshBasicNodeMaterial({ color: 0xffffff }));

  quad.position.set(QUAD_CENTER.x - SIZE / 2, SIZE / 2 - QUAD_CENTER.y, 0);
  scene.add(quad);

  return scene;
}

function create_bloom({ antialiasing = false, half_float = false, high_pass = false } = {})
{
  return new UnrealBloomRender(antialiasing, half_float, high_pass);
}

// Reports the arguments of every call to a method, and lets the call through.
function observe(target: any, method: string, on_call: (...args: any[]) => void): void
{
  const original = target[method].bind(target);

  vi.spyOn(target, method).mockImplementation((...args: any[]) =>
  {
    on_call(...args);
    return original(...args);
  });
}

// Collects the sample count of every multisampled allocation from now on, taken from the calls
// that reach the GPU: RenderTarget.samples does not tell what a backend makes of it.
function record_multisampled_storage(harness: Harness, backend: Backend): number[]
{
  const sample_counts: number[] = [];

  if (backend.force_webgl)
  {
    // Asking for 1 sample already counts, because the driver may round it up.
    const record = (samples: number) =>
    {
      if (samples > 0) sample_counts.push(samples);
    };

    const gl = harness.renderer.getContext() as unknown as WebGL2RenderingContext;
    observe(gl, 'renderbufferStorageMultisample', (_target, samples) => record(samples));

    // Where this extension exists, three multisamples through it instead.
    const extension = gl.getExtension('WEBGL_multisampled_render_to_texture');
    if (extension !== null)
    {
      observe(extension, 'renderbufferStorageMultisampleEXT', (_target, samples) => record(samples));
      observe(extension, 'framebufferTexture2DMultisampleEXT', (...args) => record(args[5]));
    }
  }
  else
  {
    const device = (harness.renderer.backend as unknown as { device: GPUDevice }).device;
    observe(device, 'createTexture', ({ sampleCount }: GPUTextureDescriptor) =>
    {
      if (sampleCount > 1) sample_counts.push(sampleCount);
    });
  }

  return sample_counts;
}

for (const backend of BACKENDS)
{
  describe(`UnrealBloomRender on WebGPURenderer (${backend.name} backend)`, () =>
  {
    let harness: Harness;

    beforeEach(async() =>
    {
      harness = await create_harness(backend);
      SceneManager.current = build_scene();
    });

    afterEach(() =>
    {
      harness.dispose();
    });

    function render_with(render_mode: BaseRender, configure?: () => void): Pixels
    {
      Graphics.set_state(render_mode);
      configure?.();
      render_mode.render();
      render_mode.render();

      return harness.read_canvas();
    }

    it(`runs on the ${backend.name} backend`, () =>
    {
      expect(harness.uses_backend()).toBe(true);
    });

    it.each(CONFIGURATIONS)('renders the scene without errors ($name)', (configuration) =>
    {
      const pixels = render_with(create_bloom(configuration));

      expect(harness.reported_errors).toEqual([]);
      expect(pixels.luminance(QUAD_CENTER)).toBeGreaterThan(200);
    });

    it.each(TARGET_OPTIONS)('allocates no multisampled storage without antialiasing (half float: $half_float, high pass: $high_pass)', (options) =>
    {
      const sample_counts = record_multisampled_storage(harness, backend);

      render_with(create_bloom({ antialiasing: false, ...options }));

      expect(sample_counts).toEqual([]);
      expect(harness.reported_errors).toEqual([]);
    });

    it.each(TARGET_OPTIONS)('requests 4 samples with antialiasing (half float: $half_float, high pass: $high_pass)', (options) =>
    {
      const sample_counts = record_multisampled_storage(harness, backend);

      render_with(create_bloom({ antialiasing: true, ...options }));

      expect([...new Set(sample_counts)]).toEqual([4]);
      expect(harness.reported_errors).toEqual([]);
    });

    describe.each([{ antialiasing: false }, { antialiasing: true }])('with antialiasing: $antialiasing', ({ antialiasing }) =>
    {
      it.each(TARGET_OPTIONS)('compiles no pipelines after the first frames (half float: $half_float, high pass: $high_pass)', (options) =>
      {
        const bloom = create_bloom({ antialiasing, ...options });
        render_with(bloom);

        const create_render_pipeline = vi.spyOn(harness.renderer.backend, 'createRenderPipeline');

        bloom.render();
        bloom.render();

        expect(create_render_pipeline).not.toHaveBeenCalled();
        expect(harness.reported_errors).toEqual([]);
      });
    });

    // three draws the background with its own material even under the prepass override, so the
    // same mesh and material go into the depth and normals target and into main_RT.
    it('compiles no pipelines after the first frames when the prepass also draws the background', () =>
    {
      SceneManager.current.backgroundNode = color(0x336699);
      Graphics.set_state(create_bloom());
      Graphics.generate_depth_normal_texture = true;
      Graphics.update();
      Graphics.update();

      const create_render_pipeline = vi.spyOn(harness.renderer.backend, 'createRenderPipeline');

      Graphics.update();
      Graphics.update();

      expect(create_render_pipeline).not.toHaveBeenCalled();
      expect(harness.reported_errors).toEqual([]);
    });

    it.each<{ name: string, color_space: ColorSpace }>([
      { name: 'default', color_space: NoColorSpace },
      { name: 'sRGB', color_space: SRGBColorSpace }
    ])('compiles no pipelines after the first frames when the app also draws the scene to its own target ($name)', ({ color_space }) =>
    {
      const app_target = new RenderTarget(SIZE, SIZE, { colorSpace: color_space });
      const draw_frame = () =>
      {
        Graphics.render(SceneManager.current, CameraManager.current, app_target);
        Graphics.update();
      };

      Graphics.set_state(create_bloom());
      draw_frame();
      draw_frame();

      const create_render_pipeline = vi.spyOn(harness.renderer.backend, 'createRenderPipeline');

      draw_frame();
      draw_frame();

      expect(create_render_pipeline).not.toHaveBeenCalled();
      expect(harness.reported_errors).toEqual([]);
    });

    it('keeps the scene and its glow in the right orientation', () =>
    {
      const pixels = render_with(create_bloom());

      expect(pixels.luminance(QUAD_CENTER)).toBeGreaterThan(200);
      expect(pixels.luminance(MIRRORED_PROBE)).toBeLessThan(pixels.luminance(QUAD_CENTER) / 2);
      expect(pixels.luminance(HORIZONTAL_GLOW_PROBE)).toBeGreaterThan(pixels.luminance(MIRRORED_GLOW_PROBE) + 20);
    });

    it('spreads a glow around bright pixels, in both blur directions, that plain rendering does not', () =>
    {
      const plain = render_with(new NormalRender());
      expect(plain.luminance(HORIZONTAL_GLOW_PROBE)).toBeLessThan(5);
      expect(plain.luminance(VERTICAL_GLOW_PROBE)).toBeLessThan(5);

      const bloomed = render_with(create_bloom());
      expect(bloomed.luminance(HORIZONTAL_GLOW_PROBE)).toBeGreaterThan(20);
      expect(bloomed.luminance(VERTICAL_GLOW_PROBE)).toBeGreaterThan(20);
    });

    it('adds no glow at zero bloom strength', () =>
    {
      const pixels = render_with(create_bloom(), () =>
      {
        (Graphics.current_render_mode as UnrealBloomRender).set_bloom_strength(0);
      });

      expect(pixels.luminance(QUAD_CENTER)).toBeGreaterThan(200);
      expect(pixels.luminance(HORIZONTAL_GLOW_PROBE)).toBeLessThan(5);
    });

    it('only blooms pixels above the luminosity threshold when the high pass is enabled', () =>
    {
      const below = render_with(create_bloom({ high_pass: true }), () =>
      {
        (Graphics.current_render_mode as UnrealBloomRender).set_luminosity_threshold(1.5);
      });
      expect(below.luminance(QUAD_CENTER)).toBeGreaterThan(200);
      expect(below.luminance(HORIZONTAL_GLOW_PROBE)).toBeLessThan(5);

      const above = render_with(create_bloom({ high_pass: true }), () =>
      {
        (Graphics.current_render_mode as UnrealBloomRender).set_luminosity_threshold(0.5);
      });
      expect(above.luminance(HORIZONTAL_GLOW_PROBE)).toBeGreaterThan(20);
    });

    it('tints the glow with the mip tint colors', () =>
    {
      const pixels = render_with(create_bloom(), () =>
      {
        const bloom = Graphics.current_render_mode as UnrealBloomRender;

        bloom.set_tint_color_0('#ff0000');
        bloom.set_tint_color_1('#ff0000');
        bloom.set_tint_color_2('#ff0000');
        bloom.set_tint_color_3('#ff0000');
        bloom.set_tint_color_4('#ff0000');
      });

      const glow = pixels.rgb(HORIZONTAL_GLOW_PROBE);
      expect(glow.r).toBeGreaterThan(20);
      expect(glow.g).toBeLessThan(5);
      expect(glow.b).toBeLessThan(5);
    });
  });
}
