import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findRoomCornerCameraPoint,
  getRoomInteriorCameraPose,
  isPointInsideRoomFootprint,
  resolveRoomCameraMovement,
} from './roomCameraGeometry.js';

const squareRoom = {
  id: 'square-room',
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

test('room camera movement remains free when the desired eye stays inside the room', () => {
  const resolved = resolveRoomCameraMovement(squareRoom, [2, 1.55, 2], [3, 1.65, 2.5]);
  assert.ok(resolved);
  assert.ok(Math.abs(resolved[0] - 3) < 1e-6);
  assert.ok(Math.abs(resolved[1] - 1.65) < 1e-6);
  assert.ok(Math.abs(resolved[2] - 2.5) < 1e-6);
});

test('room camera movement stops before crossing an exterior wall', () => {
  const resolved = resolveRoomCameraMovement(squareRoom, [4.5, 1.55, 2], [8, 1.55, 2]);
  assert.ok(resolved);
  assert.ok(resolved[0] < 5.91 && resolved[0] > 4.5);
  assert.equal(isPointInsideRoomFootprint(squareRoom, { x: resolved[0], z: resolved[2] }), true);
});

test('room camera movement slides along a wall instead of becoming stuck', () => {
  const resolved = resolveRoomCameraMovement(squareRoom, [4.5, 1.55, 2], [8, 1.55, 3]);
  assert.ok(resolved);
  assert.ok(resolved[0] < 5.91);
  assert.ok(resolved[2] > 2.7, 'tangential movement along the wall should be preserved');
  assert.equal(isPointInsideRoomFootprint(squareRoom, { x: resolved[0], z: resolved[2] }), true);
});

test('room camera movement does not cross an internal polygon hole', () => {
  const roomWithHole = {
    ...squareRoom,
    boundary: {
      ...squareRoom.boundary,
      holes: [[
        { x: 2.5, z: 1.5 },
        { x: 3.5, z: 1.5 },
        { x: 3.5, z: 2.5 },
        { x: 2.5, z: 2.5 },
      ]],
    },
  };
  const resolved = resolveRoomCameraMovement(roomWithHole, [1, 1.55, 2], [5, 1.55, 2], { allowSlide: false });
  assert.ok(resolved);
  assert.ok(resolved[0] < 2.4, 'movement should stop before entering the hole');
  assert.equal(isPointInsideRoomFootprint(roomWithHole, { x: resolved[0], z: resolved[2] }), true);
});

test('re-locking from outside returns the camera to a valid interior point', () => {
  const resolved = resolveRoomCameraMovement(squareRoom, [9, 1.7, 2], [9, 1.7, 2]);
  assert.ok(resolved);
  assert.equal(isPointInsideRoomFootprint(squareRoom, { x: resolved[0], z: resolved[2] }), true);
  assert.ok(resolved[0] > 0 && resolved[0] < 6);
});

test('vertical camera movement is clamped between floor and ceiling clearance', () => {
  const low = resolveRoomCameraMovement(squareRoom, [2, 1.55, 2], [2, -5, 2]);
  const high = resolveRoomCameraMovement(squareRoom, [2, 1.55, 2], [2, 8, 2]);
  assert.equal(low[1], 0.45);
  assert.ok(Math.abs(high[1] - 2.68) < 1e-8);
});

test('invalid room geometry returns null rather than allowing unrestricted movement', () => {
  const result = resolveRoomCameraMovement({ ...squareRoom, boundary: { outer: [], holes: [] } }, [1, 1, 1], [2, 1, 2]);
  assert.equal(result, null);
});


test('Walk entry starts near a clear room corner, above standard eye height, and looks across the room', () => {
  const corner = findRoomCornerCameraPoint(squareRoom);
  const pose = getRoomInteriorCameraPose(squareRoom);
  assert.ok(corner);
  assert.ok(pose);
  assert.equal(isPointInsideRoomFootprint(squareRoom, { x: pose.eye[0], z: pose.eye[2] }), true);
  assert.ok(corner.clearance >= 0.46, 'camera should keep a safe offset from room walls');
  assert.ok(Math.min(pose.eye[0], 6 - pose.eye[0], pose.eye[2], 4 - pose.eye[2]) < 0.75, 'camera should be positioned near a room corner');
  assert.ok(Math.abs(pose.eye[1] - 1.72) < 1e-6, 'default camera height should be raised to 1.72 m');
  assert.ok(Math.hypot(pose.look[0] - pose.eye[0], pose.look[2] - pose.eye[2]) > 2, 'camera should look across the room, not at a nearby wall');
  assert.ok(pose.look[1] < pose.eye[1], 'camera should look slightly downward to reveal more of the room');
});

test('corner camera placement avoids furniture and stays inside concave room polygons', () => {
  const furnishedRoom = {
    ...squareRoom,
    elements: [{ center: { x: 5.04, z: 0.48 }, size: { x: 1.5, z: 1.5 } }],
  };
  const corner = findRoomCornerCameraPoint(furnishedRoom);
  assert.ok(corner);
  assert.ok(!(Math.abs(corner.x - 5.04) <= 1.17 && Math.abs(corner.z - 0.48) <= 1.17), 'camera must not spawn inside a furniture footprint');

  const lShapedRoom = {
    ...squareRoom,
    boundary: {
      outer: [
        { x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 1 },
        { x: 1, z: 1 }, { x: 1, z: 4 }, { x: 0, z: 4 },
      ],
      holes: [],
    },
  };
  const pose = getRoomInteriorCameraPose(lShapedRoom);
  assert.ok(pose, 'concave room should still produce a safe Walk pose');
  assert.equal(isPointInsideRoomFootprint(lShapedRoom, { x: pose.eye[0], z: pose.eye[2] }), true);
});
