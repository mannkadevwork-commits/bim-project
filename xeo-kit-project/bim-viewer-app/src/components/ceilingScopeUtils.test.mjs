import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAuthoredRoomDefinitions, mergeRoomScopedCeilings } from './ceilingScopeUtils.mjs';

const polygon = (x1, z1, x2, z2) => [
  { x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 },
];

test('authored wall-loop boundary replaces its containing detected IFC room for ceiling scope', () => {
  const detected = [
    { id: 'ifc-bedroom', navigationRoomId: 'nav-bedroom', levelId: 'L1', label: 'Detected bedroom', boundary: { outer: polygon(0, 0, 8, 6) }, recommendedCeilingY: 2.8 },
    { id: 'ifc-kitchen', navigationRoomId: 'nav-kitchen', levelId: 'L1', label: 'Kitchen', boundary: { outer: polygon(8, 0, 12, 6) } },
  ];
  const authored = [{
    id: '2d-bedroom', sourceRoomId: 'ifc-bedroom', navigationRoomId: 'nav-bedroom', levelId: 'L1',
    name: 'Master Bedroom', source: 'manual', boundary: { outer: polygon(0.2, 0.2, 4.8, 5.7) }, areaM2: 25.3,
    metadata: { authoringMode: 'ifc-wall-loop', roomInteriorPoint: { x: 2, z: 2 } },
    physicalRoomContext: { id: 'ifc-bedroom', navigationRoomId: 'nav-bedroom', boundary: { outer: polygon(0, 0, 8, 6) }, recommendedCeilingY: 2.8 },
  }];

  const merged = mergeAuthoredRoomDefinitions(detected, authored);
  assert.deepEqual(merged.map((room) => room.id), ['ifc-kitchen', '2d-bedroom']);
  assert.deepEqual(merged[1].boundary, authored[0].boundary);
  assert.equal(merged[1].recommendedCeilingY, 2.8);
  assert.equal(merged[1].boundarySource, '2d-authored-wall-selection');
});

test('keeps multiple authored rooms sharing one detected host and removes the host once', () => {
  const detected = [{ id: 'ifc-open-plan', navigationRoomId: 'nav-open-plan', levelId: 'L1', boundary: { outer: polygon(0, 0, 10, 8) } }];
  const authored = ['living', 'dining'].map((name, index) => ({
    id: `2d-${name}`, sourceRoomId: 'ifc-open-plan', navigationRoomId: 'nav-open-plan', levelId: 'L1',
    name, boundary: { outer: polygon(index * 5, 0, (index + 1) * 5, 8) },
    metadata: { authoringMode: 'ifc-wall-loop' },
  }));
  const merged = mergeAuthoredRoomDefinitions(detected, authored);
  assert.deepEqual(merged.map((room) => room.id), ['2d-living', '2d-dining']);
});

test('does not alter ordinary detected rooms or split-only/non-authored sketch regions', () => {
  const detected = [{ id: 'ifc-room', levelId: 'L1', boundary: { outer: polygon(0, 0, 4, 4) } }];
  const notEligible = [{ id: 'split-child', levelId: 'L1', boundary: { outer: polygon(0, 0, 2, 4) }, metadata: { authoringMode: 'split-area' } }];
  assert.deepEqual(mergeAuthoredRoomDefinitions(detected, notEligible), detected);
});

test('ceiling replacement remains scoped to authored room identity and exact boundary', () => {
  const rooms = [{ id: '2d-room', navigationRoomId: 'ifc-room', boundary: { outer: polygon(0, 0, 3, 3) } }];
  const result = mergeRoomScopedCeilings([{ id: 'old', roomId: 'ifc-room', boundary: { outer: polygon(0, 0, 8, 8) } }], rooms, (room) => ({
    id: `ceiling-${room.id}`, roomId: room.id, navigationRoomId: room.navigationRoomId, boundary: room.boundary,
  }));
  assert.equal(result.ceilings.length, 1);
  assert.equal(result.ceilings[0].roomId, '2d-room');
  assert.deepEqual(result.ceilings[0].boundary, rooms[0].boundary);
});

test('applying one authored room does not replace a sibling ceiling that shares its IFC navigation alias', () => {
  const living = { id: '2d-living', navigationRoomId: 'ifc-open-plan', boundary: { outer: polygon(0, 0, 5, 8) } };
  const dining = { id: '2d-dining', navigationRoomId: 'ifc-open-plan', boundary: { outer: polygon(5, 0, 10, 8) } };
  const existing = [
    { id: 'ceiling-2d-living', roomId: '2d-living', navigationRoomId: 'ifc-open-plan' },
    { id: 'ceiling-2d-dining', roomId: '2d-dining', navigationRoomId: 'ifc-open-plan' },
    { id: 'legacy-ifc-ceiling', roomId: 'ifc-open-plan', navigationRoomId: 'ifc-open-plan' },
  ];

  const result = mergeRoomScopedCeilings(existing, [living], (room) => ({
    id: `new-${room.id}`, roomId: room.id, navigationRoomId: room.navigationRoomId, boundary: room.boundary,
  }), [living, dining]);

  assert.deepEqual(result.ceilings.map((item) => item.id).sort(), ['ceiling-2d-dining', 'new-2d-living']);
});

test('floor-scope ceiling creation replaces both authored room identities independently', () => {
  const rooms = [
    { id: '2d-living', navigationRoomId: 'ifc-open-plan', boundary: { outer: polygon(0, 0, 5, 8) } },
    { id: '2d-dining', navigationRoomId: 'ifc-open-plan', boundary: { outer: polygon(5, 0, 10, 8) } },
  ];
  const result = mergeRoomScopedCeilings([
    { id: 'old-living', roomId: '2d-living', navigationRoomId: 'ifc-open-plan' },
    { id: 'old-dining', roomId: '2d-dining', navigationRoomId: 'ifc-open-plan' },
    { id: 'legacy-ifc-ceiling', roomId: 'ifc-open-plan', navigationRoomId: 'ifc-open-plan' },
  ], rooms, (room) => ({
    id: `new-${room.id}`, roomId: room.id, navigationRoomId: room.navigationRoomId, boundary: room.boundary,
  }), rooms);

  assert.deepEqual(result.ceilings.map((item) => item.id).sort(), ['new-2d-dining', 'new-2d-living']);
});
