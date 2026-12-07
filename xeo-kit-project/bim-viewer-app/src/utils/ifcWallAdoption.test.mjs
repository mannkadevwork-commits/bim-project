import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptySketchDocument } from './sketchDocument.mjs';
import {
  inspectIfcWallAdoption,
  adoptIfcWallIntoSketchDocument,
} from './ifcWallAdoption.mjs';
import {
  updateParametricWall,
  deleteParametricWall,
  createHostedOpening,
} from './parametricFloorPlan.mjs';

const section = (overrides = {}) => ({
  globalId: '2Xx9Yc0Pz0fQw0B1AbCdEf',
  expressId: 42,
  name: 'Interior Wall 01',
  ifcType: 'IFCWALL',
  minY: 0,
  maxY: 3,
  openingCount: 0,
  paths: [{
    closed: true,
    points: [
      { x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 0.2 }, { x: 0, z: 0.2 },
    ],
  }],
  ...overrides,
});

const mesh = (overrides = {}) => ({
  globalId: '2Xx9Yc0Pz0fQw0B1AbCdEf',
  expressId: 42,
  minY: 0,
  maxY: 3,
  openingCount: 0,
  displayStyle: { diffuse: [0.42, 0.46, 0.52], alpha: 1, source: 'ifc-style' },
  ...overrides,
});

test('adopts simple straight IFC wall while preserving GlobalId, express ID and IFC style', () => {
  const result = inspectIfcWallAdoption(section(), mesh(), 0);
  assert.equal(result.adoptable, true);
  assert.equal(result.wall.source, 'ifc');
  assert.equal(result.wall.sourceGlobalId, '2Xx9Yc0Pz0fQw0B1AbCdEf');
  assert.equal(result.wall.sourceExpressId, 42);
  assert.deepEqual(result.wall.displayStyle.diffuse, [0.42, 0.46, 0.52]);
  assert.ok(Math.abs(result.diagnostics.length - 4) < 1e-6);
  assert.ok(Math.abs(result.diagnostics.thickness - 0.2) < 1e-6);
});

test('does not adopt IFC walls with existing opening relationships', () => {
  const result = inspectIfcWallAdoption(section({ openingCount: 1 }), mesh({ openingCount: 1 }), 0);
  assert.equal(result.adoptable, false);
  assert.match(result.reason, /existing door\/window openings/);
});

test('adoption preserves the source record and is idempotent by GlobalId', () => {
  const document = { ...createEmptySketchDocument(), levels: [{ id: 'L1', elevationY: 0 }] };
  const first = adoptIfcWallIntoSketchDocument(document, section(), mesh(), 0, 'L1');
  assert.equal(first.error, null);
  assert.equal(first.created, true);
  const second = adoptIfcWallIntoSketchDocument(first.document, section(), mesh(), 0, 'L1');
  assert.equal(second.created, false);
  assert.equal(second.wall.id, first.wall.id);
  assert.equal(second.document.walls.length, 1);
});

test('editing an adopted IFC wall marks it as a geometry override but retains its source identity', () => {
  const document = { ...createEmptySketchDocument(), levels: [{ id: 'L1', elevationY: 0 }] };
  const adopted = adoptIfcWallIntoSketchDocument(document, section(), mesh(), 0, 'L1');
  const changed = updateParametricWall(adopted.document, adopted.wall.id, { thickness: 0.24, end: { x: 4.5, z: 0 } });
  assert.equal(changed.error, null);
  assert.equal(changed.wall.geometryEdited, true);
  assert.equal(changed.wall.sourceGlobalId, section().globalId);
  assert.equal(changed.wall.sourceExpressId, 42);
  assert.equal(changed.wall.thickness, 0.24);
});

test('deleting an adopted IFC wall creates a source-linked tombstone instead of erasing provenance', () => {
  const document = { ...createEmptySketchDocument(), levels: [{ id: 'L1', elevationY: 0 }] };
  const adopted = adoptIfcWallIntoSketchDocument(document, section(), mesh(), 0, 'L1');
  const changed = updateParametricWall(adopted.document, adopted.wall.id, { thickness: 0.24 });
  const deleted = deleteParametricWall(changed.document, adopted.wall.id);
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.document.walls.length, 1);
  assert.equal(deleted.document.walls[0].deleted, true);
  assert.equal(deleted.document.walls[0].sourceGlobalId, section().globalId);
});

test('a new hosted opening on an adopted IFC wall activates the 3D geometry override', () => {
  const document = { ...createEmptySketchDocument(), levels: [{ id: 'L1', elevationY: 0 }] };
  const adopted = adoptIfcWallIntoSketchDocument(document, section(), mesh(), 0, 'L1');
  const result = createHostedOpening(adopted.document, adopted.wall.id, 1.2, { kind: 'door', width: 0.9, height: 2.1 });
  assert.equal(result.error, null);
  const host = result.document.walls.find((wall) => wall.id === adopted.wall.id);
  assert.equal(host.geometryEdited, true);
  assert.equal(result.document.openings.length, 1);
});


test('does not adopt disconnected wall fragments even when the IFC has no formal opening relation', () => {
  const splitSection = section({
    paths: [
      { closed: true, points: [{ x: 0, z: 0 }, { x: 1.8, z: 0 }, { x: 1.8, z: 0.2 }, { x: 0, z: 0.2 }] },
      { closed: true, points: [{ x: 2.2, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 0.2 }, { x: 2.2, z: 0.2 }] },
    ],
  });
  const result = inspectIfcWallAdoption(splitSection, mesh(), 0);
  assert.equal(result.adoptable, false);
  assert.match(result.reason, /disconnected fragments/);
});
