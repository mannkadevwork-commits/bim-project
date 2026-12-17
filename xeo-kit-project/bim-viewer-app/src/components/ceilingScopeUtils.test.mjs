import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAuthoredRoomDefinitions, mergeRoomScopedCeilings } from './ceilingScopeUtils.mjs';

const polygon = (x1, z1, x2, z2) => [
  { x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 },
];

const verifiedWallRoom = (room) => ({
  geometrySource: 'wall-face-reconstruction',
  confidence: 0.95,
  boundaryConfidence: 0.95,
  boundaryWallGlobalIds: ['wall-a', 'wall-b', 'wall-c', 'wall-d'],
  validation: { closedBoundary: true, selfIntersection: false, overlapsOtherRooms: false },
  ...room,
});

test('authored wall-loop boundary replaces its containing detected IFC room for ceiling scope', () => {
  const detected = [
    { id: 'ifc-bedroom', navigationRoomId: 'nav-bedroom', levelId: 'L1', label: 'Detected bedroom', boundary: { outer: polygon(0, 0, 8, 6) }, recommendedCeilingY: 2.8 },
    verifiedWallRoom({ id: 'ifc-kitchen', navigationRoomId: 'nav-kitchen', levelId: 'L1', label: 'Kitchen', boundary: { outer: polygon(8, 0, 12, 6) } }),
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

test('an edited imported IFC room boundary replaces the detector polygon for ceiling scope', () => {
  const detected = [
    { id: 'ifc-bedroom', navigationRoomId: 'nav-bedroom', levelId: 'L1', label: 'Detected bedroom', boundary: { outer: polygon(0, 0, 8, 6) }, recommendedCeilingY: 2.8 },
    verifiedWallRoom({ id: 'ifc-kitchen', navigationRoomId: 'nav-kitchen', levelId: 'L1', label: 'Kitchen', boundary: { outer: polygon(8, 0, 12, 6) } }),
  ];
  const correctedBoundary = { outer: polygon(0.2, 0.2, 4.8, 5.7), holes: [] };
  const edited = [{
    id: 'sketch-bedroom',
    sourceRoomId: 'ifc-bedroom',
    navigationRoomId: 'nav-bedroom',
    levelId: 'L1',
    source: 'ifc-detected',
    navigationSource: 'ifc-boundary-override',
    isBoundaryOverride: true,
    name: 'Master Bedroom',
    boundary: correctedBoundary,
    physicalRoomContext: { id: 'ifc-bedroom', navigationRoomId: 'nav-bedroom', boundary: { outer: polygon(0, 0, 8, 6) }, recommendedCeilingY: 2.8 },
  }];

  const merged = mergeAuthoredRoomDefinitions(detected, edited);
  assert.deepEqual(merged.map((room) => room.id), ['ifc-kitchen', 'sketch-bedroom']);
  assert.deepEqual(merged[1].boundary, correctedBoundary);
  assert.equal(merged[1].source, '2d-authored');
  assert.equal(merged[1].boundarySource, '2d-authored-boundary-edit');
  assert.equal(merged[1].recommendedCeilingY, 2.8);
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
  const detected = [verifiedWallRoom({ id: 'ifc-room', levelId: 'L1', boundary: { outer: polygon(0, 0, 4, 4) } })];
  const notEligible = [{ id: 'split-child', levelId: 'L1', boundary: { outer: polygon(0, 0, 2, 4) }, metadata: { authoringMode: 'split-area' } }];
  assert.deepEqual(mergeAuthoredRoomDefinitions(detected, notEligible), detected);
});

test('a closed wall-planar face with four real boundary walls is ceiling-ready', () => {
  const verifiedFace = {
    id: 'wall-room', levelId: 'L1', label: 'Wall-bounded room',
    geometrySource: 'wall-face-reconstruction', confidence: 0.792, boundaryConfidence: 0.792,
    boundaryWallGlobalIds: ['north', 'east', 'south', 'west'],
    validation: { closedBoundary: true, selfIntersection: false, overlapsOtherRooms: false },
    boundary: { outer: polygon(0, 0, 5, 4), holes: [] },
  };
  const accepted = mergeAuthoredRoomDefinitions([verifiedFace], []);
  assert.deepEqual(accepted.map((room) => room.id), ['wall-room']);
});

test('exact IFC IfcSpace profiles are ceiling-ready while low-confidence wall fragments are not', () => {
  const exactProfile = {
    id: 'ifc-bedroom-profile', levelId: 'L1', label: 'Bedroom',
    geometrySource: 'ifc-space-boundary', confidence: 0.98, boundaryConfidence: 0.98,
    semanticSpace: { hasGeometryRepresentation: true },
    validation: { closedBoundary: true, selfIntersection: false, overlapsOtherRooms: false },
    boundary: { outer: polygon(0, 0, 5, 4), holes: [] },
  };
  const weakTriangle = {
    id: 'weak-wall-triangle', levelId: 'L1', label: 'Unverified fragment',
    geometrySource: 'wall-face-reconstruction', confidence: 0.78, boundaryConfidence: 0.78,
    boundaryWallGlobalIds: ['one-wall'],
    validation: { closedBoundary: true, selfIntersection: false, overlapsOtherRooms: false },
    boundary: { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }], holes: [] },
  };
  const merged = mergeAuthoredRoomDefinitions([exactProfile, weakTriangle], []);
  assert.deepEqual(merged.map((room) => room.id), ['ifc-bedroom-profile']);
});

test('explicit STEP room profiles remain ceiling-ready when cached as semantic zones and ceiling elevation confidence is low', () => {
  const explicitProfile = {
    id: 'step-bedroom', levelId: 'L1', label: 'Bedroom',
    geometrySource: 'ifc-space-step-profile',
    boundarySource: 'ifc-space-step-profile',
    source: 'ifc-space-step-profile-v1',
    regionKind: 'semantic-zone',
    confidence: 0.25, // ceiling-height confidence is low because no overhead surface was found
    boundaryConfidence: 0.98,
    semanticSpace: { hasGeometryRepresentation: true },
    validation: { closedBoundary: true, selfIntersection: false, overlapsOtherRooms: false },
    boundary: { outer: polygon(0, 0, 5, 4), holes: [] },
  };
  const merged = mergeAuthoredRoomDefinitions([explicitProfile], []);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].regionKind, 'physical-room');
  assert.deepEqual(merged[0].boundary, explicitProfile.boundary);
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


test('ceiling scope drops old triangular IFC room fragments under a new 2D-authored room', () => {
  const detected = [
    {
      id: 'old-room-triangle-a', levelId: 'L1', label: 'Room 3 A',
      boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }] },
    },
    {
      id: 'old-room-triangle-b', levelId: 'L1', label: 'Room 3 B',
      boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }] },
    },
    verifiedWallRoom({
      id: 'adjacent-kitchen', levelId: 'L1', label: 'Kitchen',
      boundary: { outer: polygon(4, 0, 8, 3) },
    }),
  ];
  const authored = [{
    id: 'authored-master-bedroom',
    levelId: 'L1',
    source: 'manual',
    name: 'Master Bedroom Test',
    type: 'bedroom',
    boundary: { outer: polygon(0, 0, 4, 3), holes: [] },
    metadata: { authoringMode: 'ifc-wall-loop' },
  }];

  const merged = mergeAuthoredRoomDefinitions(detected, authored);
  assert.deepEqual(merged.map((room) => room.id).sort(), ['adjacent-kitchen', 'authored-master-bedroom']);
  assert.deepEqual(merged.find((room) => room.id === 'authored-master-bedroom').boundary, authored[0].boundary);
});

test('ceiling scope uses the canonical edited room polygon and ignores semantic-zone triangles', () => {
  const detected = [
    { id: 'ifc-room', levelId: 'L1', label: 'Old detected room', boundary: { outer: polygon(0, 0, 4, 3) } },
    { id: 'semantic-triangle', levelId: 'L1', label: 'Room fragment', regionKind: 'semantic-zone', boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }] } },
    verifiedWallRoom({ id: 'adjacent', levelId: 'L1', label: 'Adjacent', boundary: { outer: polygon(4, 0, 7, 3) } }),
  ];
  const corrected = {
    id: 'stable-sketch-room', sourceRoomId: 'ifc-room', levelId: 'L1', source: 'ifc-detected',
    isBoundaryOverride: true, name: 'Master Bedroom', boundary: { outer: polygon(0.1, 0.1, 3.9, 2.9), holes: [] },
    metadata: { authoringMode: 'ifc-wall-loop', physicalRoomSourceId: 'ifc-room' },
  };
  const merged = mergeAuthoredRoomDefinitions(detected, [corrected]);
  assert.deepEqual(merged.map((room) => room.id), ['adjacent', 'stable-sketch-room']);
  assert.deepEqual(merged[1].boundary, corrected.boundary);
  assert.equal(merged.some((room) => room.regionKind === 'semantic-zone'), false);
});


test('ceiling scope keeps an inferred physical host when a smaller authored room is only a child region', () => {
  const hostBoundary = { outer: [
    { x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 },
  ], holes: [] };
  const childBoundary = { outer: [
    { x: 1, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 3 }, { x: 1, z: 3 },
  ], holes: [] };
  const merged = mergeAuthoredRoomDefinitions([
    verifiedWallRoom({ id: 'open-plan-host', levelId: 'L1', label: 'Living / Dining', boundary: hostBoundary, areaM2: 80 }),
  ], [{
    id: 'study-nook', source: 'manual', levelId: 'L1', name: 'Study Nook',
    boundary: childBoundary, areaM2: 4, navigationRoomId: 'open-plan-host',
    navigationSource: '2d-authored',
    metadata: { authoringMode: 'ifc-area-region', physicalRoomSourceId: 'open-plan-host', physicalRoomId: 'open-plan-host' },
    physicalRoomContext: { id: 'open-plan-host', navigationRoomId: 'open-plan-host' },
  }]);

  assert.deepEqual(merged.map((room) => room.id).sort(), ['open-plan-host', 'study-nook']);
  assert.deepEqual(merged.find((room) => room.id === 'study-nook').boundary, childBoundary);
});
