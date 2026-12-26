import test from 'node:test';
import assert from 'node:assert/strict';
import { getRoomOverviewCameraPose, getRoomTopCameraPose, isPointInsideRoomFootprint } from './roomCameraGeometry.js';

const room = {
  id: 'room-edit-test',
  floorY: 0,
  recommendedCeilingY: 2.8,
  boundary: {
    outer: [
      { x: 0, z: 0 },
      { x: 6, z: 0 },
      { x: 6, z: 4 },
      { x: 0, z: 4 },
    ],
    holes: [],
  },
};

test('room edit camera frames the room from above wall height and looks into its footprint', () => {
  const pose = getRoomOverviewCameraPose(room, { aspectRatio: 1.1 });
  assert.ok(pose);
  assert.ok(pose.eye[1] > room.recommendedCeilingY, 'camera clears the wall top');
  assert.ok(isPointInsideRoomFootprint(room, { x: pose.look[0], z: pose.look[2] }));
  assert.ok(pose.distance > 0);
  assert.equal(pose.projection, 'perspective');
});

test('room edit camera increases distance for a narrow viewport so the full room remains framed', () => {
  const wide = getRoomOverviewCameraPose(room, { aspectRatio: 1.8 });
  const narrow = getRoomOverviewCameraPose(room, { aspectRatio: 0.62 });
  assert.ok(narrow.distance > wide.distance, 'narrow viewport needs a wider camera distance');
});

test('corner presets produce opposite viewing positions around the same room pivot', () => {
  const first = getRoomOverviewCameraPose(room, { direction: [1, 1.48, 1] });
  const opposite = getRoomOverviewCameraPose(room, { direction: [-1, 1.48, -1] });
  assert.ok(first.eye[0] > first.look[0]);
  assert.ok(first.eye[2] > first.look[2]);
  assert.ok(opposite.eye[0] < opposite.look[0]);
  assert.ok(opposite.eye[2] < opposite.look[2]);
  assert.deepEqual(first.look, opposite.look);
});

test('room top camera is orthographic and uses a non-collinear up vector', () => {
  const pose = getRoomTopCameraPose(room, { aspectRatio: 0.8 });
  assert.ok(pose);
  assert.equal(pose.projection, 'ortho');
  assert.ok(pose.eye[1] > pose.look[1]);
  assert.deepEqual(pose.up, [0, 0, -1]);
  assert.ok(pose.orthoScale >= 6);
  assert.ok(isPointInsideRoomFootprint(room, { x: pose.look[0], z: pose.look[2] }));
});


test('camera-space framing honours actual IFC bounds beyond the detected footprint and estimated height', () => {
  const base = getRoomOverviewCameraPose(room, { aspectRatio: 1.0 });
  const geometryAware = getRoomOverviewCameraPose(room, {
    aspectRatio: 1.0,
    bounds: [-0.2, -0.1, -0.2, 6.2, 3.4, 4.2],
  });
  assert.ok(geometryAware.distance > base.distance);
  assert.deepEqual(geometryAware.aabb, [-0.2, -0.1, -0.2, 6.2, 3.4, 4.2]);
  assert.ok(geometryAware.eye[1] > 3.4, 'camera clears the actual wall top');
});

test('orthographic plan scales against the real usable viewport width', () => {
  const wide = getRoomTopCameraPose(room, { aspectRatio: 1.6 });
  const narrow = getRoomTopCameraPose(room, { aspectRatio: 0.7 });
  assert.ok(narrow.orthoScale > wide.orthoScale);
});
