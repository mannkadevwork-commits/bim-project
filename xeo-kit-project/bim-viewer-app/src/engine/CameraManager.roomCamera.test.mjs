import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraManager } from './CameraManager.js';

const createRoom = (cameraSettings = {}) => ({
  id: 'room-1',
  label: 'Living room',
  floorY: 0,
  recommendedCeilingY: 2.8,
  boundary: {
    outer: [
      { x: 0, z: 0 },
      { x: 4.8, z: 0 },
      { x: 4.8, z: 3.6 },
      { x: 0, z: 3.6 },
    ],
    holes: [],
  },
  cameraSettings,
});

const createManager = () => {
  const camera = {
    eye: [8, 5, 8],
    look: [2.4, 1.0, 1.8],
    up: [0, 1, 0],
    projection: 'perspective',
    perspective: { fov: 52 },
    ortho: { scale: 1 },
    on() { return 'view-matrix-subscription'; },
    off() { return true; },
  };
  const control = {
    active: true,
    pointerEnabled: true,
    navMode: 'orbit',
    followPointer: true,
    smartPivot: true,
    keyboardDollyRate: 1,
    keyboardPanRate: 1,
    keyboardRotationRate: 1,
    dragRotationRate: 1,
    mouseWheelDollyRate: 100,
    touchPanRate: 1,
    touchDollyRate: 0.2,
    doublePickFlyTo: false,
    dollyInertia: 0,
    panInertia: 0,
    rotationInertia: 0,
  };
  const flights = [];
  const canvasListeners = new Map();
  const canvasElement = {
    clientWidth: 1200,
    clientHeight: 800,
    addEventListener(name, handler) { canvasListeners.set(name, handler); },
    removeEventListener(name, handler) { if (canvasListeners.get(name) === handler) canvasListeners.delete(name); },
  };
  const viewer = {
    camera,
    cameraControl: control,
    cameraFlight: {
      flyTo(config, callback) {
        flights.push(config);
        camera.eye = [...config.eye];
        camera.look = [...config.look];
        callback?.();
      },
    },
    scene: {
      objects: {},
      canvas: { canvas: canvasElement },
      getAABB() { return [0, 0, 0, 5, 3, 4]; },
    },
    metaScene: { metaObjects: {} },
  };
  return { manager: new CameraManager(viewer), camera, control, flights, canvasListeners };
};

test('room edit camera defaults to a 220 cm elevated view with auto-fit FOV', () => {
  const { manager, camera, control, flights } = createManager();
  const pose = manager.focusRoomForEditing(createRoom(), { duration: 0 });
  assert.ok(pose);
  assert.ok(Math.abs(camera.eye[1] - 2.2) < 1e-6);
  assert.ok(camera.perspective.fov >= 45 && camera.perspective.fov <= 90);
  assert.equal(control.navMode, 'orbit');
  assert.equal(control.active, true);
  assert.equal(flights.length, 1);
});

test('room camera honours a selected corner, manual FOV, tilt and height', () => {
  const { manager, camera } = createManager();
  const room = createRoom({ heightCm: 250, pitchDegrees: 35, fov: 82, corner: 'front-left', headingDegrees: 135 });
  const pose = manager.focusRoomForEditing(room, { duration: 0 });
  assert.ok(pose);
  assert.ok(Math.abs(camera.eye[1] - 2.5) < 1e-6);
  assert.equal(camera.perspective.fov, 82);
  assert.ok(camera.eye[0] < pose.look[0]);
  assert.ok(Math.abs(pose.actualPitchDegrees - 35) < 0.2);
});

test('locked room camera disables navigation while preserving the selected room', () => {
  const { manager, camera, control, canvasListeners } = createManager();
  const room = createRoom({ locked: true, heightCm: 220, pitchDegrees: 22, fov: 'auto', corner: 'front-right', headingDegrees: 45 });
  manager.focusRoomForEditing(room, { duration: 0 });
  assert.equal(manager.roomCameraLocked, true);
  assert.equal(control.active, true);
  assert.equal(control.pointerEnabled, true);
  assert.equal(control.dragRotationRate, 0);
  assert.equal(control.mouseWheelDollyRate, 0);
  assert.equal(control.keyboardRotationRate, 0);
  let leftClickBlocked = false;
  canvasListeners.get('mousedown')({ type: 'mousedown', button: 0, buttons: 1, shiftKey: false, preventDefault() { leftClickBlocked = true; }, stopImmediatePropagation() { leftClickBlocked = true; }, stopPropagation() { leftClickBlocked = true; } });
  assert.equal(leftClickBlocked, false);
  let panBlocked = false;
  canvasListeners.get('mousedown')({ type: 'mousedown', button: 2, buttons: 2, shiftKey: false, preventDefault() { panBlocked = true; }, stopImmediatePropagation() { panBlocked = true; }, stopPropagation() { panBlocked = true; } });
  assert.equal(panBlocked, true);
  assert.equal(manager.orbitRoomCameraFromNavigator({ deltaX: 10, deltaY: 2 }), false);
  assert.equal(manager.moveRoomCameraFromNavigator({ x: 1, z: 1 }), false);
  assert.equal(manager.setRoomCameraHeadingFromNavigator(1), false);
  assert.equal(manager.zoomToPointer(-80, [100, 100]), false);
  assert.equal(manager.preset('front'), false);
  assert.equal(manager.focusAABB([0, 0, 0, 1, 1, 1]), false);
  assert.equal(manager.activeRoom.id, 'room-1');
  assert.ok(camera.eye[1] > 2.1);
});

test('unlocking re-enables room camera controls', () => {
  const { manager, control } = createManager();
  manager.focusRoomForEditing(createRoom({ locked: true }), { duration: 0 });
  assert.equal(control.active, true);
  assert.equal(control.dragRotationRate, 0);
  manager.focusRoomForEditing(createRoom({ locked: false }), { duration: 0 });
  assert.equal(manager.roomCameraLocked, false);
  assert.equal(control.active, true);
  assert.notEqual(manager.orbitRoomCameraFromNavigator({ deltaX: 12, deltaY: 0 }), false);
});

test('lock and unlock toggles preserve the current camera position', () => {
  const { manager, camera, control } = createManager();
  const room = createRoom({ locked: false });
  manager.focusRoomForEditing(room, { duration: 0 });
  const beforeLock = [...camera.eye];
  manager.focusRoomForEditing({ ...room, __hciCameraLockOnly: true, cameraSettings: { locked: true } }, { duration: 0 });
  assert.deepEqual(camera.eye, beforeLock);
  assert.equal(control.active, true);
  const beforeUnlock = [...camera.eye];
  manager.focusRoomForEditing({ ...room, __hciCameraLockOnly: true, cameraSettings: { locked: false } }, { duration: 0 });
  assert.deepEqual(camera.eye, beforeUnlock);
  assert.equal(control.active, true);
});


test('room preview orbit stays centred on the selected room target', () => {
  const { manager, camera } = createManager();
  manager.focusRoomForEditing(createRoom(), { duration: 0 });
  const lookBefore = [...camera.look];
  const eyeBefore = [...camera.eye];
  const result = manager.orbitRoomCameraFromNavigator({ deltaX: 24, deltaY: -8 });
  assert.ok(result);
  assert.deepEqual(camera.look, lookBefore);
  assert.notDeepEqual(camera.eye, eyeBefore);
});

test('room preview pan translates eye and look together while remaining in the room', () => {
  const { manager, camera } = createManager();
  manager.focusRoomForEditing(createRoom(), { duration: 0 });
  const eyeBefore = [...camera.eye];
  const lookBefore = [...camera.look];
  const result = manager.panRoomCameraFromNavigator({ deltaX: 18, deltaY: -8 });
  assert.ok(result);
  assert.notDeepEqual(camera.look, lookBefore);
  assert.notDeepEqual(camera.eye, eyeBefore);
  const eyeShift = camera.eye.map((value, index) => value - eyeBefore[index]);
  const lookShift = camera.look.map((value, index) => value - lookBefore[index]);
  eyeShift.forEach((value, index) => assert.ok(Math.abs(value - lookShift[index]) < 1e-8));
});

test('room preview zoom changes distance without moving the room target', () => {
  const { manager, camera } = createManager();
  manager.focusRoomForEditing(createRoom(), { duration: 0 });
  const lookBefore = [...camera.look];
  const distanceBefore = Math.hypot(...camera.eye.map((value, index) => value - camera.look[index]));
  assert.ok(manager.zoomRoomCameraFromNavigator({ deltaY: -90 }));
  const distanceAfter = Math.hypot(...camera.eye.map((value, index) => value - camera.look[index]));
  assert.deepEqual(camera.look, lookBefore);
  assert.ok(distanceAfter < distanceBefore);
});

test('room preview pan and zoom respect movement lock', () => {
  const { manager } = createManager();
  manager.focusRoomForEditing(createRoom(), { duration: 0 });
  manager.roomCameraMovementLocked = true;
  assert.equal(manager.panRoomCameraFromNavigator({ deltaX: 8, deltaY: 4 }), false);
  assert.equal(manager.zoomRoomCameraFromNavigator({ deltaY: -80 }), false);
});
