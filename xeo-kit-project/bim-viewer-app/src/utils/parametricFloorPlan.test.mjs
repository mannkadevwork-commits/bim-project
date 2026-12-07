import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptySketchDocument } from './sketchDocument.mjs';
import {
  createParametricWall,
  createRectangleWalls,
  createArcWall,
  updateParametricWall,
  moveParametricWall,
  deleteParametricWall,
  createHostedOpening,
  deriveClosedFacesFromWalls,
  syncWallDerivedRooms,
  resolvePlanPoint,
  wallLength,
  tessellateWall,
  getParametricWallsForScene,
  splitParametricWall,
  mergeParametricWalls,
  alignParametricWallDirection,
  flipParametricFloorPlan,
  splitRoomRegionByLine,
} from './parametricFloorPlan.mjs';

const empty = () => ({ ...createEmptySketchDocument(), levels: [{ id: 'L1', label: 'Level 1', elevationY: 0 }] });

test('creates a parametric straight wall in metre coordinates', () => {
  const result = createParametricWall(empty(), { x: 0, z: 0 }, { x: 4, z: 0 }, { levelId: 'L1', thickness: 0.2, height: 3.2, wallType: 'exterior' });
  assert.equal(result.error, null);
  assert.equal(wallLength(result.wall), 4);
  assert.equal(result.wall.thickness, 0.2);
  assert.equal(result.wall.wallType, 'exterior');
  assert.equal(result.document.walls.length, 1);
});

test('rejects zero-length walls', () => {
  const result = createParametricWall(empty(), { x: 1, z: 1 }, { x: 1, z: 1 });
  assert.match(result.error, /at least 5 cm/);
});

test('rectangle tool creates four connected wall segments and one closed face', () => {
  const result = createRectangleWalls(empty(), { x: 0, z: 0 }, { x: 5, z: 4 }, { levelId: 'L1', thickness: 0.15 });
  assert.equal(result.error, null);
  assert.equal(result.walls.length, 4);
  const faces = deriveClosedFacesFromWalls(result.document.walls, 'L1');
  assert.equal(faces.length, 1);
  assert.ok(Math.abs(faces[0].areaM2 - ((5 - 0.15) * (4 - 0.15))) < 1e-6);
  assert.ok(faces[0].areaM2 < 20, 'room area should be measured inside the wall faces, not at the centreline loop');
});

test('two adjoining rectangles create two interior faces, not one exterior face', () => {
  let doc = empty();
  let first = createRectangleWalls(doc, { x: 0, z: 0 }, { x: 4, z: 3 }, { levelId: 'L1' });
  doc = first.document;
  // Shared partition intentionally overlaps the common boundary; edge de-duplication keeps one graph edge.
  const shared = createParametricWall(doc, { x: 4, z: 0 }, { x: 4, z: 3 }, { levelId: 'L1' });
  doc = shared.document;
  const second = createRectangleWalls(doc, { x: 4, z: 0 }, { x: 8, z: 3 }, { levelId: 'L1' });
  const faces = deriveClosedFacesFromWalls(second.document.walls, 'L1');
  assert.equal(faces.length, 2);
  assert.ok(faces.every((face) => Math.abs(face.areaM2 - ((4 - 0.12) * (3 - 0.12))) < 0.02));
});

test('three-point arc wall computes and tessellates a real arc', () => {
  const result = createArcWall(empty(), { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { levelId: 'L1', thickness: 0.12 });
  assert.equal(result.error, null);
  assert.equal(result.wall.kind, 'arc');
  assert.ok(Math.abs(result.wall.radius - 1) < 1e-6);
  const points = tessellateWall(result.wall, 0.1);
  assert.ok(points.length > 10);
  assert.ok(Math.abs(points[Math.floor(points.length / 2)].z - 1) < 0.02);
});

test('updates wall thickness, height and endpoints without changing identity', () => {
  const created = createParametricWall(empty(), { x: 0, z: 0 }, { x: 3, z: 0 }, { levelId: 'L1' });
  const changed = updateParametricWall(created.document, created.wall.id, { thickness: 0.25, height: 3.4, end: { x: 4, z: 0 } });
  assert.equal(changed.error, null);
  assert.equal(changed.wall.id, created.wall.id);
  assert.equal(changed.wall.thickness, 0.25);
  assert.equal(changed.wall.height, 3.4);
  assert.equal(wallLength(changed.wall), 4);
});

test('moves selected wall as a unit', () => {
  const created = createParametricWall(empty(), { x: 1, z: 2 }, { x: 4, z: 2 }, { levelId: 'L1' });
  const moved = moveParametricWall(created.document, created.wall.id, -1, 3);
  const wall = moved.document.walls[0];
  assert.deepEqual(wall.start, { x: 0, z: 5 });
  assert.deepEqual(wall.end, { x: 3, z: 5 });
});

test('deleting a wall also removes its hosted openings', () => {
  const created = createParametricWall(empty(), { x: 0, z: 0 }, { x: 4, z: 0 }, { levelId: 'L1' });
  const withOpening = createHostedOpening(created.document, created.wall.id, 1.2, { kind: 'door', width: 0.9 });
  assert.equal(withOpening.document.openings.length, 1);
  const deleted = deleteParametricWall(withOpening.document, created.wall.id);
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.document.walls.length, 0);
  assert.equal(deleted.document.openings.length, 0);
});

test('hosted door and window dimensions are constrained to the host wall', () => {
  const created = createParametricWall(empty(), { x: 0, z: 0 }, { x: 3, z: 0 }, { levelId: 'L1', height: 3 });
  const door = createHostedOpening(created.document, created.wall.id, 0.7, { kind: 'door', width: 0.9, height: 2.1 });
  const window = createHostedOpening(door.document, created.wall.id, 1.8, { kind: 'window', width: 1, height: 1.2, sillHeight: 0.9 });
  assert.equal(window.document.openings.length, 2);
  assert.equal(createHostedOpening(window.document, created.wall.id, 2.9, { kind: 'door', width: 0.9 }).opening, null);
});

test('wall-derived rooms receive persistent names and IDs across sync', () => {
  const rect = createRectangleWalls(empty(), { x: 0, z: 0 }, { x: 4, z: 3 }, { levelId: 'L1' });
  const first = syncWallDerivedRooms(rect.document, 'L1');
  assert.equal(first.rooms.length, 1);
  const id = first.rooms[0].id;
  const named = { ...first, rooms: first.rooms.map((room) => ({ ...room, name: 'Kitchen', type: 'kitchen' })) };
  const second = syncWallDerivedRooms(named, 'L1');
  assert.equal(second.rooms[0].id, id);
  assert.equal(second.rooms[0].name, 'Kitchen');
});

test('wall snapping resolves a cursor to an existing wall face centerline', () => {
  const created = createParametricWall(empty(), { x: 0, z: 1 }, { x: 4, z: 1 }, { levelId: 'L1' });
  const snapped = resolvePlanPoint({ x: 2, z: 1.06 }, { walls: created.document.walls, snapTolerance: 0.1 });
  assert.deepEqual(snapped.point, { x: 2, z: 1 });
  assert.equal(snapped.snapped.kind, 'edge');
});


test('rejects overlapping openings on the same wall', () => {
  const created = createParametricWall(empty(), { x: 0, z: 0 }, { x: 5, z: 0 }, { levelId: 'L1' });
  const first = createHostedOpening(created.document, created.wall.id, 1, { kind: 'door', width: 1 });
  const overlap = createHostedOpening(first.document, created.wall.id, 1.6, { kind: 'window', width: 1 });
  assert.match(overlap.error, /overlaps another/);
  assert.equal(overlap.document.openings.length, 1);
});

test('imported IFC reference walls cannot be modified or host editable openings', () => {
  const imported = createParametricWall(empty(), { x: 0, z: 0 }, { x: 4, z: 0 }, { levelId: 'L1' });
  const document = { ...imported.document, walls: imported.document.walls.map((wall) => ({ ...wall, source: 'ifc' })) };
  assert.match(updateParametricWall(document, imported.wall.id, { thickness: 0.3 }).error, /reference geometry/);
  assert.match(createHostedOpening(document, imported.wall.id, 1, { kind: 'door' }).error, /reference geometry/);
});


test('arc radius edits preserve its centre and recompute exact endpoints', () => {
  const created = createArcWall(empty(), { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }, { levelId: 'L1', thickness: 0.12 });
  const changed = updateParametricWall(created.document, created.wall.id, { radius: 1.5 });
  assert.equal(changed.error, null);
  assert.ok(Math.abs(Math.hypot(changed.wall.start.x - changed.wall.center.x, changed.wall.start.z - changed.wall.center.z) - 1.5) < 1e-6);
  assert.ok(Math.abs(Math.hypot(changed.wall.end.x - changed.wall.center.x, changed.wall.end.z - changed.wall.center.z) - 1.5) < 1e-6);
});

test('new authored walls retain the source IFC display style used by the floor-plan editor', () => {
  const displayStyle = { diffuse: [0.38, 0.42, 0.48], alpha: 1, source: 'ifc-style' };
  const result = createParametricWall(empty(), { x: 0, z: 0 }, { x: 4, z: 0 }, { levelId: 'L1', displayStyle });
  assert.deepEqual(result.wall.displayStyle.diffuse, displayStyle.diffuse);
  assert.equal(result.wall.displayStyle.source, 'ifc-style');
});


test('scene proxy filter includes manual and edited IFC walls but excludes untouched/deleted IFC references', () => {
  const walls = [
    { id: 'manual', source: 'manual' },
    { id: 'ifc-reference', source: 'ifc', adopted: false, geometryEdited: false },
    { id: 'ifc-adopted-clean', source: 'ifc', adopted: true, geometryEdited: false },
    { id: 'ifc-edited', source: 'ifc', adopted: true, geometryEdited: true },
    { id: 'ifc-deleted', source: 'ifc', adopted: true, geometryEdited: true, deleted: true },
  ];
  assert.deepEqual(getParametricWallsForScene(walls).map((wall) => wall.id), ['manual', 'ifc-edited']);
});

test('split wall retains the original identity and rehosts openings to the second segment', () => {
  const seeded = createEmptySketchDocument();
  const created = createParametricWall(seeded, { x: 0, z: 0 }, { x: 6, z: 0 });
  const opening = createHostedOpening(created.document, created.wall.id, 4.2, { kind: 'window', width: 0.9, height: 1.2, sillHeight: 0.8 });
  const split = splitParametricWall(opening.document, created.wall.id, 3);
  assert.equal(split.error, null);
  assert.equal(split.walls.length, 2);
  assert.equal(split.walls[0].id, created.wall.id);
  assert.equal(split.walls[1].start.x, 3);
  assert.equal(split.document.openings[0].hostWallId, split.walls[1].id);
  assert.ok(Math.abs(split.document.openings[0].offset - 1.2) < 1e-8);
});

test('split wall rejects a cut through a hosted opening', () => {
  const created = createParametricWall(createEmptySketchDocument(), { x: 0, z: 0 }, { x: 6, z: 0 });
  const opening = createHostedOpening(created.document, created.wall.id, 2, { kind: 'door', width: 1, height: 2.1 });
  const split = splitParametricWall(opening.document, created.wall.id, 2.5);
  assert.match(split.error, /crosses a door or window/);
});

test('merge compatible collinear wall segments and preserve hosted opening offsets', () => {
  const first = createParametricWall(createEmptySketchDocument(), { x: 0, z: 0 }, { x: 3, z: 0 });
  const second = createParametricWall(first.document, { x: 3, z: 0 }, { x: 6, z: 0 });
  const withOpening = createHostedOpening(second.document, second.wall.id, 0.5, { kind: 'door', width: 0.9, height: 2.1 });
  const merged = mergeParametricWalls(withOpening.document, first.wall.id, second.wall.id);
  assert.equal(merged.error, null);
  assert.equal(merged.wall.start.x, 0);
  assert.equal(merged.wall.end.x, 6);
  assert.equal(merged.document.walls.length, 1);
  assert.equal(merged.document.openings[0].hostWallId, first.wall.id);
  assert.equal(merged.document.openings[0].offset, 3.5);
});

test('merge rejects non-collinear or incompatible walls', () => {
  const first = createParametricWall(createEmptySketchDocument(), { x: 0, z: 0 }, { x: 3, z: 0 });
  const second = createParametricWall(first.document, { x: 3, z: 0 }, { x: 3, z: 3 });
  const merged = mergeParametricWalls(second.document, first.wall.id, second.wall.id);
  assert.match(merged.error, /not collinear/);
});

test('align wall to the reference centreline while preserving its length', () => {
  const first = createParametricWall(createEmptySketchDocument(), { x: 0, z: 0 }, { x: 5, z: 0 });
  const target = createParametricWall(first.document, { x: 1, z: 2 }, { x: 4, z: 3 });
  const aligned = alignParametricWallDirection(target.document, target.wall.id, first.wall.id);
  assert.equal(aligned.error, null);
  assert.ok(Math.abs(aligned.wall.start.z - aligned.wall.end.z) < 1e-8);
  assert.ok(Math.abs(wallLength(aligned.wall) - wallLength(target.wall)) < 1e-8);
  assert.ok(Math.abs((aligned.wall.start.z + aligned.wall.end.z) / 2) < 1e-8);
  assert.ok(Math.abs((aligned.wall.start.x + aligned.wall.end.x) / 2 - 2.5) < 1e-8);
});

test('flip floor plan reflects authored walls and preserves wall lengths', () => {
  const first = createParametricWall(createEmptySketchDocument(), { x: 1, z: 0 }, { x: 5, z: 0 }, { levelId: 'L1' });
  const flipped = flipParametricFloorPlan(first.document, 'L1', 'x');
  assert.equal(flipped.error, null);
  assert.equal(flipped.flippedWalls, 1);
  assert.ok(Math.abs(wallLength(flipped.document.walls[0]) - 4) < 1e-8);
  assert.equal(flipped.document.walls[0].start.x, 5);
  assert.equal(flipped.document.walls[0].end.x, 1);
});


test('flip uses the supplied full IFC reference bounds instead of a sparse authored subset', () => {
  const first = createParametricWall(createEmptySketchDocument(), { x: 8, z: 0 }, { x: 10, z: 0 }, { levelId: 'L1' });
  const flipped = flipParametricFloorPlan(first.document, 'L1', 'x', { minX: 0, maxX: 10 });
  assert.equal(flipped.error, null);
  assert.equal(flipped.document.walls[0].start.x, 2);
  assert.equal(flipped.document.walls[0].end.x, 0);
});

test('split room region by a line creates two valid polygons whose areas sum to the original', () => {
  const split = splitRoomRegionByLine(
    [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 4 }, { x: 0, z: 4 }],
    { x: 3, z: -1 }, { x: 3, z: 5 },
  );
  assert.equal(split.error, null);
  assert.equal(split.regions.length, 2);
  assert.deepEqual(split.areaM2, [12, 12]);
});

test('hidden walls are excluded from generated 3D scene walls', () => {
  const created = createParametricWall(createEmptySketchDocument(), { x: 0, z: 0 }, { x: 3, z: 0 });
  const hidden = updateParametricWall(created.document, created.wall.id, { visible: false });
  assert.equal(hidden.error, null);
  assert.equal(getParametricWallsForScene(hidden.document.walls).length, 0);
});

test('locked walls reject geometry edits and delete until unlocked', () => {
  const created = createParametricWall(createEmptySketchDocument(), { x: 0, z: 0 }, { x: 3, z: 0 });
  const locked = updateParametricWall(created.document, created.wall.id, { locked: true });
  const edited = updateParametricWall(locked.document, created.wall.id, { thickness: 0.2 });
  const deleted = deleteParametricWall(locked.document, created.wall.id);
  assert.match(edited.error, /locked/);
  assert.match(deleted.error, /locked/);
  const unlocked = updateParametricWall(locked.document, created.wall.id, { locked: false });
  assert.equal(unlocked.error, null);
});
