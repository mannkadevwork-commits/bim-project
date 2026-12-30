import test from 'node:test';
import assert from 'node:assert/strict';
import { registerCameraManager, resetCameraWorkspaceForTests } from './cameraCommandBus.mjs';

test('room entry restores the 220cm, 30 degree front-right walk camera preset', () => {
  let flightPose = null;
  const camera = {
    eye: [0, 1.55, 0],
    look: [1, 1.55, 1],
    up: [0, 1, 0],
    projection: 'perspective',
    perspective: { fov: 65 },
  };
  const manager = {
    viewer: { scene: {}, camera },
    camera,
    control: { navMode: 'orbit' },
    flight: { flyTo: (pose, done) => { flightPose = pose; camera.eye = pose.eye; camera.look = pose.look; done?.(); } },
    configureRoomNavigation: () => true,
    setRoomBoundaryLock: () => true,
    setRoomCameraLocked: () => true,
    setRoomFocusEditing: () => false,
    isRoomInteriorNavigating: () => manager.control.navMode === 'firstPerson',
    snapshot: () => ({ eye: [...camera.eye], look: [...camera.look] }),
  };
  const unregister = registerCameraManager(manager);
  const room = {
    id: 'living-room',
    floorY: 0,
    recommendedCeilingY: 2.8,
    boundary: { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 5 }, { x: 0, z: 5 }], holes: [] },
  };

  assert.equal(manager.enterRoom(room, { eyeHeight: 1.55, viewPreset: 'auto' }), true);
  assert.equal(flightPose.eye[1], 2.2);
  assert.ok(flightPose.look[1] < flightPose.eye[1]);
  assert.ok(Math.abs(flightPose.look[0] - 2.5) < 1e-6);
  assert.ok(Math.abs(flightPose.look[2] - 2.5) < 1e-6);
  assert.ok(flightPose.eye[0] > 2.5 && flightPose.eye[2] > 2.5);
  assert.equal(camera.perspective.fov, 75);
  assert.equal(manager.control.navMode, 'firstPerson');
  unregister();
  resetCameraWorkspaceForTests();
});


test('changing Walk corner keeps aiming at the same room floor centre', () => {
  const camera = {
    eye: [0, 1.55, 0],
    look: [1, 1.55, 1],
    up: [0, 1, 0],
    projection: 'perspective',
    perspective: { fov: 65 },
  };
  const manager = {
    viewer: { scene: {}, camera },
    camera,
    control: { navMode: 'orbit' },
    flight: { flyTo: (pose, done) => { camera.eye = pose.eye; camera.look = pose.look; done?.(); } },
    configureRoomNavigation: () => true,
    setRoomBoundaryLock: () => true,
    setRoomCameraLocked: () => true,
    setRoomFocusEditing: () => false,
    isRoomInteriorNavigating: () => manager.control.navMode === 'firstPerson',
    snapshot: () => ({ eye: [...camera.eye], look: [...camera.look] }),
  };
  const unregister = registerCameraManager(manager);
  const room = {
    id: 'bedroom',
    floorY: 0,
    recommendedCeilingY: 2.8,
    boundary: { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 }], holes: [] },
  };
  manager.enterRoom(room);
  const frontRightEye = [...camera.eye];
  const result = manager.applyRoomInteriorCameraSettings({ viewPreset: 'front-left' });
  assert.ok(result);
  assert.ok(camera.eye[0] < 2.5);
  assert.ok(camera.eye[2] > 2);
  assert.ok(Math.abs(camera.look[0] - 2.5) < 1e-6);
  assert.ok(Math.abs(camera.look[2] - 2) < 1e-6);
  assert.notDeepEqual(camera.eye, frontRightEye);
  unregister();
  resetCameraWorkspaceForTests();
});
