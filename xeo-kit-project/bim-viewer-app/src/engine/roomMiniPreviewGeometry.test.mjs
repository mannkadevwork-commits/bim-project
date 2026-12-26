import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoomMiniPreviewGeometry } from './roomMiniPreviewGeometry.mjs';

const rectangularRoom = {
  floorY: 0.25,
  recommendedCeilingY: 3.05,
  boundary: {
    outer: [
      { x: 0, z: 0 },
      { x: 5, z: 0 },
      { x: 5, z: 4 },
      { x: 0, z: 4 },
    ],
  },
};

test('mini preview resolves room bounds, floor elevation and ceiling height', () => {
  const model = buildRoomMiniPreviewGeometry(rectangularRoom);
  assert.ok(model);
  assert.deepEqual(model.bounds, { minX: 0, maxX: 5, minZ: 0, maxZ: 4 });
  assert.equal(model.floorY, 0.25);
  assert.equal(model.wallHeight, 2.8);
  assert.deepEqual(model.center, { x: 2.5, z: 2 });
});

test('mini preview creates one wall segment per valid outer boundary edge', () => {
  const model = buildRoomMiniPreviewGeometry(rectangularRoom);
  assert.equal(model.walls.length, 4);
  assert.ok(model.walls.every((wall) => wall.length > 0 && Number.isFinite(wall.angle)));
});

test('mini preview hides camera-facing walls but keeps at least two walls visible', () => {
  const model = buildRoomMiniPreviewGeometry(rectangularRoom, { x: 6, z: 6 });
  assert.ok(model.walls.some((wall) => wall.hidden));
  assert.ok(model.walls.filter((wall) => !wall.hidden).length >= 2);
});

test('mini preview supports concave outlines and normalizes invalid ceiling data', () => {
  const model = buildRoomMiniPreviewGeometry({
    boundary: { outer: [
      { x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 1 },
      { x: 2, z: 1 }, { x: 2, z: 4 }, { x: 0, z: 4 },
    ] },
    recommendedCeilingY: Number.NaN,
  });
  assert.ok(model);
  assert.equal(model.wallHeight, 2.8);
  assert.equal(model.walls.length, 6);
});

test('mini preview returns null for invalid room boundaries', () => {
  assert.equal(buildRoomMiniPreviewGeometry({ boundary: { outer: [{ x: 0, z: 0 }, { x: 1, z: 1 }] } }), null);
});
