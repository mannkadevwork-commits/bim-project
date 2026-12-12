import test from 'node:test';
import assert from 'node:assert/strict';
import { sectionIfcMeshAtY, sectionIfcMeshesAtY, toIfcSectionPath, formatIfcPathNumber } from './ifcMeshSection.mjs';
import { snapPointToIfcWall } from './ifcSketchPlan.mjs';

const boxWall = () => ({
  expressId: 42,
  globalId: 'wall-guid-42',
  name: 'Test wall',
  ifcType: 'IFCWALL',
  minY: 0,
  maxY: 3,
  vertices: new Float32Array([
    0, 0, 0,  4, 0, 0,  4, 3, 0,  0, 3, 0,
    0, 0, 0.2,  4, 0, 0.2,  4, 3, 0.2,  0, 3, 0.2,
  ]),
  indices: new Uint32Array([
    0, 1, 2, 0, 2, 3,
    1, 5, 6, 1, 6, 2,
    5, 4, 7, 5, 7, 6,
    4, 0, 3, 4, 3, 7,
  ]),
});

test('horizontal section follows actual mesh edges and preserves wall thickness', () => {
  const result = sectionIfcMeshAtY(boxWall(), 1);
  assert.equal(result.paths.length, 1);
  assert.equal(result.paths[0].closed, true);
  assert.ok(result.paths[0].points.length >= 4);
  const xs = result.paths[0].points.map((point) => point.x);
  const zs = result.paths[0].points.map((point) => point.z);
  assert.equal(Math.min(...xs), 0);
  assert.equal(Math.max(...xs), 4);
  assert.equal(Math.min(...zs), 0);
  assert.ok(Math.abs(Math.max(...zs) - 0.2) < 1e-5);
  assert.ok(result.segments.length >= 4);
});

test('sections each wall mesh at the supplied floor cut height and keeps source identity', () => {
  const result = sectionIfcMeshesAtY([boxWall()], 1);
  assert.equal(result.sections.length, 1);
  assert.equal(result.sections[0].globalId, 'wall-guid-42');
  assert.ok(result.segments.length >= 4);
});

test('skips meshes that do not cross the horizontal section plane', () => {
  const mesh = boxWall();
  assert.deepEqual(sectionIfcMeshAtY(mesh, 3.5), { paths: [], segments: [] });
});

test('converts closed mesh section paths to SVG linework', () => {
  const result = sectionIfcMeshAtY(boxWall(), 1);
  const path = toIfcSectionPath(result.paths);
  assert.match(path, /^M /);
  assert.match(path, / Z$/);
});

test('snaps a point to the nearest actual wall face segment', () => {
  const segment = { a: { x: 0, z: 0 }, b: { x: 4, z: 0 }, globalId: 'wall-guid-42', expressId: 42 };
  const result = snapPointToIfcWall({ x: 1.75, z: 0.06 }, [segment], 0.1);
  assert.equal(result.snapped, true);
  assert.deepEqual(result.point, { x: 1.75, z: 0 });
  assert.equal(result.target.globalId, 'wall-guid-42');
  assert.equal(result.distance, 0.06);
});

test('does not snap points outside tolerance', () => {
  const segment = { a: { x: 0, z: 0 }, b: { x: 4, z: 0 } };
  const result = snapPointToIfcWall({ x: 1.75, z: 0.2 }, [segment], 0.1);
  assert.equal(result.snapped, false);
});


test('serializes tiny IFC coordinates without scientific notation in SVG paths', () => {
  const path = toIfcSectionPath([{ closed: true, points: [
    { x: -2.14576729717e-8, z: -29.73 },
    { x: 4.25, z: -29.73 },
    { x: 4.25, z: 2.14576729717e-8 },
  ] }]);
  assert.equal(path, 'M 0 -29.73 L 4.25 -29.73 L 4.25 0 Z');
  assert.doesNotMatch(path, /e[+-]?\d/i);
  assert.equal(formatIfcPathNumber(-2.14576729717e-8), '0');
});
