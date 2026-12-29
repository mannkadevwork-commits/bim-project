import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyWallHost,
  classifyCeilingHost,
  createWallHostPlacement,
  createCeilingHostPlacement,
  forwardYawDegrees,
  normalizeMountAxis,
  offsetWallHostPlacement,
  offsetSurfaceHostPlacement,
  rotateVectorAroundAxis,
  isVerticalWallNormal,
  readAabb,
  resolveAssetMountingIntent,
  resolveLoadedMountStandoff,
  resolveSurfaceMountRotation,
  resolveWallPlacementIntent,
  sanitizeWallHostRecord,
  sanitizeSurfaceHostRecord,
  validateWallMountedFootprint,
} from './wallHostPlacement.mjs';

test('accepts only approximately vertical wall normals', () => {
  assert.equal(isVerticalWallNormal([1, 0, 0]), true);
  assert.equal(isVerticalWallNormal([0.98, 0.12, 0]), true);
  assert.equal(isVerticalWallNormal([0, 1, 0]), false);
  assert.equal(isVerticalWallNormal([0, 0.5, 0.5]), false);
});

test('reads a world AABB into wall dimensions', () => {
  const bounds = readAabb([-0.1, 0, -2, 0.1, 2.8, 2]);
  assert.deepEqual(bounds.size, [0.2, 2.8, 4]);
  assert.equal(bounds.horizontalSpan, 4);
  assert.equal(bounds.horizontalThickness, 0.2);
  assert.equal(bounds.height, 2.8);
});

test('IFC wall class is authoritative even without a geometric AABB', () => {
  const result = classifyWallHost({ entityId: '2f-wall', entityType: 'IfcWallStandardCase' });
  assert.equal(result.accepted, true);
  assert.equal(result.hostType, 'ifc');
  assert.equal(result.confidence, 0.99);
});

test('GLB wall node name is accepted as a semantic host', () => {
  const result = classifyWallHost({
    entityId: 'Wall_Interior_01',
    entityName: 'Interior Wall 01',
    modelMeta: { fileType: 'glb', assetCategory: 'structural' },
  });
  assert.equal(result.accepted, true);
  assert.equal(result.hostType, 'glb');
  assert.equal(result.reason, 'wall-node-name');
});

test('GLB geometry fallback accepts a tall, thin wall-like node', () => {
  const result = classifyWallHost({
    entityId: 'node_17',
    modelMeta: { fileType: 'glb' },
    aabb: [-0.08, 0, -2.5, 0.08, 2.9, 2.5],
  });
  assert.equal(result.accepted, true);
  assert.equal(result.reason, 'glb-wall-geometry-signature');
});

test('GLB geometric fallback rejects likely furniture hosts', () => {
  const result = classifyWallHost({
    entityId: 'Wardrobe_01',
    entityName: 'Wardrobe',
    modelMeta: { fileType: 'glb', assetCategory: 'furniture' },
    aabb: [-0.2, 0, -1, 0.2, 2.4, 1],
  });
  assert.equal(result.accepted, false);
});

test('creates a centre-anchored IFC wall placement frame facing the room', () => {
  const result = createWallHostPlacement({
    position: [2, 1.2, 3],
    normal: [1, 0, 0],
    entityId: 'ifc-wall-guid',
    modelId: 'main-model',
    globalId: 'ifc-wall-guid',
    hostType: 'ifc',
    bounds: readAabb([1.8, 0, -2, 2.2, 3, 4]),
    confidence: 0.99,
    forwardAxis: '+Z',
    standoff: 0.08,
  });
  assert.deepEqual(result.position, [2.08, 1.2, 3]);
  assert.deepEqual(result.rotation, [0, 90, 0]);
  assert.equal(result.wallHost.anchorMode, 'center');
  assert.equal(result.wallHost.hostGlobalId, 'ifc-wall-guid');
  assert.equal(result.wallHost.standoff, 0.08);
});

test('uses GLB local -Z forward convention when requested', () => {
  const result = createWallHostPlacement({
    position: [0, 1, 0], normal: [1, 0, 0], entityId: 'wall-node', hostType: 'glb', forwardAxis: '-Z',
  });
  assert.equal(result.rotation[1], -90);
});

test('sanitizes and preserves serializable host identity and local frame', () => {
  const created = createWallHostPlacement({
    position: [1, 2, 3], normal: [0, 0, -1], entityId: 'wall-1', modelId: 'glb-building', hostType: 'glb',
  });
  const restored = sanitizeWallHostRecord(created.wallHost);
  assert.equal(restored.hostEntityId, 'wall-1');
  assert.equal(restored.hostModelId, 'glb-building');
  assert.equal(restored.anchorMode, 'center');
  assert.deepEqual(restored.normal, [0, 0, -1]);
  assert.equal(sanitizeWallHostRecord({ schemaVersion: 999 }), null);
});

test('infers windows as wall openings, not surface-mounted objects', () => {
  assert.deepEqual(resolveWallPlacementIntent({ name: 'Aluminium Sliding Window' }), {
    placementSurface: 'wall', wallPlacementKind: 'opening', label: 'Window',
  });
});

test('recognises IFC window classes and does not classify window accessories as openings', () => {
  assert.equal(resolveWallPlacementIntent({ type: 'IfcWindow', name: 'Window 01' })?.wallPlacementKind, 'opening');
  assert.equal(resolveWallPlacementIntent({ name: 'Window Blind' }), null);
});

test('infers wall lamps and mirrors as wall surface objects', () => {
  assert.equal(resolveWallPlacementIntent({ name: 'Modern Wall Lamp', category: 'Lighting' })?.wallPlacementKind, 'surface');
  assert.equal(resolveWallPlacementIntent({ name: 'Adjustable Wall Mounted Light' })?.wallPlacementKind, 'surface');
  assert.equal(resolveWallPlacementIntent({ name: 'Full Length Mirror' })?.placementSurface, 'wall');
});

test('does not hijack ceiling fixtures or the legacy door workflow', () => {
  assert.equal(resolveWallPlacementIntent({ name: 'Recessed Downlight', placementSurface: 'surface' }), null);
  assert.equal(resolveWallPlacementIntent({ name: 'Modern Wooden Door', type: 'door' }), null);
  assert.equal(resolveWallPlacementIntent({ name: 'Existing IFC Door', type: 'IfcDoor' }), null);
});


test('classifies painting and canvas assets from category path as centre-pivot wall art', () => {
  const intent = resolveWallPlacementIntent({
    id: 42,
    name: 'Abstract Canvas 01',
    file_type: 'glb',
    categoryPath: ['Decor', 'Wall Art', 'Canvas Prints'],
  });
  assert.equal(intent.placementSurface, 'wall');
  assert.equal(intent.wallPlacementKind, 'surface');
  assert.equal(intent.isWallArt, true);
  assert.equal(intent.assetCategory, 'wall-art');
  assert.equal(intent.pivotMode, 'center');
  assert.equal(intent.wallMountForwardAxis, '+Z');
});

test('legacy wall-art records with the old implicit -Z default now face +Z into the room', () => {
  const intent = resolveWallPlacementIntent({
    name: 'Stormy Sea Oil Painting',
    file_type: 'glb',
    categoryPath: ['Decor', 'Wall Art'],
    attributes: { isWallArt: true, wallMountForwardAxis: '-Z' },
  });
  assert.equal(intent.isWallArt, true);
  assert.equal(intent.wallMountForwardAxis, '+Z');
  assert.equal(intent.wallMountForwardAxisExplicit, false);
});

test('preserves legacy non-default artwork axes that predate the explicit-axis flag', () => {
  const intent = resolveWallPlacementIntent({
    name: 'Gallery Print Sideways Export',
    attributes: { isWallArt: true, wallMountForwardAxis: '+X' },
  });
  assert.equal(intent.wallMountForwardAxis, '+X');
  assert.equal(intent.wallMountForwardAxisExplicit, true);
});

test('respects an explicitly selected -Z front axis for unusual painting exports', () => {
  const intent = resolveWallPlacementIntent({
    name: 'Custom Gallery Print',
    attributes: {
      isWallArt: true,
      wallMountForwardAxis: '-Z',
      wallMountForwardAxisExplicit: true,
    },
  });
  assert.equal(intent.wallMountForwardAxis, '-Z');
  assert.equal(intent.wallMountForwardAxisExplicit, true);
});

test('reads explicit wall-art mounting metadata from catalog attributes', () => {
  const intent = resolveWallPlacementIntent({
    name: 'Gallery Print 04',
    attributes: JSON.stringify({
      placementSurface: 'wall', isWallArt: true, wallMountForwardAxis: '+X', wallMountForwardAxisExplicit: true,
      wallMountWidth: 0.8, wallMountHeight: 0.6, wallMountDepth: 0.04,
    }),
  });
  assert.equal(intent.isWallArt, true);
  assert.equal(intent.wallMountForwardAxis, '+X');
  assert.equal(intent.wallMountWidth, 0.8);
  assert.equal(intent.wallMountHeight, 0.6);
  assert.equal(intent.wallMountDepth, 0.04);
});

test('maps all four GLB local forward axes to the picked wall normal', () => {
  assert.equal(forwardYawDegrees([1, 0, 0], '-Z'), -90);
  assert.equal(forwardYawDegrees([1, 0, 0], '+Z'), 90);
  assert.ok(Math.abs(forwardYawDegrees([1, 0, 0], '+X')) < 1e-8);
  assert.equal(forwardYawDegrees([1, 0, 0], '-X'), 180);
});

test('wall art can be nudged along wall tangent and vertical axis without changing its normal', () => {
  const placement = createWallHostPlacement({
    position: [0, 1.4, 0], normal: [0, 0, 1], entityId: 'wall-01',
    bounds: readAabb([-2, 0, -0.1, 2, 2.8, 0.1]), standoff: 0.02,
  });
  const adjusted = offsetWallHostPlacement(placement.wallHost, { offsetU: 0.2, offsetV: 0.15 });
  assert.ok(Math.abs(adjusted.wallHost.hitPoint[0] - 0.2) < 1e-8);
  assert.ok(Math.abs(adjusted.wallHost.hitPoint[1] - 1.55) < 1e-8);
  assert.ok(Math.abs(adjusted.position[2] - 0.02) < 1e-8);
  assert.deepEqual(adjusted.wallHost.normal, placement.wallHost.normal);
});

test('validates painting width and height against its host wall bounds', () => {
  const placement = createWallHostPlacement({
    position: [0, 1.4, 0], normal: [0, 0, 1], entityId: 'wall-01',
    bounds: readAabb([-2, 0, -0.1, 2, 2.8, 0.1]),
  });
  assert.equal(validateWallMountedFootprint({ wallHost: placement.wallHost, width: 1.2, height: 0.8 }).valid, true);
  assert.equal(validateWallMountedFootprint({ wallHost: placement.wallHost, width: 4.2, height: 0.8 }).valid, false);
  assert.equal(validateWallMountedFootprint({ wallHost: placement.wallHost, width: 1.2, height: 3 }).valid, false);
});

test('resolves wall-mounted TVs as wall-hosted centre-pivot GLBs', () => {
  const intent = resolveAssetMountingIntent({
    name: '55 inch Smart TV',
    file_type: 'glb',
    attributes: { placementSurface: 'wall', wallMountForwardAxis: '+Z', wallMountForwardAxisExplicit: true },
  });
  assert.equal(intent.placementSurface, 'wall');
  assert.equal(intent.mountingSurface, 'wall');
  assert.equal(intent.pivotMode, 'center');
  assert.equal(intent.wallMountForwardAxis, '+Z');
});

test('infers wall-mounted televisions and wall tube lights from clear catalogue labels', () => {
  assert.equal(resolveAssetMountingIntent({ name: 'Wall Mounted Television' })?.mountingSurface, 'wall');
  assert.equal(resolveAssetMountingIntent({ name: 'Wall Tube Light', category: 'Lighting' })?.mountingSurface, 'wall');
  assert.equal(resolveAssetMountingIntent({ name: 'Floor Lamp', category: 'Lighting' }), null);
  assert.equal(resolveAssetMountingIntent({ name: 'Smart Display', attributes: { mountingSurface: 'wall' } })?.mountingSurface, 'wall');
});

test('infers tube lights, LED battens and pendants as ceiling-mounted fixtures', () => {
  for (const name of ['LED Tube Light 4ft', 'LED Batten 1200mm', 'Linear Light', 'Pendant Light', 'Modern Chandelier']) {
    const intent = resolveAssetMountingIntent({ name, file_type: 'glb' });
    assert.equal(intent?.placementSurface, 'surface', name);
    assert.equal(intent?.mountingSurface, 'ceiling', name);
    assert.equal(intent?.pivotMode, 'center', name);
  }
});

test('explicit ceiling metadata resolves generic fixtures without relying on the asset name', () => {
  const intent = resolveAssetMountingIntent({
    name: 'Fixture 07',
    attributes: {
      placementSurface: 'surface', mountingSurface: 'ceiling',
      ceilingMountAxis: '-Y', ceilingLengthAxis: '+Z', ceilingMountDepth: 0.09,
    },
  });
  assert.equal(intent.mountingSurface, 'ceiling');
  assert.equal(intent.ceilingMountAxis, '-Y');
  assert.equal(intent.ceilingLengthAxis, '+Z');
  assert.equal(intent.ceilingMountDepth, 0.09);
});

test('maps a +Y local ceiling mount face and +X tube axis to a level ceiling frame', () => {
  assert.deepEqual(resolveSurfaceMountRotation({
    hostNormal: [0, -1, 0], mountingAxis: '+Y', lengthAxis: '+X', worldLengthDirection: [1, 0, 0],
  }), [0, 0, 0]);
});

test('supports inverted and alternate local mounting axes', () => {
  const inverted = resolveSurfaceMountRotation({
    hostNormal: [0, -1, 0], mountingAxis: '-Y', lengthAxis: '+X', worldLengthDirection: [1, 0, 0],
  });
  assert.ok(Math.abs(Math.abs(inverted[0]) - 180) < 1e-6);
  const forward = resolveSurfaceMountRotation({
    hostNormal: [0, -1, 0], mountingAxis: '+Z', lengthAxis: '+X', worldLengthDirection: [1, 0, 0],
  });
  assert.ok(Math.abs(Math.abs(forward[0]) - 90) < 1e-6);
});

test('creates a centred ceiling attachment below the ceiling with depth-aware clearance', () => {
  const placement = createCeilingHostPlacement({
    position: [2, 3, 4], normal: [0, -1, 0], entityId: 'ceiling-slab-1',
    modelId: 'ifc-building', globalId: 'ceiling-guid', hostType: 'ifc',
    bounds: readAabb([0, 2.9, 0, 4, 3.1, 5]),
    mountingAxis: '+Y', lengthAxis: '+X', mountDepth: 0.1, offset: 0.02,
  });
  assert.deepEqual(placement.position, [2, 2.93, 4]);
  assert.equal(placement.surfaceHost.hostSurface, 'ceiling');
  assert.equal(placement.surfaceHost.anchorMode, 'center');
  assert.equal(placement.surfaceHost.hostGlobalId, 'ceiling-guid');
  assert.ok(Math.abs(placement.surfaceHost.standoff - 0.07) < 1e-8);
});

test('rejects ceiling placement against floors and vertical walls', () => {
  assert.equal(createCeilingHostPlacement({ position: [0, 0, 0], normal: [0, 1, 0], entityId: 'floor' }), null);
  assert.equal(createCeilingHostPlacement({ position: [0, 0, 0], normal: [1, 0, 0], entityId: 'wall' }), null);
});

test('accepts IFC slab and roof host classes only for underside picks', () => {
  assert.equal(classifyCeilingHost({ entityType: 'IfcSlab', aabb: [0, 2.9, 0, 4, 3.1, 5] }).accepted, true);
  assert.equal(classifyCeilingHost({ entityType: 'IfcRoof', aabb: [0, 2.9, 0, 4, 3.1, 5] }).accepted, true);
  assert.equal(classifyCeilingHost({ entityType: 'IfcFurniture', aabb: [0, 2.9, 0, 4, 3.1, 5] }).accepted, false);
});

test('sanitizes ceiling host attachment records for persistence and restore', () => {
  const placement = createCeilingHostPlacement({
    position: [1, 2, 3], normal: [0, -1, 0], entityId: 'slab-2', modelId: 'main-model',
  });
  const restored = sanitizeSurfaceHostRecord(placement.surfaceHost);
  assert.equal(restored.hostEntityId, 'slab-2');
  assert.equal(restored.hostSurface, 'ceiling');
  assert.deepEqual(restored.normal, [0, -1, 0]);
  assert.deepEqual(restored.worldLengthDirection, [1, 0, 0]);
  assert.equal(sanitizeSurfaceHostRecord({ ...placement.surfaceHost, schemaVersion: 7 }), null);
});

test('normalizes mount-axis values and safely falls back for invalid metadata', () => {
  assert.equal(normalizeMountAxis('-z'), '-Z');
  assert.equal(normalizeMountAxis('diagonal', '+Y'), '+Y');
});


test('resolves real loaded GLB depth along the wall-facing axis', () => {
  const result = resolveLoadedMountStandoff({
    dimensions: [1.2, 0.8, 0.12], scale: [1, 1, 1], axis: '+Z', gap: 0.01,
  });
  assert.equal(result.axisIndex, 2);
  assert.ok(Math.abs(result.measuredDepth - 0.12) < 1e-8);
  assert.ok(Math.abs(result.standoff - 0.07) < 1e-8);
  assert.equal(result.usedMeasuredDimensions, true);
});

test('resolves actual ceiling fixture depth with project scale and inverted mounting axis', () => {
  const result = resolveLoadedMountStandoff({
    dimensions: [0.08, 0.16, 1.2], scale: [1, 1.5, 2], axis: '-Y', gap: 0.02,
  });
  assert.equal(result.axisIndex, 1);
  assert.ok(Math.abs(result.measuredDepth - 0.24) < 1e-8);
  assert.ok(Math.abs(result.standoff - 0.14) < 1e-8);
});

test('keeps a safe fallback when the GLB has no measurable mounting-axis depth', () => {
  const result = resolveLoadedMountStandoff({
    dimensions: [0, 0, 0], scale: [1, 1, 1], axis: '+Z', gap: 0.02, fallbackStandoff: 0.075,
  });
  assert.equal(result.usedMeasuredDimensions, false);
  assert.equal(result.standoff, 0.075);
});


test('moves ceiling-mounted fixtures within the saved host plane without changing height', () => {
  const placement = createCeilingHostPlacement({
    position: [0, 3, 0], normal: [0, -1, 0], entityId: 'ceiling-1', offset: 0.02,
  });
  const moved = offsetSurfaceHostPlacement(placement.surfaceHost, { offsetU: 0.4, offsetV: -0.2 });
  assert.ok(Math.abs(moved.surfaceHost.hitPoint[0] - 0.4) < 1e-8);
  assert.ok(Math.abs(moved.surfaceHost.hitPoint[2] + 0.2) < 1e-8);
  assert.ok(Math.abs(moved.position[1] - placement.position[1]) < 1e-8);
});

test('rotates a mounted fixture length direction around the host normal', () => {
  const rotated = rotateVectorAroundAxis([1, 0, 0], [0, -1, 0], 90);
  assert.ok(Math.abs(rotated[0]) < 1e-8);
  assert.ok(Math.abs(rotated[2] - 1) < 1e-8);
});


test('keeps a stable fixture length direction across repeated ceiling rotations', () => {
  const first = rotateVectorAroundAxis([1, 0, 0], [0, -1, 0], 90);
  const second = rotateVectorAroundAxis(first, [0, -1, 0], 90);
  assert.ok(Math.abs(second[0] + 1) < 1e-8);
  assert.ok(Math.abs(second[2]) < 1e-8);
});
