import type { Renderer } from 'three/webgpu';
import { BlitNodeMaterial } from '../materials/BlitNodeMaterial';

import { type Material, Mesh, OrthographicCamera, PlaneGeometry, type RenderTarget, Scene } from 'three';

type BlitPass = { quad: Mesh<PlaneGeometry, Material>, scene: Scene };

class Blitter
{
  _blit_camera: OrthographicCamera;
  _blit_geometry: PlaneGeometry;
  _blit_material: BlitNodeMaterial;
  _blit_passes: Map<string, BlitPass>;
  renderer: Renderer;

  constructor(renderer: Renderer)
  {
    this.renderer = renderer;
    this._blit_geometry = new PlaneGeometry(1, 1);
    this._blit_material = new BlitNodeMaterial();
    this._blit_passes = new Map();
    this._blit_camera = new OrthographicCamera(-1, 1, 1, -1, -10000, 10000);
  }

  blit(src: any, dst: any)
  {
    this.blit_with_material(src, dst, this._blit_material);
  }

  material_pass(mat: any, dst: any)
  {
    this.__render(dst, mat);
  }

  blit_with_material(src: any, dst: any, mat: any)
  {
    const src_texture = src.isRenderTarget === true ? src.texture : src;
    const src_width   = src.isRenderTarget === true ? src.width   : src.image.width;
    const src_height  = src.isRenderTarget === true ? src.height  : src.image.height;

    mat.uniforms._MainTex.value = src_texture;
    mat.uniforms._Resolution.value.set(src_width, src_height);

    if (dst)
    {
      mat.uniforms._TargetResolution.value.set(dst.width, dst.height);
    }
    else
    {
      this.renderer.getSize(mat.uniforms._TargetResolution.value);
    }

    this.__render(dst, mat);
  }

  blit_clear_with_material(dst_RT: any, mat: any)
  {
    this.__render(dst_RT, mat);
  }

  dispose()
  {
    this._blit_geometry.dispose();
    this._blit_material.dispose();
    this._blit_passes.clear();
  }

  __render(dst_RT: RenderTarget | undefined, mat: Material)
  {
    const RT = dst_RT === undefined ? null : dst_RT;
    const pass = this.__get_pass(RT);

    pass.quad.material = mat;

    const current_rt = this.renderer.getRenderTarget();

    this.renderer.setRenderTarget(RT);
    this.renderer.render(pass.scene, this._blit_camera);

    this.renderer.setRenderTarget(current_rt);
  }

  // three keys render contexts by format, type, samples, depth and stencil, but not by
  // color space, which also decides the GPU format (rgba8unorm or rgba8unorm-srgb). With one
  // quad, a material drawn into a linear and an sRGB target shares one cached pipeline, and
  // three drops and recompiles it on every switch. A quad per color space keeps both.
  __get_pass(RT: RenderTarget | null): BlitPass
  {
    const key = RT === null ? 'screen' : RT.texture.colorSpace;
    let pass = this._blit_passes.get(key);

    if (pass === undefined)
    {
      const quad = new Mesh<PlaneGeometry, Material>(this._blit_geometry, this._blit_material);
      const scene = new Scene();
      scene.add(quad);

      pass = { quad, scene };
      this._blit_passes.set(key, pass);
    }

    return pass;
  }
}

export { Blitter };
