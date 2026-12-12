import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveRoomBoundaryFromIfcWalls, estimateIfcWallAxis } from './ifcWallRoomLoop.mjs';
import { createEmptySketchDocument, createManualSketchRoom } from './sketchDocument.mjs';

function wallSection(globalId, start, end, thickness = 0.2) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const length = Math.hypot(dx, dz);
  const normal = { x: -dz / length * thickness / 2, z: dx / length * thickness / 2 };
  const points = [
    { x: start.x + normal.x, z: start.z + normal.z },
    { x: end.x + normal.x, z: end.z + normal.z },
    { x: end.x - normal.x, z: end.z - normal.z },
    { x: start.x - normal.x, z: start.z - normal.z },
  ];
  return { globalId, name: globalId, paths: [{ closed: true, points }] };
}

const squareWalls = () => [
  wallSection('north', { x: 0, z: 0 }, { x: 5, z: 0 }),
  wallSection('east', { x: 5, z: 0 }, { x: 5, z: 4 }),
  wallSection('south', { x: 5, z: 4 }, { x: 0, z: 4 }),
  wallSection('west', { x: 0, z: 4 }, { x: 0, z: 0 }),
];

test('estimates a rotated IFC wall axis and thickness using its section points', () => {
  const section = wallSection('diagonal', { x: 1, z: 2 }, { x: 4, z: 5 }, 0.18);
  const result = estimateIfcWallAxis(section);
  assert.equal(result.error, null);
  assert.ok(Math.abs(result.wall.length - Math.sqrt(18)) < 1e-4);
  assert.ok(Math.abs(result.wall.thickness - 0.18) < 1e-4);
});

test('derives the clear inside room boundary from four connected IFC wall runs', () => {
  const walls = squareWalls();
  const result = deriveRoomBoundaryFromIfcWalls(walls, ['west', 'north', 'south', 'east']);
  assert.equal(result.error, null);
  assert.equal(result.boundary.length, 4);
  assert.ok(Math.abs(result.areaM2 - ((5 - 0.2) * (4 - 0.2))) < 0.02);
  assert.ok(result.boundary.every((point) => Number.isFinite(point.x) && Number.isFinite(point.z)));
  assert.deepEqual(new Set(result.wallGlobalIds), new Set(['north', 'east', 'south', 'west']));
});

test('requires at least three selected wall segments and ignores duplicate IDs', () => {
  const tooFew = deriveRoomBoundaryFromIfcWalls(squareWalls(), ['north', 'east']);
  assert.equal(tooFew.boundary, null);
  assert.match(tooFew.error, /at least three/);

  const result = deriveRoomBoundaryFromIfcWalls(squareWalls(), ['north', 'east', 'south', 'north', 'west']);
  assert.equal(result.error, null);
  assert.equal(result.diagnostics.selectedSegmentCount, 4);
});

test('rejects selected wall runs that do not connect into one closed loop', () => {
  const walls = [
    wallSection('a', { x: 0, z: 0 }, { x: 3, z: 0 }),
    wallSection('b', { x: 5, z: 0 }, { x: 5, z: 3 }),
    wallSection('c', { x: 5, z: 5 }, { x: 0, z: 5 }),
    wallSection('d', { x: -2, z: 3 }, { x: -2, z: 0 }),
  ];
  const result = deriveRoomBoundaryFromIfcWalls(walls, ['a', 'b', 'c', 'd']);
  assert.equal(result.boundary, null);
  assert.match(result.error, /do not form one closed room boundary/);
});

test('bridges doorway gaps by merging two collinear IFC wall fragments into one run', () => {
  const walls = [
    wallSection('north-left', { x: 0, z: 0 }, { x: 1.9, z: 0 }),
    wallSection('north-right', { x: 2.9, z: 0 }, { x: 5, z: 0 }),
    wallSection('east', { x: 5, z: 0 }, { x: 5, z: 4 }),
    wallSection('south', { x: 5, z: 4 }, { x: 0, z: 4 }),
    wallSection('west', { x: 0, z: 4 }, { x: 0, z: 0 }),
  ];
  const result = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  assert.equal(result.error, null);
  assert.equal(result.diagnostics.selectedSegmentCount, 5);
  assert.equal(result.diagnostics.wallRunCount, 4);
  assert.equal(result.diagnostics.mergedFragmentCount, 1);
  assert.deepEqual(new Set(result.wallGlobalIds), new Set(walls.map((wall) => wall.globalId)));
  assert.ok(result.areaM2 > 18 && result.areaM2 < 19);
});

test('groups multiple short collinear IFC sections into one longer wall run', () => {
  const walls = [
    wallSection('north-a', { x: 0, z: 0 }, { x: 1.2, z: 0 }),
    wallSection('north-b', { x: 1.25, z: 0 }, { x: 2.5, z: 0 }),
    wallSection('north-c', { x: 2.55, z: 0 }, { x: 5, z: 0 }),
    ...squareWalls().slice(1),
  ];
  const result = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  assert.equal(result.error, null);
  assert.equal(result.diagnostics.wallRunCount, 4);
  assert.equal(result.diagnostics.mergedFragmentCount, 2);
});

test('supports polygonal rooms with more than four wall runs', () => {
  const corners = [
    { x: 0, z: 0 },
    { x: 4, z: 0 },
    { x: 5, z: 2 },
    { x: 3, z: 4 },
    { x: 0, z: 3 },
  ];
  const walls = corners.map((point, index) => wallSection(
    `pentagon-${index}`,
    point,
    corners[(index + 1) % corners.length],
    0.16,
  ));
  const result = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  assert.equal(result.error, null);
  assert.equal(result.diagnostics.wallRunCount, 5);
  assert.equal(result.boundary.length, 5);
  assert.ok(result.areaM2 > 12 && result.areaM2 < 16);
});

test('derives an oblique quadrilateral room instead of forcing it into an axis-aligned rectangle', () => {
  const corners = [
    { x: 0, z: 0 },
    { x: 4, z: 0 },
    { x: 3.5, z: 3 },
    { x: 0.5, z: 3 },
  ];
  const walls = corners.map((point, index) => wallSection(
    `oblique-${index}`,
    point,
    corners[(index + 1) % corners.length],
    0.16,
  ));
  const result = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  assert.equal(result.error, null);
  assert.equal(result.boundary.length, 4);
  assert.ok(result.boundary.some((point) => Math.abs(point.x - 0.5) > 0.1));
  assert.ok(result.areaM2 > 8 && result.areaM2 < 12);
});

test('persists every selected source fragment identity on the created manual room', () => {
  const walls = [
    wallSection('north-left', { x: 0, z: 0 }, { x: 1.9, z: 0 }),
    wallSection('north-right', { x: 2.9, z: 0 }, { x: 5, z: 0 }),
    ...squareWalls().slice(1),
  ];
  const preview = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  const created = createManualSketchRoom(createEmptySketchDocument(), preview.boundary, 'L1', {
    name: 'Kitchen',
    type: 'kitchen',
    boundaryWallGlobalIds: preview.wallGlobalIds,
    metadata: {
      authoringMode: 'ifc-wall-loop',
      physicalRoomBoundary: { outer: preview.boundary, holes: [] },
      physicalRoomBoundaryWallGlobalIds: preview.wallGlobalIds,
      wallLoopDiagnostics: preview.diagnostics,
    },
  });
  assert.equal(created.validation.valid, true);
  assert.equal(created.room.name, 'Kitchen');
  assert.deepEqual(new Set(created.room.boundaryWallGlobalIds), new Set(walls.map((wall) => wall.globalId)));
  assert.deepEqual(new Set(created.room.metadata.physicalRoomBoundaryWallGlobalIds), new Set(walls.map((wall) => wall.globalId)));
});

test('bridges a doorway at a room corner using wall-centreline intersection within the corner allowance', () => {
  const walls = [
    // The north wall starts 1.5 m away from the west wall because the opening
    // is at the corner. Their centre-lines still identify the intended corner.
    wallSection('north-after-door', { x: 1.5, z: 0 }, { x: 5, z: 0 }),
    wallSection('east', { x: 5, z: 0 }, { x: 5, z: 4 }),
    wallSection('south', { x: 5, z: 4 }, { x: 0, z: 4 }),
    wallSection('west', { x: 0, z: 4 }, { x: 0, z: 0 }),
  ];
  const result = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  assert.equal(result.error, null);
  assert.equal(result.boundary.length, 4);
  assert.ok(result.diagnostics.maxCornerExtension > 1.4);
  assert.ok(result.diagnostics.maxCornerExtension <= 1.8);
  assert.ok(result.areaM2 > 17 && result.areaM2 < 20);
});

test('uses the intersection inside a continuous exterior wall when the room corner is a T-junction', () => {
  const walls = [
    // The exterior wall continues 2 m beyond the bedroom corner into another room.
    wallSection('continuous-north-exterior', { x: 0, z: 0 }, { x: 7, z: 0 }),
    wallSection('east', { x: 5, z: 0 }, { x: 5, z: 4 }),
    wallSection('south', { x: 5, z: 4 }, { x: 0, z: 4 }),
    wallSection('west', { x: 0, z: 4 }, { x: 0, z: 0 }),
  ];
  const result = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  assert.equal(result.error, null);
  assert.equal(result.boundary.length, 4);
  assert.ok(result.areaM2 > 18 && result.areaM2 < 20);
  assert.ok(result.diagnostics.maxCornerExtension < 1e-8);
});


test('reconstructs a bedroom-like loop from seven IFC pieces grouped into four wall runs with corner openings', () => {
  const walls = [
    wallSection('north-a', { x: 1.2, z: 0 }, { x: 2.8, z: 0 }),
    wallSection('north-b', { x: 3.0, z: 0 }, { x: 5, z: 0 }),
    wallSection('west', { x: 0, z: 0.2 }, { x: 0, z: 4 }),
    wallSection('south', { x: 0, z: 4 }, { x: 5, z: 4 }),
    wallSection('east-a', { x: 5, z: 0 }, { x: 5, z: 1.2 }),
    wallSection('east-b', { x: 5, z: 1.6 }, { x: 5, z: 2.8 }),
    wallSection('east-c', { x: 5, z: 3.3 }, { x: 5, z: 4 }),
  ];
  const result = deriveRoomBoundaryFromIfcWalls(walls, walls.map((wall) => wall.globalId));
  assert.equal(result.error, null);
  assert.equal(result.diagnostics.selectedSegmentCount, 7);
  assert.equal(result.diagnostics.wallRunCount, 4);
  assert.equal(result.diagnostics.mergedFragmentCount, 3);
  assert.ok(result.diagnostics.maxCornerExtension >= 1.1);
  assert.ok(result.areaM2 > 17 && result.areaM2 < 20);
  assert.deepEqual(new Set(result.wallGlobalIds), new Set(walls.map((wall) => wall.globalId)));
});
