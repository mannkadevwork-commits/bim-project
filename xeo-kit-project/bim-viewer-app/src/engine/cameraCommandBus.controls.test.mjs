import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchCameraCommand, registerCameraManager, resetCameraWorkspaceForTests } from './cameraCommandBus.mjs';

const createManager = () => {
  const control = {
    navMode: 'orbit',
    followPointer: false,
    smartPivot: false,
    dragRotationRate: 210,
    keyboardRotationRate: 58,
    rotationInertia: 0.06,
    touchRotationRate: 1,
    keyboardPanRate: 1.6,
    keyboardDollyRate: 3.2,
    mouseWheelDollyRate: 0,
    touchPanRate: 1,
    touchDollyRate: 0.2,
    panInertia: 0.08,
    dollyInertia: 0,
  };
  const camera = {
    eye: [6, 4, 6],
    look: [0, 1, 0],
    up: [0, 1, 0],
    projection: 'perspective',
    perspective: { fov: 68 },
    ortho: { scale: 12 },
  };
  let pickCount = 0;
  const scene = {
    objects: {},
    models: {},
    pick: () => {
      pickCount += 1;
      return { worldPos: [5, 0, 0] };
    },
  };
  const manager = {
    viewer: { scene, camera },
    camera,
    control,
    roomFocusEditing: true,
    activeRoom: { id: 'room-1' },
    focusTarget: { center: [0, 1, 0] },
    getRoomFocusDistanceLimits: () => ({ min: 0.5, max: 100 }),
    clampRoomFocusEye: (_, eye) => eye,
    snapshot: () => ({ eye: [...camera.eye], look: [...camera.look] }),
    setProjection: (projection) => {
      camera.projection = projection;
      return true;
    },
    zoomToPointer: () => false,
  };
  return { manager, control, camera, getPickCount: () => pickCount };
};

test('camera preferences update zoom center, orbit center and movement speed', () => {
  const { manager, control } = createManager();
  registerCameraManager(manager);
  const result = dispatchCameraCommand({
    type: 'room-camera-control-preferences',
    settings: { zoomCenter: 'pointer', rotationCenter: 'pointer', movementSpeed: 125 },
  });
  assert.deepEqual(result, { zoomCenter: 'pointer', rotationCenter: 'pointer', movementSpeed: 125 });
  assert.equal(control.followPointer, true);
  assert.equal(control.smartPivot, true);
  assert.equal(control.keyboardPanRate, 2);
  assert.equal(control.keyboardDollyRate, 4);
  resetCameraWorkspaceForTests();
});

test('movement lock blocks movement and restores the latest speed settings', () => {
  const { manager, control } = createManager();
  registerCameraManager(manager);
  dispatchCameraCommand({ type: 'room-camera-control-preferences', settings: { movementSpeed: 100 } });
  assert.equal(dispatchCameraCommand({ type: 'room-camera-movement-lock', enabled: true }), true);
  assert.equal(control.keyboardPanRate, 0);
  assert.equal(control.keyboardDollyRate, 0);
  assert.equal(control.mouseWheelDollyRate, 0);
  dispatchCameraCommand({ type: 'room-camera-control-preferences', settings: { movementSpeed: 150 } });
  assert.equal(control.keyboardPanRate, 0);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-movement-lock', enabled: false }), true);
  assert.ok(Math.abs(control.keyboardPanRate - 2.4) < 1e-9);
  assert.ok(Math.abs(control.keyboardDollyRate - 4.8) < 1e-9);
  resetCameraWorkspaceForTests();
});

test('rotation lock blocks rotation and restores the prior sensitivity', () => {
  const { manager, control } = createManager();
  registerCameraManager(manager);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-rotation-lock', enabled: true }), true);
  assert.equal(control.dragRotationRate, 0);
  assert.equal(control.keyboardRotationRate, 0);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-rotation-lock', enabled: false }), true);
  assert.equal(control.dragRotationRate, 210);
  assert.equal(control.keyboardRotationRate, 58);
  resetCameraWorkspaceForTests();
});

test('canvas zoom uses the room target while mouse zoom uses the picked position', () => {
  const { manager, camera, getPickCount } = createManager();
  registerCameraManager(manager);
  dispatchCameraCommand({ type: 'room-camera-control-preferences', settings: { zoomCenter: 'canvas', movementSpeed: 100 } });
  manager.zoomToPointer(-120, [10, 10]);
  assert.equal(getPickCount(), 0);
  const canvasEye = [...camera.eye];
  camera.eye = [6, 4, 6];
  dispatchCameraCommand({ type: 'room-camera-control-preferences', settings: { zoomCenter: 'pointer', movementSpeed: 100 } });
  manager.zoomToPointer(-120, [10, 10]);
  assert.equal(getPickCount(), 1);
  assert.notDeepEqual(camera.eye, canvasEye);
  resetCameraWorkspaceForTests();
});

test('room camera projection command changes the active projection', () => {
  const { manager, camera } = createManager();
  registerCameraManager(manager);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-projection', projection: 'ortho' }), true);
  assert.equal(camera.projection, 'ortho');
  resetCameraWorkspaceForTests();
});
