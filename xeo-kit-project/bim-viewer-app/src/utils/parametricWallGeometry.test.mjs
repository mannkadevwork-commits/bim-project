import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptySketchDocument } from './sketchDocument.mjs';
import { createParametricWall, createArcWall, createHostedOpening } from './parametricFloorPlan.mjs';
import { buildParametricWallGeometry, buildParametricWallEdgeGeometry } from './parametricWallGeometry.mjs';

const base = () => ({ ...createEmptySketchDocument(), levels: [{ id: 'L1', elevationY: 2.5 }] });

test('builds a measurable rectangular wall solid in world coordinates', () => {
  const { wall } = createParametricWall(base(), { x: 1, z: 2 }, { x: 5, z: 2 }, { levelId: 'L1', thickness: 0.2, height: 3.1, baseY: 0.1 });
  const mesh = buildParametricWallGeometry(wall, 2.5);
  assert.ok(mesh.triangleCount >= 12);
  assert.ok(Math.abs(mesh.bounds.minY - 2.6) < 1e-6);
  assert.ok(Math.abs(mesh.bounds.maxY - 5.7) < 1e-6);
  assert.ok(Math.abs(mesh.bounds.maxX - mesh.bounds.minX - 4) < 1e-6);
  assert.ok(Math.abs(mesh.bounds.maxZ - mesh.bounds.minZ - 0.2) < 1e-6);
});

test('a hosted door creates a pass-through gap in the wall mesh', () => {
  const created = createParametricWall(base(), { x: 0, z: 0 }, { x: 4, z: 0 }, { levelId: 'L1', thickness: 0.2, height: 3 });
  const result = createHostedOpening(created.document, created.wall.id, 1, { kind: 'door', width: 1, height: 2.1 });
  const mesh = buildParametricWallGeometry(created.wall, 0, result.document.openings);
  // The opening removes two full-height side faces and the door leaves a header only.
  assert.equal(mesh.openingCount, 1);
  assert.ok(mesh.triangleCount > 12);
  assert.equal(mesh.bounds.maxY, 3);
});

test('a hosted window retains the sill and header while cutting the wall centre', () => {
  const created = createParametricWall(base(), { x: 0, z: 0 }, { x: 4, z: 0 }, { levelId: 'L1', height: 3 });
  const result = createHostedOpening(created.document, created.wall.id, 1, { kind: 'window', width: 1.2, height: 1.1, sillHeight: 0.9 });
  const mesh = buildParametricWallGeometry(created.wall, 0, result.document.openings);
  assert.equal(mesh.openingCount, 1);
  assert.ok(mesh.triangleCount > 12);
  assert.equal(mesh.bounds.minY, 0);
  assert.equal(mesh.bounds.maxY, 3);
});


test('builds a continuous swept solid for an arc wall', () => {
  const created = createArcWall(base(), { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { levelId: 'L1', thickness: 0.16, height: 2.8 });
  const mesh = buildParametricWallGeometry(created.wall, 0);
  assert.ok(mesh.triangleCount > 100);
  assert.ok(mesh.bounds.minX < -1);
  assert.ok(mesh.bounds.maxX > 1);
  assert.equal(mesh.bounds.maxY, 2.8);
});

test('builds outline edges for generated straight walls with a clean silhouette', () => {
  const { wall } = createParametricWall(base(), { x: 1, z: 2 }, { x: 5, z: 2 }, { levelId: 'L1', thickness: 0.2, height: 3.1 });
  const edges = buildParametricWallEdgeGeometry(wall, 2.5);
  assert.equal(edges.segmentCount, 12);
  assert.equal(edges.verticalSegmentCount, 4);
  assert.equal(edges.positions.length, edges.segmentCount * 6);
  assert.equal(edges.bounds.minY, 2.5);
  assert.ok(Math.abs(edges.bounds.maxY - 5.6) < 1e-6);
});

test('curved wall edges stay smooth without a vertical stripe at every arc tessellation point', () => {
  const created = createArcWall(base(), { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { levelId: 'L1', thickness: 0.16, height: 2.8 });
  const outline = buildParametricWallEdgeGeometry(created.wall, 0);
  assert.equal(outline.verticalSegmentCount, 4);
  assert.ok(outline.segmentCount < 2 * 100 + 4);
});
