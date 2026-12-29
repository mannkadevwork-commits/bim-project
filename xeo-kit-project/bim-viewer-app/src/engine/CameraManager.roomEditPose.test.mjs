import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraManager } from './CameraManager.js';

const room = {
  id: 'room-1',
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
};

const createManager = () => {
  const manager = Object.create(CameraManager.prototype);
  manager.viewer = { scene: { canvas: { clientWidth: 1200, clientHeight: 800 } } };
  manager.flight = {
    flyToCalls: [],
    flyTo(config, complete) {
      this.flyToCalls.push(config);
      this.lastComplete = complete;
    },
  };
  manager.camera = { perspective: { fov: 58 }, ortho: { scale: 1 }, projection: 'perspective', eye: [0, 2, 0], look: [2, 1, 2], up: [0, 1, 0] };
  manager.control = { navMode: 'orbit', active: true, followPointer: false, smartPivot: false };
  manager.viewportInsets = { left: 0, right: 0, top: 0, bottom: 0 };
  manager.roomCameraSettings = null;
  manager.roomCameraLocked = false;
  manager.roomFocusEditing = false;
  manager.activeRoom = null;
  manager.activeRoomPreset = 'front-right';
  manager.roomFocusRadius = 0;
  manager.focusTarget = null;
  manager.setRoomFocusEditing = (active, activeRoom) => {
    manager.roomFocusEditing = Boolean(active);
    if (active) manager.activeRoom = activeRoom;
    return manager.roomFocusEditing;
  };
  manager.setRoomFocusBoundaryLock = (active) => {
    manager.boundaryLockCalls = [...(manager.boundaryLockCalls || []), active];
    return true;
  };
  manager.setRoomCameraLocked = (active) => {
    manager.roomCameraLocked = Boolean(active);
    manager.lockCalls = [...(manager.lockCalls || []), Boolean(active)];
    return manager.roomCameraLocked;
  };
  return manager;
};

test('room edit camera flies to the selected room pose instead of the whole-building overview', () => {
  const manager = createManager();
  const pose = manager.focusRoomForEditing(room, { duration: 0.4 });

  assert.ok(pose);
  assert.equal(manager.flight.flyToCalls.length, 1);
  assert.deepEqual(manager.flight.flyToCalls[0].eye, pose.eye);
  assert.deepEqual(manager.flight.flyToCalls[0].look, pose.look);
  assert.equal(manager.flight.flyToCalls[0].projection, 'perspective');
  assert.equal(manager.roomFocusEditing, true);
  assert.equal(manager.activeRoom.id, room.id);
  assert.ok(Math.abs(pose.eye[1] - 2.2) < 0.02);
  assert.ok(manager.flight.flyToCalls[0].eye[0] > pose.look[0]);
  assert.ok(manager.flight.flyToCalls[0].eye[2] > pose.look[2]);
  assert.deepEqual(manager.boundaryLockCalls, [false]);
});

test('room camera settings update angle, height, and manual FOV in the actual flyTo pose', () => {
  const manager = createManager();
  const pose = manager.focusRoomForEditing({ ...room, cameraSettings: { heightCm: 260, pitchDegrees: 42, fov: 62, corner: 'back-left', headingDegrees: 225 } });

  assert.ok(pose);
  assert.ok(Math.abs(pose.eye[1] - 2.6) < 0.02);
  assert.equal(manager.camera.perspective.fov, 62);
  assert.ok(pose.eye[0] < pose.look[0]);
  assert.ok(pose.eye[2] < pose.look[2]);
  assert.equal(manager.activeRoomPreset, 'back-left');
});

test('room camera lock is applied after the programmatic camera flight', () => {
  const manager = createManager();
  const pose = manager.focusRoomForEditing({ ...room, cameraSettings: { heightCm: 220, pitchDegrees: 30, fov: 'auto', corner: 'front-right', headingDegrees: 45, locked: true } });

  assert.ok(pose);
  assert.equal(manager.roomCameraLocked, true);
  manager.flight.lastComplete?.();
  assert.equal(manager.roomCameraLocked, true);
  assert.deepEqual(manager.lockCalls, [true]);
});
