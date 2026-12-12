import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIfcFloorMapModel, getIfcPlanBounds, getIfcPlanForLevel, getNearestIfcWallDisplayStyle, isPointInsideIfcPlan } from './ifcSketchPlan.mjs';

const footprint = (id, polygon, minY, maxY) => ({ id, polygon, minY, maxY });
const rectangle = (x1, z1, x2, z2) => [
  { x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 },
];

test('selects only wall footprints crossing the selected floor plan slice', () => {
  const plan = {
    wallFootprints: [
      footprint('ground-wall', rectangle(0, 0, 4, 0.15), 0, 2.8),
      footprint('upper-wall', rectangle(0, 0, 4, 0.15), 3, 5.8),
      footprint('continuous-wall', rectangle(0, 0, 0.15, 4), 0, 5.8),
    ],
    slabFootprints: [],
  };

  const ground = getIfcPlanForLevel(plan, [
    { id: 'ground', elevationY: 0 },
    { id: 'upper', elevationY: 3 },
  ], 'ground');
  const upper = getIfcPlanForLevel(plan, [
    { id: 'ground', elevationY: 0 },
    { id: 'upper', elevationY: 3 },
  ], 'upper');

  assert.deepEqual(ground.wallFootprints.map((item) => item.id), ['ground-wall', 'continuous-wall']);
  assert.deepEqual(upper.wallFootprints.map((item) => item.id), ['upper-wall', 'continuous-wall']);
});

test('selects a floor slab that intersects the selected level datum', () => {
  const plan = {
    wallFootprints: [],
    slabFootprints: [
      footprint('ground-slab', rectangle(0, 0, 5, 5), -0.12, 0),
      footprint('upper-slab', rectangle(0, 0, 5, 5), 2.88, 3),
    ],
  };
  const result = getIfcPlanForLevel(plan, [{ id: 'ground', elevationY: 0 }], 'ground');
  assert.deepEqual(result.slabFootprints.map((item) => item.id), ['ground-slab']);
});

test('computes bounds from IFC world X/Z coordinates without changing orientation', () => {
  const plan = {
    wallFootprints: [footprint('w', rectangle(10, -4, 14, 2), 0, 3)],
    slabFootprints: [],
  };
  const selected = getIfcPlanForLevel(plan, [{ id: 'l1', elevationY: 0 }], 'l1');
  const bounds = getIfcPlanBounds(selected);
  assert.ok(bounds.minX < 10);
  assert.ok(bounds.maxX > 14);
  assert.ok(bounds.minZ < -4);
  assert.ok(bounds.maxZ > 2);
});

test('falls back to supplied room bounds when IFC geometry is not available', () => {
  const fallback = { minX: -1, minZ: -1, maxX: 1, maxZ: 1, width: 2, height: 2 };
  assert.equal(getIfcPlanBounds({ wallFootprints: [], slabFootprints: [] }, fallback), fallback);
});


test('builds the compact floor map from IFC wall and slab footprints only', () => {
  const selected = {
    wallFootprints: [footprint('wall-1', rectangle(0, 0, 4, 0.2), 0, 3)],
    slabFootprints: [footprint('slab-1', rectangle(0, 0, 4, 4), -0.12, 0)],
  };
  const model = buildIfcFloorMapModel(selected, 304, 150, 12);
  assert.equal(model.empty, false);
  assert.equal(model.wallCount, 1);
  assert.equal(model.slabCount, 1);
  assert.match(model.walls[0].path, /^M /);
  assert.match(model.slabs[0].path, / Z$/);
  assert.ok(model.walls[0].points.every((point) => point.x >= 0 && point.x <= 304 && point.y >= 0 && point.y <= 150));
});

test('does not draw reconstructed room polygons when no IFC geometry is supplied', () => {
  const model = buildIfcFloorMapModel({ wallFootprints: [], slabFootprints: [] });
  assert.equal(model.empty, true);
  assert.deepEqual(model.walls, []);
  assert.deepEqual(model.slabs, []);
});


test('prefers exact horizontal IFC mesh sections over convex-hull footprints', () => {
  const wallMesh = {
    expressId: 9,
    globalId: 'exact-wall',
    name: 'Wall A',
    ifcType: 'IFCWALL',
    minY: 0,
    maxY: 3,
    vertices: new Float32Array([
      0, 0, 0, 4, 0, 0, 4, 3, 0, 0, 3, 0,
      0, 0, 0.2, 4, 0, 0.2, 4, 3, 0.2, 0, 3, 0.2,
    ]),
    indices: new Uint32Array([
      0, 1, 2, 0, 2, 3,
      1, 5, 6, 1, 6, 2,
      5, 4, 7, 5, 7, 6,
      4, 0, 3, 4, 3, 7,
    ]),
  };
  const selected = getIfcPlanForLevel({
    wallMeshes: [wallMesh],
    wallFootprints: [footprint('hull', rectangle(-1, -1, 8, 8), 0, 3)],
    slabMeshes: [],
    slabFootprints: [],
  }, [{ id: 'ground', elevationY: 0 }], 'ground');
  assert.equal(selected.hasWallGeometry, true);
  assert.equal(selected.hasPreciseWallSections, true);
  assert.equal(selected.wallSections.length, 1);
  assert.equal(selected.wallSections[0].globalId, 'exact-wall');
  assert.ok(selected.wallSegments.length >= 4);
  const bounds = getIfcPlanBounds(selected);
  assert.ok(bounds.minX > -1);
  assert.ok(bounds.maxX < 8);
});


test('marks footprint-only fallback as non-precision geometry', () => {
  const selected = getIfcPlanForLevel({
    wallFootprints: [footprint('legacy-wall', rectangle(0, 0, 4, 0.2), 0, 3)],
    slabFootprints: [],
  }, [{ id: 'ground', elevationY: 0 }], 'ground');
  assert.equal(selected.hasWallGeometry, true);
  assert.equal(selected.hasPreciseWallSections, false);
});

test('builds compact floor map from exact wall section paths', () => {
  const wallMesh = {
    expressId: 9,
    globalId: 'exact-wall',
    name: 'Wall A',
    ifcType: 'IFCWALL',
    minY: 0,
    maxY: 3,
    vertices: new Float32Array([
      0, 0, 0, 4, 0, 0, 4, 3, 0, 0, 3, 0,
      0, 0, 0.2, 4, 0, 0.2, 4, 3, 0.2, 0, 3, 0.2,
    ]),
    indices: new Uint32Array([
      0, 1, 2, 0, 2, 3,
      1, 5, 6, 1, 6, 2,
      5, 4, 7, 5, 7, 6,
      4, 0, 3, 4, 3, 7,
    ]),
  };
  const selected = getIfcPlanForLevel({ wallMeshes: [wallMesh], slabMeshes: [] }, [{ id: 'ground', elevationY: 0 }], 'ground');
  const model = buildIfcFloorMapModel(selected, 304, 150, 12);
  assert.equal(model.empty, false);
  assert.equal(model.exact, true);
  assert.equal(model.walls[0].exact, true);
  assert.match(model.walls[0].closedPath, / Z$/);
  assert.ok(model.walls[0].points.every((point) => point.x >= 0 && point.x <= 304 && point.y >= 0 && point.y <= 150));
});


test('restricts room drawing to the selected IFC slab footprint when a closed slab section exists', () => {
  const selected = {
    slabSections: [{ paths: [{ closed: true, points: rectangle(0, 0, 10, 8) }] }],
    geometryBounds: { minX: 0, maxX: 10, minZ: 0, maxZ: 8 },
  };
  assert.equal(isPointInsideIfcPlan({ x: 4, z: 4 }, selected), true);
  assert.equal(isPointInsideIfcPlan({ x: -1, z: 4 }, selected), false);
  assert.equal(isPointInsideIfcPlan({ x: 0.05, z: 4 }, selected), true);
});

test('uses the selected IFC geometry bounds when a closed slab footprint is unavailable', () => {
  const selected = { slabSections: [], geometryBounds: { minX: 0, maxX: 10, minZ: 0, maxZ: 8 } };
  assert.equal(isPointInsideIfcPlan({ x: 5, z: 4 }, selected), true);
  assert.equal(isPointInsideIfcPlan({ x: 11, z: 4 }, selected), false);
  assert.equal(isPointInsideIfcPlan({ x: 10.1, z: 4 }, selected, 0.2), true);
});


test('preserves nested slab voids when validating sketch points', () => {
  const selected = {
    slabSections: [{ paths: [
      { closed: true, points: rectangle(0, 0, 10, 8) },
      { closed: true, points: rectangle(4, 3, 6, 5) },
    ] }],
    geometryBounds: { minX: 0, maxX: 10, minZ: 0, maxZ: 8 },
  };
  assert.equal(isPointInsideIfcPlan({ x: 2, z: 2 }, selected), true);
  assert.equal(isPointInsideIfcPlan({ x: 5, z: 4 }, selected), false);
});


test('creates per-element adoption sections at each IFC wall mesh midpoint, including lintels outside the fixed 1m plan cut', () => {
  const makeBoxMesh = (globalId, expressId, minY, maxY, x1 = 0, z1 = 0) => ({
    globalId, expressId, name: globalId, ifcType: 'IFCWALL', minY, maxY,
    vertices: new Float32Array([
      x1, minY, z1, x1 + 4, minY, z1, x1 + 4, maxY, z1, x1, maxY, z1,
      x1, minY, z1 + 0.16, x1 + 4, minY, z1 + 0.16, x1 + 4, maxY, z1 + 0.16, x1, maxY, z1 + 0.16,
    ]),
    indices: new Uint32Array([
      0, 1, 2, 0, 2, 3,
      1, 5, 6, 1, 6, 2,
      5, 4, 7, 5, 7, 6,
      4, 0, 3, 4, 3, 7,
    ]),
  });
  const groundWall = makeBoxMesh('ground-wall', 1, 0, 3);
  const doorLintel = makeBoxMesh('door-lintel', 2, 2.18, 3, 0, 1);
  const plan = getIfcPlanForLevel({ wallMeshes: [groundWall, doorLintel], slabMeshes: [] }, [{ id: 'ground', elevationY: 0 }, { id: 'upper', elevationY: 3 }], 'ground');
  assert.equal(plan.wallSections.some((item) => item.globalId === 'ground-wall'), true);
  assert.equal(plan.wallSections.some((item) => item.globalId === 'door-lintel'), false);
  assert.equal(plan.wallAdoptionSections.some((item) => item.globalId === 'ground-wall' && Math.abs(item.sectionY - 1.5) < 1e-6), true);
  assert.equal(plan.wallAdoptionSections.some((item) => item.globalId === 'door-lintel' && Math.abs(item.sectionY - 2.59) < 1e-6), true);
  const upper = getIfcPlanForLevel({ wallMeshes: [groundWall, doorLintel], slabMeshes: [] }, [{ id: 'ground', elevationY: 0 }, { id: 'upper', elevationY: 3 }], 'upper');
  assert.equal(upper.wallAdoptionSections.length, 0);
});


test('assigns a spanning wall to its base level once instead of duplicating its GlobalId across levels', () => {
  const spanningWall = {
    globalId: 'stair-core-full-height', expressId: 99, name: 'Full height wall', ifcType: 'IFCWALL', minY: 0, maxY: 5.8,
    vertices: new Float32Array([
      0, 0, 0, 4, 0, 0, 4, 5.8, 0, 0, 5.8, 0,
      0, 0, 0.16, 4, 0, 0.16, 4, 5.8, 0.16, 0, 5.8, 0.16,
    ]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 1, 5, 6, 1, 6, 2, 5, 4, 7, 5, 7, 6, 4, 0, 3, 4, 3, 7]),
  };
  const levels = [{ id: 'ground', elevationY: 0 }, { id: 'upper', elevationY: 3 }];
  const ground = getIfcPlanForLevel({ wallMeshes: [spanningWall], slabMeshes: [] }, levels, 'ground');
  const upper = getIfcPlanForLevel({ wallMeshes: [spanningWall], slabMeshes: [] }, levels, 'upper');
  assert.equal(ground.wallAdoptionSections.length, 1);
  assert.equal(ground.wallAdoptionSections[0].globalId, 'stair-core-full-height');
  assert.equal(upper.wallAdoptionSections.length, 0);
});


test('selects the nearest local IFC wall finish for new authored walls', () => {
  const warm = { diffuse: [0.72, 0.61, 0.48], source: 'ifc-style' };
  const cool = { diffuse: [0.35, 0.42, 0.52], source: 'ifc-style' };
  const plan = { wallSections: [
    { displayStyle: warm, paths: [{ closed: true, points: rectangle(0, 0, 4, 0.16) }] },
    { displayStyle: cool, paths: [{ closed: true, points: rectangle(8, 0, 12, 0.16) }] },
  ] };
  assert.equal(getNearestIfcWallDisplayStyle(plan, { x: 2, z: 0.08 }), warm);
  assert.equal(getNearestIfcWallDisplayStyle(plan, { x: 10, z: 0.08 }), cool);
  const fallback = { diffuse: [0.67, 0.68, 0.67], source: 'neutral-fallback' };
  assert.equal(getNearestIfcWallDisplayStyle({ wallSections: [] }, { x: 1, z: 1 }, fallback), fallback);
});


test('floor-map SVG paths remain valid when source IFC vertices use float32 scientific notation', () => {
  const selected = {
    wallSections: [{
      globalId: 'scientific-notation-wall',
      paths: [{ closed: true, points: [
        { x: -2.14576729717e-8, z: -29.73 },
        { x: 4.2, z: -29.73 },
        { x: 4.2, z: 2.14576729717e-8 },
        { x: -2.14576729717e-8, z: 2.14576729717e-8 },
      ] }],
    }],
    slabSections: [],
    wallFootprints: [],
    slabFootprints: [],
  };
  const model = buildIfcFloorMapModel(selected, 304, 150, 12);
  assert.equal(model.empty, false);
  assert.doesNotMatch(model.walls[0].path, /e[-+]?\d/i);
  assert.doesNotMatch(model.walls[0].closedPath, /e[-+]?\d/i);
  assert.match(model.walls[0].closedPath, /^M /);
  assert.match(model.walls[0].closedPath, / Z$/);
});

test('legacy footprint SVG paths also avoid scientific notation', () => {
  const selected = {
    wallFootprints: [footprint('tiny-coordinate-wall', [
      { x: -2.14576729717e-8, z: -29.73 },
      { x: 4.2, z: -29.73 },
      { x: 4.2, z: 0 },
      { x: -2.14576729717e-8, z: 0 },
    ], 0, 3)],
    slabFootprints: [],
  };
  const model = buildIfcFloorMapModel(selected, 304, 150, 12);
  assert.doesNotMatch(model.walls[0].closedPath, /e[-+]?\d/i);
});
