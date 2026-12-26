import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SMART_OBJECT_SETTINGS,
  formatSmartPlacementFeedback,
  normalizeSmartObjectSettings,
  resolveSmartObjectPlacement,
  resolveAxisLockedDelta,
  snapAngleToStep,
  snapValueToStep,
  createOrientedBox,
  orientedBoxToAabb,
  orientedBoxIntersectionVolume,
  resolveFurnitureAlignment,
  buildManualWallAlignmentSettings,
} from './smartObjectEditing.mjs';

const rectangularRoom = {
  id: 'room-a',
  boundary: {
    // Counter-clockwise rectangle in the editor's X/Z plane.
    outer: [
      { x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 },
    ],
    holes: [],
  },
};

const base = {
  startPosition: [2, 0, 2],
  position: [2.027, 0, 2.026],
  startAabb: [1.5, 0, 1.5, 2.5, 1, 2.5],
  startRotationY: 0,
  localHalfExtents: [0.5, 0.5, 0.5],
  room: rectangularRoom,
  obstacles: [],
};

test('settings are normalized and bounded', () => {
  assert.deepEqual(normalizeSmartObjectSettings({ gridSize: 0, rotationStep: 17, keepInsideRoom: 1 }), {
    ...DEFAULT_SMART_OBJECT_SETTINGS,
    gridSize: 0.005,
    rotationStep: 15,
    keepInsideRoom: false,
  });
});

test('grid snapping adjusts horizontal coordinates while preserving height', () => {
  const result = resolveSmartObjectPlacement(base);
  assert.deepEqual(result.position, [2.05, 0, 2.05]);
  assert.equal(result.snapped, true);
  assert.ok(result.snapTypes.includes('grid'));
});

test('Alt bypasses grid and wall snapping but retains placement validation', () => {
  const result = resolveSmartObjectPlacement({ ...base, disableSnap: true });
  assert.deepEqual(result.position, base.position);
  assert.equal(result.snapped, false);
});

test('wall snapping aligns the footprint edge to the nearest room boundary', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [2.0, 0, 0.62],
    startPosition: [2.0, 0, 0.62],
    startAabb: [1.5, 0, 0.12, 2.5, 1, 1.12],
    localHalfExtents: [0.5, 0.5, 0.5],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false },
  });
  assert.equal(result.blocked, false);
  assert.ok(result.snapTypes.includes('wall'));
  assert.ok(result.guides.some((guide) => guide.type === 'wall'));
  assert.ok(Math.abs(result.aabb[2] - 0.012) < 1e-6);
});

test('wall alignment rotates the long local axis parallel to the wall', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [2, 0, 0.62],
    startPosition: [2, 0, 0.62],
    startAabb: [1.2, 0, 0.2, 2.8, 1, 1.04],
    localHalfExtents: [0.8, 0.5, 0.42],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false },
  });
  assert.ok(Math.abs(result.rotationY) < 0.01 || Math.abs(result.rotationY - 180) < 0.01);
});

test('room containment blocks a footprint that leaves the active room', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [4.8, 0, 2],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, keepInsideRoom: true },
  });
  assert.equal(result.blocked, true);
  assert.match(result.reason, /outside the active room/i);
});

test('collision guard blocks a newly overlapping placed object', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [3, 0, 2],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false },
    obstacles: [{ id: 'sofa-2', name: 'Sofa', aabb: [2.55, 0, 1.5, 3.55, 1, 2.5] }],
  });
  assert.equal(result.blocked, true);
  assert.equal(result.blockingAssetId, 'sofa-2');
  assert.match(result.reason, /Sofa/);
});

test('collision guard allows moving out of an overlap that already existed', () => {
  const obstacle = { id: 'table', name: 'Table', aabb: [2.1, 0, 1.5, 3.1, 1, 2.5] };
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [1.2, 0, 2],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false },
    obstacles: [obstacle],
  });
  assert.equal(result.blocked, false);
});

test('vertical separation is not considered a furniture collision', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [2.5, 0, 2],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false },
    obstacles: [{ id: 'shelf', aabb: [2, 1.3, 1.5, 3, 2.3, 2.5] }],
  });
  assert.equal(result.blocked, false);
});

test('rotation and scalar snap helpers handle negative and wrapped angles', () => {
  assert.equal(snapValueToStep(-0.126, 0.05), -0.15);
  assert.equal(snapAngleToStep(359, 15), 0);
  assert.equal(snapAngleToStep(44, 15), 45);
});

test('placement feedback describes snapped and blocked states', () => {
  const snapped = resolveSmartObjectPlacement(base);
  assert.equal(formatSmartPlacementFeedback(snapped).status, 'snapped');
  assert.equal(formatSmartPlacementFeedback({ blocked: true, reason: 'Collision' }).message, 'Collision');
});

test('optional floor snap keeps the furniture base on the active room floor elevation', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    startPosition: [2, 0.12, 2],
    position: [2, 0.12, 2],
    startAabb: [1.5, 0.12, 1.5, 2.5, 1.12, 2.5],
    localHalfExtents: [0.5, 0.5, 0.5],
    room: { ...rectangularRoom, floorY: 0.25 },
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, floorSnap: true },
  });
  assert.equal(result.blocked, false);
  assert.ok(Math.abs(result.aabb[1] - 0.25) < 1e-6);
  assert.ok(Math.abs(result.position[1] - 0.25) < 1e-6);
  assert.ok(result.snapTypes.includes('floor'));
});

test('proposed rotation is used for room containment validation', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    startPosition: [2, 0.5, 2],
    position: [4.65, 0.5, 2],
    startAabb: [1.2, 0, 1.7, 2.8, 1, 2.3],
    localHalfExtents: [0.8, 0.5, 0.3],
    candidateRotationY: 90,
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, keepInsideRoom: true },
  });
  assert.equal(result.blocked, false, 'the rotated narrow X footprint fits inside the room');
  assert.ok(Math.abs(result.aabb[3] - 4.95) < 1e-6);
});

test('proposed scale is used for collision validation', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    startPosition: [2, 0, 2],
    position: [2, 0, 2],
    startAabb: [1.5, 0, 1.5, 2.5, 1, 2.5],
    localHalfExtents: [0.5, 0.5, 0.5],
    candidateLocalHalfExtents: [0.8, 0.5, 0.5],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false },
    obstacles: [{ id: 'cabinet-2', name: 'Cabinet', aabb: [2.6, 0, 1.5, 3.6, 1, 2.5] }],
  });
  assert.equal(result.blocked, true);
  assert.equal(result.blockingAssetId, 'cabinet-2');
});


test('Shift axis lock chooses the dominant X/Z axis and remains stable during the drag', () => {
  const first = resolveAxisLockedDelta([0.8, 0, 0.3], null, true);
  assert.deepEqual(first, { delta: [0.8, 0, 0], axisLock: 'x' });
  const continued = resolveAxisLockedDelta([0.2, 0, 0.9], first.axisLock, true);
  assert.deepEqual(continued, { delta: [0.2, 0, 0], axisLock: 'x' });
  const unlocked = resolveAxisLockedDelta([0.2, 0, 0.9], continued.axisLock, false);
  assert.deepEqual(unlocked, { delta: [0.2, 0, 0.9], axisLock: null });
});


test('room containment preference does not block placement when no room is active', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    room: null,
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, keepInsideRoom: true },
  });
  assert.equal(result.blocked, false);
});

test('wall snap recomputes clearance after rotating the long axis parallel to the wall', () => {
  const result = resolveSmartObjectPlacement({
    startPosition: [2, 0, 0.9],
    position: [2, 0, 0.9],
    startAabb: [1.8, 0, 0.1, 2.2, 1, 1.7],
    startRotationY: 90,
    localHalfExtents: [0.8, 0.5, 0.2],
    room: rectangularRoom,
    obstacles: [],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: true, wallSnapDistance: 0.18 },
    allowWallRotation: true,
  });
  assert.equal(result.blocked, false);
  assert.ok(Math.abs(result.rotationY) < 0.01 || Math.abs(result.rotationY - 180) < 0.01);
  assert.ok(Math.abs(result.aabb[2] - 0.012) < 1e-6);
});

test('Smart Assist defaults to enabled and can be explicitly disabled', () => {
  assert.equal(normalizeSmartObjectSettings({}).enabled, true);
  assert.equal(normalizeSmartObjectSettings({ enabled: false }).enabled, false);
});


test('disabled Smart Assist preserves the requested transform without snapping or blocking', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [2.123, 0, 0.62],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, enabled: false, gridSnap: true, wallSnap: true, preventOverlap: true, keepInsideRoom: true },
  });
  assert.equal(normalizeSmartObjectSettings({ enabled: false }).enabled, false);
  assert.deepEqual(result.position, [2.123, 0, 0.62]);
  assert.equal(result.snapped, false);
  assert.equal(result.blocked, false);
});


test('oriented collision allows two diagonal sofas whose world AABBs overlap but footprints do not', () => {
  const yaw = 45;
  const first = createOrientedBox({ center: [0, 0.5, 0], halfExtents: [1, 0.5, 0.1], yaw });
  const normal = first.axes[1];
  const second = createOrientedBox({
    center: [normal.x * 0.25, 0.5, normal.z * 0.25],
    halfExtents: [1, 0.5, 0.1],
    yaw,
  });
  const firstAabb = orientedBoxToAabb(first);
  const secondAabb = orientedBoxToAabb(second);
  const aabbOverlap = Math.min(firstAabb[3], secondAabb[3]) - Math.max(firstAabb[0], secondAabb[0]);
  assert.ok(aabbOverlap > 0, 'world AABBs overlap along X');
  assert.equal(orientedBoxIntersectionVolume(first, second, 0), 0);
});

test('oriented collision detects actual overlap between rotated furniture footprints', () => {
  const yaw = 45;
  const first = createOrientedBox({ center: [0, 0.5, 0], halfExtents: [1, 0.5, 0.1], yaw });
  const normal = first.axes[1];
  const second = createOrientedBox({
    center: [normal.x * 0.15, 0.5, normal.z * 0.15],
    halfExtents: [1, 0.5, 0.1],
    yaw,
  });
  assert.ok(orientedBoxIntersectionVolume(first, second, 0) > 0.01);
});

test('furniture snapping provides a shared centerline and configured spacing guide', () => {
  const target = createOrientedBox({ center: [2, 0.5, 2], halfExtents: [1, 0.5, 0.4], yaw: 0 });
  const targetAabb = orientedBoxToAabb(target);
  const candidatePosition = [2, 0, 2.87];
  const result = resolveSmartObjectPlacement({
    position: candidatePosition,
    startPosition: candidatePosition,
    startAabb: [1.5, 0, 2.37, 2.5, 1, 3.37],
    localHalfExtents: [0.5, 0.5, 0.5],
    room: null,
    obstacles: [{ id: 'target-sofa', name: 'Target sofa', aabb: targetAabb, obb: target }],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, objectSnap: true, objectSnapDistance: 0.12, objectSnapGap: 0.04 },
  });
  assert.equal(result.blocked, false);
  assert.equal(result.snapped, true);
  assert.ok(result.snapTypes.includes('object-align'));
  assert.ok(result.guides.some((guide) => guide.type === 'object-align'));
  assert.ok(result.guides.some((guide) => guide.type === 'object-gap'));
  assert.ok(Math.abs(result.position[2] - 2.94) < 1e-6);
});

test('align beside nearest furniture matches orientation and keeps a precise clear gap', () => {
  const target = createOrientedBox({ center: [2, 0.5, 2], halfExtents: [1, 0.5, 0.4], yaw: 30 });
  const targetAabb = orientedBoxToAabb(target);
  const result = resolveFurnitureAlignment({
    position: [3.2, 0, 2],
    startAabb: [2.7, 0, 1.5, 3.7, 1, 2.5],
    rotationY: 0,
    localHalfExtents: [0.5, 0.5, 0.5],
    obstacles: [{ id: 'table', name: 'Dining table', aabb: targetAabb, obb: target }],
    gap: 0.08,
    room: null,
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, preventOverlap: true, gridSnap: false, wallSnap: false },
  });
  assert.ok(result);
  assert.equal(result.targetId, 'table');
  assert.ok(Math.abs(result.rotationY - 30) < 1e-6);
  assert.ok(result.guides.some((guide) => guide.type === 'object-gap'));
  assert.ok(result.guides.some((guide) => guide.type === 'object-align'));
});

 test('rotated room containment checks the oriented footprint rather than its larger AABB', () => {
  const narrowRoom = {
    boundary: { outer: [{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 3 }, { x: 0, z: 3 }], holes: [] },
  };
  const rotated = resolveSmartObjectPlacement({
    position: [1.5, 0, 1.5],
    startPosition: [1.5, 0, 1.5],
    startAabb: [0.5, 0, 1.4, 2.5, 1, 1.6],
    startRotationY: 45,
    candidateRotationY: 45,
    localHalfExtents: [1, 0.5, 0.1],
    room: narrowRoom,
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, keepInsideRoom: true },
  });
  assert.equal(rotated.blocked, false);
});


test('placement resolver uses oriented collision data instead of false-positive world AABB overlap', () => {
  const yaw = 45;
  const first = createOrientedBox({ center: [0, 0.5, 0], halfExtents: [1, 0.5, 0.1], yaw });
  const normal = first.axes[1];
  const second = createOrientedBox({
    center: [normal.x * 0.25, 0.5, normal.z * 0.25],
    halfExtents: [1, 0.5, 0.1],
    yaw,
  });
  const startAabb = orientedBoxToAabb(first);
  const obstacleAabb = orientedBoxToAabb(second);
  const result = resolveSmartObjectPlacement({
    position: [0, 0, 0],
    startPosition: [0, 0, 0],
    startAabb,
    startRotationY: yaw,
    localHalfExtents: [1, 0.5, 0.1],
    room: null,
    obstacles: [{ id: 'angled-neighbour', aabb: obstacleAabb, obb: second }],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, objectSnap: false },
  });
  assert.equal(result.blocked, false);
});

test('rotation validation blocks a proposed yaw that newly intersects another object', () => {
  const result = resolveSmartObjectPlacement({
    position: [2, 0, 2],
    startPosition: [2, 0, 2],
    startAabb: [1.2, 0, 1.8, 2.8, 1, 2.2],
    startRotationY: 0,
    candidateRotationY: 90,
    localHalfExtents: [0.8, 0.5, 0.2],
    room: null,
    obstacles: [{ id: 'side-table', name: 'Side table', aabb: [1.7, 0, 2.4, 2.3, 1, 3.0] }],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, objectSnap: false },
    disableSnap: true,
    allowWallRotation: false,
  });
  assert.equal(result.blocked, true);
  assert.equal(result.blockingAssetId, 'side-table');
});

test('object snapping ignores vertically separated furniture such as wall-mounted shelves', () => {
  const obstacleObb = createOrientedBox({ center: [2, 1.8, 2], halfExtents: [0.6, 0.15, 0.25], yaw: 0 });
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [2.55, 0, 2],
    startPosition: [2.55, 0, 2],
    startAabb: [2.05, 0, 1.5, 3.05, 1, 2.5],
    localHalfExtents: [0.5, 0.5, 0.5],
    obstacles: [{ id: 'wall-shelf', aabb: orientedBoxToAabb(obstacleObb), obb: obstacleObb }],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, objectSnap: true },
  });
  assert.equal(result.snapped, false);
  assert.deepEqual(result.position, [2.55, 0, 2]);
});

test('blocked placement does not publish misleading success alignment guides', () => {
  const result = resolveSmartObjectPlacement({
    ...base,
    position: [4.8, 0, 2],
    settings: { ...DEFAULT_SMART_OBJECT_SETTINGS, gridSnap: false, wallSnap: false, keepInsideRoom: true },
  });
  assert.equal(result.blocked, true);
  assert.deepEqual(result.guides, []);
  assert.equal(formatSmartPlacementFeedback(result).status, 'blocked');
});

test('Align to item refuses to jump to furniture farther than the comfortable alignment radius', () => {
  const farObstacle = { id: 'far-wardrobe', name: 'Wardrobe', aabb: [5.2, 0, 1.5, 6.2, 2, 2.5] };
  const result = resolveFurnitureAlignment({
    position: [1, 0, 2],
    startAabb: [0.5, 0, 1.5, 1.5, 1, 2.5],
    localHalfExtents: [0.5, 0.5, 0.5],
    obstacles: [farObstacle],
    maxDistance: 2.5,
    room: rectangularRoom,
  });
  assert.equal(result, null);
});

test('Align to item ignores objects on a different vertical level', () => {
  const upperShelf = createOrientedBox({ center: [2.2, 2.2, 2], halfExtents: [0.5, 0.15, 0.3], yaw: 0 });
  const result = resolveFurnitureAlignment({
    position: [1.2, 0, 2],
    startAabb: [0.7, 0, 1.7, 1.7, 1, 2.3],
    localHalfExtents: [0.5, 0.5, 0.3],
    obstacles: [{ id: 'upper-shelf', aabb: orientedBoxToAabb(upperShelf), obb: upperShelf }],
    room: rectangularRoom,
  });
  assert.equal(result, null);
});


test('manual wall alignment remains available with Smart Assist switched off', () => {
  const settings = buildManualWallAlignmentSettings({ enabled: false, gridSnap: true, wallSnap: false, preventOverlap: true, collisionClearance: 0.03 });
  assert.equal(settings.enabled, true);
  assert.equal(settings.gridSnap, false);
  assert.equal(settings.wallSnap, true);
  assert.equal(settings.keepInsideRoom, true);
  assert.equal(settings.preventOverlap, true);
  assert.equal(settings.collisionClearance, 0.03);
});
