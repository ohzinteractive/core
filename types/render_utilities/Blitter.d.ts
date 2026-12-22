import type { Renderer } from 'three/webgpu';
import { BlitNodeMaterial } from '../materials/BlitNodeMaterial';
import { type Material, Mesh, OrthographicCamera, PlaneGeometry, type RenderTarget, Scene } from 'three';
type BlitPass = {
    quad: Mesh<PlaneGeometry, Material>;
    scene: Scene;
};
declare class Blitter {
    _blit_camera: OrthographicCamera;
    _blit_geometry: PlaneGeometry;
    _blit_material: BlitNodeMaterial;
    _blit_passes: Map<string, BlitPass>;
    renderer: Renderer;
    constructor(renderer: Renderer);
    blit(src: any, dst: any): void;
    material_pass(mat: any, dst: any): void;
    blit_with_material(src: any, dst: any, mat: any): void;
    blit_clear_with_material(dst_RT: any, mat: any): void;
    dispose(): void;
    __render(dst_RT: RenderTarget | undefined, mat: Material): void;
    __get_pass(RT: RenderTarget | null): BlitPass;
}
export { Blitter };
