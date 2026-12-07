import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
