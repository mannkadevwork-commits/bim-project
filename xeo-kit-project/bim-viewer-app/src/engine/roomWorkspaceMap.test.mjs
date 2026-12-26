import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRoomMapTransform,
  getCameraFrustumMapPoints,
  getCameraMapDirection,
  getCameraMapHeadingDegrees,
} from './roomWorkspaceMap.mjs';

const room = {
  boundary: {
    outer: [
      { x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 },
    ],
    holes: [[{ x: 1, z: 1 }, { x: 2, z: 1 }, { x: 2, z: 2 }]],
  },
};

test('room map transform round-trips X/Z coordinates', () => {
  const map = createRoomMapTransform([room], 280, 176, 18);
  assert.ok(map);
  const original = { x: 2.25, z: 1.75 };
  const projected = map.project(original);
  const restored = map.unproject(projected);
  assert.ok(Math.abs(restored.x - original.x) < 1e-9);
  assert.ok(Math.abs(restored.z - original.z) < 1e-9);
});

test('map transform includes neighboring room geometry', () => {
  const neighbor = { boundary: { outer: [{ x: 8, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 3 }, { x: 8, z: 3 }] } };
  const map = createRoomMapTransform([room, neighbor]);
  assert.ok(map.project({ x: 10, z: 1.5 }).x > map.project({ x: 2, z: 1.5 }).x);
});

test('camera map direction is derived from X/Z eye and look points', () => {
  const direction = getCameraMapDirection({ eye: [0, 1.6, 0], look: [0, 1.2, 4] });
  assert.ok(direction);
  assert.ok(Math.abs(direction.x) < 1e-9);
  assert.equal(direction.z, 1);
});

test('camera heading reports rightward direction as zero degrees', () => {
  assert.equal(getCameraMapHeadingDegrees({ eye: [0, 1, 0], look: [3, 1, 0] }), 0);
});

test('camera frustum projects three points for the map wedge', () => {
  const map = createRoomMapTransform([room]);
  const points = getCameraFrustumMapPoints({ eye: [-0.5, 1.5, 1.8], look: [2.5, 1.4, 1.8] }, map);
  assert.equal(points.length, 3);
  assert.ok(points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
});

test('invalid camera poses safely produce no map vector or frustum', () => {
  const map = createRoomMapTransform([room]);
  assert.equal(getCameraMapDirection({ eye: [0, 0, 0], look: [0, 0, 0] }), null);
  assert.equal(getCameraFrustumMapPoints(null, map), null);
});
