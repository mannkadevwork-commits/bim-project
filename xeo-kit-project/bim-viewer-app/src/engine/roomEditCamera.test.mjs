import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoomEditCameraPose, DEFAULT_ROOM_EDIT_CAMERA_SETTINGS, normalizeRoomEditCameraSettings } from './roomEditCamera.mjs';

const room = {
  id: 'edit-room',
  floorY: 0,
  recommendedCeilingY: 2.8,
  boundary: {
    outer: [
      { x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 },
    ],
    holes: [],
  },
};

const bounds = [0, 0, 0, 5, 2.8, 4];
const basePose = { look: [2.5, 1, 2], aabb: bounds };

test('room edit camera defaults to the floor-centre target', () => {
  assert.equal(DEFAULT_ROOM_EDIT_CAMERA_SETTINGS.heightCm, 220);
  const pose = buildRoomEditCameraPose(room, { basePose, bounds });
  assert.ok(pose);
  assert.ok(Math.abs(pose.look[0] - 2.5) < 1e-6);
  assert.ok(Math.abs(pose.look[2] - 2) < 1e-6);
  assert.ok(pose.look[1] >= 0.1 && pose.look[1] <= 0.22);
  assert.ok(pose.eye[1] > 2.1);
});

test('all room-edit corner presets share the same room-centre target', () => {
  for (const [corner, headingDegrees] of Object.entries({ 'front-right': 45, 'front-left': 135, 'back-left': 225, 'back-right': 315 })) {
    const pose = buildRoomEditCameraPose(room, {
      basePose,
      bounds,
      settings: { ...DEFAULT_ROOM_EDIT_CAMERA_SETTINGS, corner, headingDegrees },
    });
    assert.ok(pose);
    assert.ok(Math.abs(pose.look[0] - 2.5) < 1e-6);
    assert.ok(Math.abs(pose.look[2] - 2) < 1e-6);
  }
});

test('concave room focus uses an interior point instead of an invalid polygon centroid', () => {
  const concave = {
    ...room,
    boundary: {
      outer: [
        { x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 2 },
        { x: 2, z: 2 }, { x: 2, z: 4 }, { x: 0, z: 4 },
      ],
      holes: [],
    },
  };
  const pose = buildRoomEditCameraPose(concave, { basePose, bounds: [0, 0, 0, 5, 2.8, 4] });
  assert.ok(pose);
  assert.ok(pose.look[0] >= 0 && pose.look[0] <= 5);
  assert.ok(pose.look[2] >= 0 && pose.look[2] <= 4);
});

test('manual FOV and camera settings remain bounded', () => {
  const settings = normalizeRoomEditCameraSettings({ heightCm: 500, pitchDegrees: 90, fov: 10 });
  assert.equal(settings.heightCm, 280);
  assert.equal(settings.pitchDegrees, 55);
  assert.equal(settings.fov, 45);
});

test('room floor-centre fallback avoids a polygon hole', () => {
  const roomWithHole = {
    ...room,
    boundary: {
      outer: room.boundary.outer,
      holes: [[{ x: 2, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 3 }, { x: 2, z: 3 }]],
    },
  };
  const pose = buildRoomEditCameraPose(roomWithHole, { basePose, bounds });
  assert.ok(pose);
  assert.ok(!(pose.look[0] > 2 && pose.look[0] < 3 && pose.look[2] > 1 && pose.look[2] < 3));
});
