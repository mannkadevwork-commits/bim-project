import test from 'node:test';
import assert from 'node:assert/strict';
import { filterRenderableCeilingDesigns, validateCeilingAgainstRoomRegistry } from './ceilingRegistryValidation.mjs';

const rect = (x1, z1, x2, z2) => [
  { x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 },
];

const registry = {
  sourceFingerprint: 'ifc-sha-123',
  rooms: [
    {
      id: '2d-living', navigationRoomId: 'ifc-open-plan', navigationSource: '2d-authored',
      metadata: { authoringMode: 'ifc-wall-loop' },
      boundary: { outer: rect(0, 0, 5, 8), holes: [] },
      geometry: { boundary: { outer: rect(0, 0, 5, 8), holes: [] } },
    },
    {
      id: '2d-dining', navigationRoomId: 'ifc-open-plan', navigationSource: '2d-authored',
      metadata: { authoringMode: 'ifc-wall-loop' },
      boundary: { outer: rect(5, 0, 10, 8), holes: [] },
      geometry: { boundary: { outer: rect(5, 0, 10, 8), holes: [] } },
    },
  ],
};

const design = (roomId, navigationRoomId = 'ifc-open-plan', boundary = rect(0, 0, 5, 8)) => ({
  id: `ceiling-${roomId}`,
  roomId,
  navigationRoomId,
  sourceModelFingerprint: 'ifc-sha-123',
  boundary: { outer: boundary, holes: [] },
});

test('validates a ceiling against its exact authored 2D room identity and boundary', () => {
  const result = validateCeilingAgainstRoomRegistry(design('2d-living'), registry);
  assert.deepEqual(result, { valid: true, reason: 'current-room-boundary', roomId: '2d-living' });
});

test('does not validate an obsolete ceiling keyed only to the superseded IFC host alias', () => {
  const result = validateCeilingAgainstRoomRegistry(design('ifc-open-plan'), registry);
  assert.deepEqual(result, { valid: false, reason: 'room-not-in-current-registry' });
});

test('does not mistake one authored room for its sibling through a shared navigation alias', () => {
  const designs = [
    design('2d-living'),
    design('2d-dining', 'ifc-open-plan', rect(5, 0, 10, 8)),
    design('ifc-open-plan'),
  ];
  assert.deepEqual(filterRenderableCeilingDesigns(designs, registry).map((item) => item.roomId), ['2d-living', '2d-dining']);
});

test('rejects ceilings whose source IFC fingerprint no longer matches the current registry', () => {
  const stale = { ...design('2d-living'), sourceModelFingerprint: 'old-ifc-sha' };
  assert.equal(validateCeilingAgainstRoomRegistry(stale, registry).reason, 'stale-room-boundary-fingerprint');
});

test('invalidates a ceiling when its 2D-authored room polygon is edited after creation', () => {
  const changedRoomRegistry = {
    ...registry,
    rooms: registry.rooms.map((room) => room.id === '2d-living'
      ? { ...room, boundary: { outer: rect(0, 0, 4.6, 8), holes: [] }, geometry: { boundary: { outer: rect(0, 0, 4.6, 8), holes: [] } } }
      : room),
  };
  const stale = design('2d-living', 'ifc-open-plan', rect(0, 0, 5, 8));
  assert.equal(validateCeilingAgainstRoomRegistry(stale, changedRoomRegistry).reason, 'room-boundary-edited');
});
