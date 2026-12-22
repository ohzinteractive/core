import { Group, Quaternion, Vector3 } from 'three';
// The renderer's own XR manager, so a change in how three stores the XR camera pose fails here.
import XRManager from 'three/src/renderers/common/XRManager.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraManager } from '../../src/CameraManager';
import { Graphics } from '../../src/Graphics';
import { PerspectiveCamera } from '../../src/PerspectiveCamera';
import { SceneManager } from '../../src/SceneManager';
import { VRRender } from '../../src/render_mode/VRRender';

const HALF_IPD = 0.032;
const HEAD_HEIGHT = 1.6;

// Leaves the manager as an XR frame does: each eye holds its pose in the reference
// space and the XR camera starts from the first eye.
function create_presenting_xr(): any
{
  const xr: any = new XRManager({} as any);
  xr._session = { updateRenderState: () => {} };
  xr.isPresenting = true;

  for (const [eye, x] of [[xr._cameraL, -HALF_IPD], [xr._cameraR, HALF_IPD]])
  {
    eye.matrix.makeTranslation(x, HEAD_HEIGHT, 0);
    eye.matrix.decompose(eye.position, eye.quaternion, eye.scale);
    eye.projectionMatrix.makePerspective(-0.1, 0.1, 0.1, -0.1, 0.1, 100);
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
  }

  xr._cameraXR.matrix.copy(xr._cameraL.matrix);
  xr._cameraXR.matrix.decompose(xr._cameraXR.position, xr._cameraXR.quaternion, xr._cameraXR.scale);
  xr._cameraXR.cameras = [xr._cameraL, xr._cameraR];

  return xr;
}

describe('VRRender spectator camera', () =>
{
  const previous_renderer = Graphics._renderer;
  let xr: any;
  let render: any;

  beforeEach(() =>
  {
    xr = create_presenting_xr();
    render = vi.fn(() => expect(xr.isPresenting).toBe(false));

    Graphics._renderer = { xr, render, getRenderTarget: () => null, setRenderTarget: () => {} } as any;
    CameraManager.current = new PerspectiveCamera();
    CameraManager.spectator = new PerspectiveCamera();
    vi.spyOn(SceneManager, 'current', 'get').mockReturnValue({} as any);
  });

  afterEach(() =>
  {
    vi.restoreAllMocks();
    Graphics._renderer = previous_renderer;
    CameraManager.init();
  });

  function expect_spectator_on_current_camera()
  {
    const position = CameraManager.current.getWorldPosition(new Vector3());
    const quaternion = CameraManager.current.getWorldQuaternion(new Quaternion());

    expect(render).toHaveBeenCalledTimes(1);
    expect(xr.isPresenting).toBe(true);
    expect(CameraManager.spectator.position.distanceTo(position)).toBeLessThan(1e-5);
    expect(CameraManager.spectator.quaternion.angleTo(quaternion)).toBeLessThan(1e-5);
  }

  it('follows the headset when the camera has no parent', () =>
  {
    xr.updateCamera(CameraManager.current);
    new VRRender().render_spectator_camera();

    expect_spectator_on_current_camera();
    expect(CameraManager.spectator.position.y).toBeCloseTo(HEAD_HEIGHT);
  });

  it('follows the headset when the camera is parented to a moved and turned rig', () =>
  {
    const rig = new Group();
    rig.position.set(10, 2, -5);
    rig.rotation.y = Math.PI / 2;
    rig.add(CameraManager.current);
    rig.updateMatrixWorld(true);

    xr.updateCamera(CameraManager.current);
    new VRRender().render_spectator_camera();

    expect_spectator_on_current_camera();
    expect(CameraManager.spectator.position.y).toBeCloseTo(2 + HEAD_HEIGHT);
  });
});
