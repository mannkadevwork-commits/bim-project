import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSketchRoomGeometry, triangulateSimplePolygon } from './sketchGeometry.mjs';

const rectangle = [
  { x: 0, z: 0 },
  { x: 4, z: 0 },
  { x: 4, z: 3 },
  { x: 0, z: 3 },
];

test('triangulates a rectangular area into two floor triangles', () => {
  const result = triangulateSimplePolygon(rectangle);
  assert.equal(result.ring.length, 4);
  assert.equal(result.triangles.length, 2);
  assert.equal(Math.abs(result.signedArea), 12);
});

test('triangulates a concave L-shaped room without filling the notch', () => {
  const lShape = [
    { x: 0, z: 0 },
    { x: 4, z: 0 },
    { x: 4, z: 1 },
    { x: 2, z: 1 },
    { x: 2, z: 3 },
    { x: 0, z: 3 },
  ];
  const result = triangulateSimplePolygon(lShape);
  const triangulatedArea = result.triangles.reduce((sum, [ia, ib, ic]) => (
    sum + Math.abs(
      (result.ring[ib].x - result.ring[ia].x) * (result.ring[ic].z - result.ring[ia].z)
      - (result.ring[ib].z - result.ring[ia].z) * (result.ring[ic].x - result.ring[ia].x)
    ) / 2
  ), 0);
  assert.equal(result.triangles.length, lShape.length - 2);
  assert.equal(Math.abs(result.signedArea), 8);
  assert.equal(triangulatedArea, 8);
});

test('builds floor slab and perimeter walls at the level elevation', () => {
  const result = buildSketchRoomGeometry({
    id: 'room_test',
    boundary: { outer: rectangle, holes: [] },
    wallHeight: 3.2,
    wallThickness: 0.2,
    floorThickness: 0.15,
  }, 2.8);

  assert.equal(result.areaM2, 12);
  assert.equal(result.wallSegmentCount, 4);
  assert.equal(result.elevationY, 2.8);
  assert.equal(result.wallHeight, 3.2);
  assert.ok(result.floor.indices.length >= 36);
  assert.equal(result.walls.indices.length, 4 * 36);
  assert.ok(result.floor.positions.every(Number.isFinite));
  assert.ok(result.walls.positions.every(Number.isFinite));
  assert.ok(result.floor.normals.every(Number.isFinite));
  assert.ok(result.walls.normals.every(Number.isFinite));
});

test('supports clockwise and counter-clockwise polygon winding', () => {
  const clockwise = [...rectangle].reverse();
  const result = buildSketchRoomGeometry({ boundary: { outer: clockwise } }, 0);
  assert.equal(result.areaM2, 12);
  assert.equal(result.wallSegmentCount, 4);
});

test('rejects invalid or non-triangulatable boundaries', () => {
  assert.throws(() => triangulateSimplePolygon([{ x: 0, z: 0 }, { x: 1, z: 0 }]), /three distinct/);
});
