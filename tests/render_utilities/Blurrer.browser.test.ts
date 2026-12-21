import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RenderTarget, SRGBColorSpace } from 'three';

import { Blurrer } from '../../src/render_utilities/Blurrer';
import { BACKENDS, create_harness, type Harness, SIZE } from '../helpers/webgpu_harness';

for (const backend of BACKENDS)
{
  describe(`Blurrer on WebGPURenderer (${backend.name} backend)`, () =>
  {
    let harness: Harness;

    beforeEach(async() =>
    {
      harness = await create_harness(backend);
    });

    afterEach(() =>
    {
      harness.dispose();
    });

    it(`runs on the ${backend.name} backend`, () =>
    {
      expect(harness.uses_backend()).toBe(true);
    });

    // Its linear intermediate and an sRGB input used to make the blur material compile
    // two pipelines on every frame, which stalled iOS Safari into presenting unfinished frames.
    it('compiles no pipelines after the first frame when blurring an sRGB target', () =>
    {
      const blurrer = new Blurrer();
      const target = new RenderTarget(SIZE, SIZE, { colorSpace: SRGBColorSpace });

      blurrer.blur(target);

      const create_render_pipeline = vi.spyOn(harness.renderer.backend, 'createRenderPipeline');

      blurrer.blur(target);
      blurrer.blur(target);

      expect(create_render_pipeline).not.toHaveBeenCalled();
      expect(harness.reported_errors).toEqual([]);

      blurrer.dispose();
      target.dispose();
    });
  });
}
