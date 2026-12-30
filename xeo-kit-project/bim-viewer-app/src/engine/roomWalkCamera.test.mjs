import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ROOM_WALK_CAMERA_SETTINGS,
  getRoomWalkCameraPose,
  getRoomWalkLook,
  normalizeRoomWalkCameraSettings,
} from './roomWalkCamera.mjs';

const room = {
  id: 'walk-room',
  floorY: 0,
  recommendedCeilingY: 2.8,
  boundary: {
    outer: [
      { x: 0, z: 0 },
      { x: 5, z: 0 },
      { x: 5, z: 4 },
      { x: 0, z: 4 },
    ],
    holes: [],
  },
};

test('walk camera restores the 220cm tilted corner entry preset', () => {
  assert.deepEqual(normalizeRoomWalkCameraSettings(), {
    heightCm: 220,
    pitchDegrees: 30,
    fov: 75,
    viewPreset: 'front-right',
    movementSpeed: 100,
  });
  assert.equal(DEFAULT_ROOM_WALK_CAMERA_SETTINGS.heightCm, 220);
});

test('each walk corner starts inside the room and looks at its floor centre', () => {
  for (const corner of ['front-right', 'front-left', 'back-left', 'back-right']) {
    const pose = getRoomWalkCameraPose(room, { viewPreset: corner });
    assert.ok(pose);
    assert.ok(pose.eye[0] > 0 && pose.eye[0] < 5);
    assert.ok(pose.eye[2] > 0 && pose.eye[2] < 4);
    assert.ok(Math.abs(pose.look[0] - 2.5) < 1e-6);
    assert.ok(Math.abs(pose.look[2] - 2) < 1e-6);
    assert.ok(Math.abs(pose.look[1] - 0.16) < 1e-6);
    assert.ok(pose.eye[1] > 2.0);
  }
});

test('front and back walk presets stay on opposite sides while sharing the same room-centre target', () => {
  const front = getRoomWalkCameraPose(room, { viewPreset: 'front' });
  const back = getRoomWalkCameraPose(room, { viewPreset: 'back' });
  assert.ok(front.eye[2] > 2);
  assert.ok(back.eye[2] < 2);
  assert.deepEqual(front.look.slice(0, 1).concat(front.look.slice(2)), [2.5, 2]);
  assert.deepEqual(back.look.slice(0, 1).concat(back.look.slice(2)), [2.5, 2]);
});


test('walk camera keeps every corner aimed at the floor centre and adapts tilt to room depth', () => {
  const shallow = getRoomWalkCameraPose(room, { viewPreset: 'front-right', pitchDegrees: 30 });
  const steep = getRoomWalkCameraPose(room, { viewPreset: 'front-right', pitchDegrees: 45 });
  assert.ok(shallow && steep);
  assert.equal(shallow.look[1], room.floorY + 0.16);
  assert.equal(steep.look[1], room.floorY + 0.16);
  const shallowDistance = Math.hypot(shallow.eye[0] - shallow.look[0], shallow.eye[2] - shallow.look[2]);
  const steepDistance = Math.hypot(steep.eye[0] - steep.look[0], steep.eye[2] - steep.look[2]);
  assert.ok(steepDistance < shallowDistance);
  assert.ok(shallow.actualPitchDegrees >= 30);
});

test('walk camera look applies the requested direction and downward tilt', () => {
  const look = getRoomWalkLook([1, 2.2, 1], [1, 0], 3, 30);
  assert.ok(look[0] > 1);
  assert.ok(look[1] < 2.2);
  assert.equal(look[2], 1);
});

test('walk camera settings stay inside safe eye-height, tilt and FOV limits', () => {
  const settings = normalizeRoomWalkCameraSettings({ heightCm: 300, pitchDegrees: 80, fov: 15, viewPreset: 'unknown' });
  assert.equal(settings.heightCm, 250);
  assert.equal(settings.pitchDegrees, 55);
  assert.equal(settings.fov, 45);
  assert.equal(settings.viewPreset, 'front-right');
});

test('irregular rooms still receive a valid interior camera and central target', () => {
  const irregular = {
    ...room,
    boundary: {
      outer: [
        { x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 2 },
        { x: 2, z: 2 }, { x: 2, z: 4 }, { x: 0, z: 4 },
      ],
      holes: [],
    },
  };
  const pose = getRoomWalkCameraPose(irregular, { viewPreset: 'front-right' });
  assert.ok(pose);
  assert.ok(pose.eye[0] > 0 && pose.eye[0] < 5);
  assert.ok(pose.eye[2] > 0 && pose.eye[2] < 4);
  assert.ok(Math.abs(pose.look[0] - (29 / 14)) < 1e-6);
  assert.ok(Math.abs(pose.look[2] - (22 / 14)) < 1e-6);
});
