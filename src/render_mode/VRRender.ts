import { CameraManager } from '../CameraManager';
import { Graphics } from '../Graphics';
import { SceneManager } from '../SceneManager';
import { BaseRender } from '../render_mode/BaseRender';

import { Vector3 } from 'three';

const _scale = new Vector3();

class VRRender extends BaseRender
{
  constructor()
  {
    super();
  }

  render()
  {
    // Graphics.clear(undefined, CameraManager.current, true, true);

    if (SceneManager.current.on_pre_render)
    {
      SceneManager.current.on_pre_render();
    }

    if (SceneManager.current.render)
    {
      SceneManager.current.render();
    }
    else
    {
      Graphics.render(SceneManager.current, CameraManager.current, Graphics._renderer.getRenderTarget());
    }

    this.render_spectator_camera();

    if (SceneManager.current.on_post_render)
    {
      SceneManager.current.on_post_render();
    }
  }

  render_spectator_camera()
  {
    const spectator_camera = CameraManager.spectator;

    if (spectator_camera && Graphics._renderer.xr.isPresenting)
    {
      // XRManager types isPresenting as readonly, but it is a plain field that three's
      // own examples flip to render the spectator view without WebXR.
      const xr = Graphics._renderer.xr as typeof Graphics._renderer.xr & { isPresenting: boolean };
      const xrCam = xr.getCamera();

      spectator_camera.projectionMatrix.copy(CameraManager.current.projectionMatrix);

      // Only matrixWorld includes the camera's parent (a VR rig, for example). Since three r187,
      // the XR camera's position and quaternion are relative to the XR reference space.
      xrCam.matrixWorld.decompose(spectator_camera.position, spectator_camera.quaternion, _scale);

      // we'll restore this later
      const currentRenderTarget = Graphics._renderer.getRenderTarget();

      // turn off the WebXR rendering
      xr.isPresenting = false;

      // render to the canvas on our main display
      Graphics._renderer.setRenderTarget(null);
      Graphics._renderer.render(SceneManager.current, spectator_camera);

      // reset back to enable WebXR
      Graphics._renderer.setRenderTarget(currentRenderTarget);
      xr.isPresenting = true;
    }
  }
}

export { VRRender };
