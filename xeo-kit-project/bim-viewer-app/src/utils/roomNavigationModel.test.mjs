import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoomNavigationModel, getRoomBoundaryArea, getRoomPolygonArea } from './roomNavigationModel.mjs';

const square = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }];

test('uses the saved 2D room boundary/name while retaining IFC element metadata', () => {
  const result = buildRoomNavigationModel({
    detectedRooms: [{ id: 'det-1', levelId: 'L1', label: 'Old label', boundary: { outer: square }, areaM2: 12, floorY: 0.2, elements: [{ globalId: 'wall-gid' }], boundaryWallGlobalIds: ['wall-gid'] }],
    sketchDocument: { levels: [{ id: 'L1', label: 'Level 1', elevationY: 0.2 }], walls: [], rooms: [{ id: 'sketch-1', sourceRoomId: 'det-1', levelId: 'L1', source: 'ifc-detected', name: 'Kitchen', boundary: { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 3 }, { x: 0, z: 3 }] } }] },
  });
  assert.equal(result.rooms.length, 1);
  assert.equal(result.rooms[0].id, 'sketch-1');
  assert.equal(result.rooms[0].label, 'Kitchen');
  assert.equal(result.rooms[0].areaM2, 12);
  assert.equal(result.rooms[0].elements[0].globalId, 'wall-gid');
  assert.deepEqual(result.rooms[0].boundaryWallGlobalIds, ['wall-gid']);
});

test('adds manual and wall-derived 2D rooms to IFC room navigation', () => {
  const result = buildRoomNavigationModel({
    detectedRooms: [{ id: 'det-1', levelId: 'L1', label: 'Bedroom', boundary: { outer: square } }],
    sketchDocument: {
      levels: [{ id: 'L1', label: 'Level 1', elevationY: 0 }],
      walls: [{ id: 'w1', source: 'ifc', sourceGlobalId: 'gid-1' }],
      rooms: [
        { id: 'sketch-1', sourceRoomId: 'det-1', levelId: 'L1', source: 'ifc-detected', name: 'Bedroom Edited', boundary: { outer: square } },
        { id: 'manual-1', levelId: 'L1', source: 'manual', name: 'Study', boundary: { outer: square }, metadata: { generatedFromWalls: true, wallIds: ['w1'] } },
      ],
    },
  });
  assert.equal(result.rooms.length, 2);
  const study = result.rooms.find((room) => room.id === 'manual-1');
  assert.equal(study.label, 'Study');
  assert.deepEqual(study.boundaryWallIds, ['w1']);
  assert.deepEqual(study.boundaryWallGlobalIds, ['gid-1']);
});

test('keeps unrepresented detected rooms as a fallback before the sketch editor has been opened', () => {
  const result = buildRoomNavigationModel({
    detectedRooms: [
      { id: 'a', levelId: 'L1', label: 'Room A', boundary: { outer: square } },
      { id: 'b', levelId: 'L1', label: 'Room B', boundary: { outer: square } },
    ],
    sketchDocument: { rooms: [{ id: 's-a', sourceRoomId: 'a', levelId: 'L1', name: 'New A', source: 'ifc-detected', boundary: { outer: square } }] },
  });
  assert.equal(result.rooms.length, 2);
  assert.equal(result.rooms.find((room) => room.sourceRoomId === 'a').label, 'New A');
  assert.equal(result.rooms.find((room) => room.id === 'b').label, 'Room B');
});

test('derives a stable area from a manually authored 2D region when analysis has no area', () => {
  assert.equal(getRoomPolygonArea(square), 12);
  const result = buildRoomNavigationModel({ sketchDocument: { rooms: [{ id: 'manual', levelId: 'L1', source: 'manual', name: 'Office', boundary: { outer: square } }] } });
  assert.equal(result.rooms[0].areaM2, 12);
});


test('redrawn room override updates its floor-map room area instead of retaining stale IFC detector area', () => {
  const expanded = [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 }];
  const result = buildRoomNavigationModel({
    detectedRooms: [{ id: 'det-1', levelId: 'L1', label: 'Kitchen', boundary: { outer: square }, areaM2: 12 }],
    sketchDocument: { rooms: [{ id: 'sketch-1', sourceRoomId: 'det-1', levelId: 'L1', source: 'ifc-detected', isBoundaryOverride: true, name: 'Kitchen', boundary: { outer: expanded, holes: [] } }] },
  });
  assert.equal(result.rooms[0].areaM2, 20);
  assert.equal(result.rooms[0].navigationSource, 'ifc-boundary-override');
  assert.deepEqual(result.rooms[0].boundary.outer, expanded);
});

test('an explicit 2D boundary edit replaces the imported room even when the user shrinks its outline', () => {
  const smaller = [{ x: 1, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 3 }, { x: 1, z: 3 }];
  const result = buildRoomNavigationModel({
    detectedRooms: [{ id: 'det-bedroom', levelId: 'L1', label: 'Old bedroom', boundary: { outer: square }, areaM2: 12 }],
    sketchDocument: { rooms: [{
      id: 'sketch-bedroom', sourceRoomId: 'det-bedroom', levelId: 'L1', source: 'ifc-detected',
      isBoundaryOverride: true, name: 'Redefined bedroom', boundary: { outer: smaller, holes: [] },
    }] },
  });
  assert.deepEqual(result.rooms.map((room) => room.id), ['sketch-bedroom']);
  assert.equal(result.rooms[0].areaM2, 4);
  assert.deepEqual(result.rooms[0].boundary.outer, smaller);
});

test('room area subtracts enclosed holes from the authored boundary', () => {
  const boundary = {
    outer: square,
    holes: [[{ x: 1, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 2 }, { x: 1, z: 2 }]],
  };
  assert.equal(getRoomBoundaryArea(boundary), 10);
});

test('keeps the original IFC room selectable alongside two logical regions created by Split Area', () => {
  const physical = {
    id: 'ifc-living-room',
    navigationRoomId: 'ifc-nav-living',
    levelId: 'L1',
    label: 'Original Living Room',
    boundary: { outer: square, holes: [] },
    boundaryWallGlobalIds: ['west-wall', 'east-wall', 'north-wall', 'south-wall'],
    areaM2: 12,
    floorY: 0,
    recommendedCeilingY: 2.8,
    elements: [{ globalId: 'sofa-1' }],
  };
  const leftRegion = [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 3 }, { x: 0, z: 3 }];
  const rightRegion = [{ x: 2, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 2, z: 3 }];
  const result = buildRoomNavigationModel({
    detectedRooms: [physical],
    sketchDocument: {
      rooms: [
        {
          id: 'living-left', sourceRoomId: 'ifc-living-room', levelId: 'L1',
          source: 'ifc-detected', name: 'Living Area', boundary: { outer: leftRegion, holes: [] },
          metadata: { authoringMode: 'split-area', parentRoomId: 'living-left', physicalRoomBoundary: physical.boundary, physicalRoomId: physical.id, physicalRoomBoundaryWallGlobalIds: physical.boundaryWallGlobalIds },
        },
        {
          id: 'living-right', levelId: 'L1', source: 'manual', name: 'Dining Area', boundary: { outer: rightRegion, holes: [] },
          metadata: { authoringMode: 'split-area', parentRoomId: 'living-left', physicalRoomBoundary: physical.boundary, physicalRoomId: physical.id, physicalRoomBoundaryWallGlobalIds: physical.boundaryWallGlobalIds },
        },
      ],
    },
  });

  assert.equal(result.rooms.length, 3);
  const imported = result.rooms.find((room) => room.id === 'ifc-living-room');
  const first = result.rooms.find((room) => room.id === 'living-left');
  const second = result.rooms.find((room) => room.id === 'living-right');
  assert.ok(imported, 'the original IFC room remains a selectable target');
  assert.equal(first.navigationSource, '2d-authored');
  assert.equal(second.navigationSource, '2d-authored');
  assert.equal(first.boundary.outer.length, 4, 'the selected 2D region keeps its logical boundary');
  assert.deepEqual(first.physicalRoomContext.boundary, physical.boundary, 'the camera uses the full physical IFC room');
  assert.deepEqual(second.physicalRoomContext.boundary, physical.boundary, 'the sibling region shares the same physical enclosure');
});

test('maps an IFC navigationRoomId alias to the edited stable sketch room without losing other imported rooms', () => {
  const result = buildRoomNavigationModel({
    detectedRooms: [
      { id: 'stable-kitchen', navigationRoomId: 'legacy-kitchen', levelId: 'L1', label: 'Kitchen', boundary: { outer: square } },
      { id: 'stable-bedroom', navigationRoomId: 'legacy-bedroom', levelId: 'L1', label: 'Bedroom', boundary: { outer: square } },
    ],
    sketchDocument: {
      rooms: [{ id: 'edited-kitchen', sourceRoomId: 'legacy-kitchen', levelId: 'L1', source: 'ifc-detected', name: 'Edited Kitchen', boundary: { outer: square } }],
    },
  });
  assert.equal(result.rooms.length, 2);
  assert.ok(result.rooms.some((room) => room.id === 'edited-kitchen' && room.label === 'Edited Kitchen'));
  assert.ok(result.rooms.some((room) => room.id === 'stable-bedroom'));
});

test('recognizes older saved split-room documents without an authoringMode marker', () => {
  const original = { id: 'ifc-living', navigationRoomId: 'legacy-living', levelId: 'L1', label: 'Living Room', boundary: { outer: square } };
  const result = buildRoomNavigationModel({
    detectedRooms: [original],
    sketchDocument: { rooms: [
      {
        id: 'sketch-living', sourceRoomId: 'ifc-living', levelId: 'L1', source: 'ifc-detected',
        isBoundaryOverride: true, name: 'Living Room A', boundary: { outer: square },
        metadata: { parentRoomId: 'sketch-living' },
      },
      {
        id: 'sketch-dining', levelId: 'L1', source: 'manual', name: 'Living Room B', boundary: { outer: square },
        metadata: { parentRoomId: 'sketch-living' },
      },
    ] },
  });
  assert.equal(result.rooms.length, 3);
  assert.ok(result.rooms.some((room) => room.id === 'ifc-living' && room.navigationSource === 'ifc-detected'));
  assert.ok(result.rooms.some((room) => room.id === 'sketch-living' && room.navigationSource === '2d-authored'));
});


test('prefers the current 2D sketch room name over stale roomProperties aliases', () => {
  const result = buildRoomNavigationModel({
    detectedRooms: [{ id: 'ifc-room-1', levelId: 'L1', label: 'Master Bedroom', boundary: { outer: square }, areaM2: 12 }],
    sketchDocument: { rooms: [{
      id: 'sketch-room-1', sourceRoomId: 'ifc-room-1', levelId: 'L1', source: 'ifc-detected',
      name: 'Kids Bedroom', type: 'bedroom', boundary: { outer: square },
    }] },
    roomProperties: {
      'sketch-room-1': { name: 'Master Bedroom' },
      'ifc-room-1': { name: 'Master Bedroom' },
    },
  });
  assert.equal(result.rooms[0].label, 'Kids Bedroom');
  assert.equal(result.rooms[0].name, 'Kids Bedroom');
});

test('wall-loop room definitions override the matching detected room when their boundary wall IDs agree', async () => {
  const { createEmptySketchDocument, createManualSketchRoom } = await import('./sketchDocument.mjs');
  const sourceWalls = ['north', 'east', 'south', 'west'];
  const selectedBoundary = { outer: [{ x: 0.1, z: 0.1 }, { x: 3.9, z: 0.1 }, { x: 3.9, z: 2.9 }, { x: 0.1, z: 2.9 }], holes: [] };
  const created = createManualSketchRoom(createEmptySketchDocument(), selectedBoundary.outer, 'L1', {
    name: 'Corrected Kitchen',
    type: 'kitchen',
    sourceRoomId: 'detected-kitchen',
    boundaryWallGlobalIds: sourceWalls,
    metadata: {
      authoringMode: 'ifc-wall-loop',
      physicalRoomBoundary: selectedBoundary,
      physicalRoomBoundaryWallGlobalIds: sourceWalls,
    },
  });
  const model = buildRoomNavigationModel({
    detectedRooms: [{
      id: 'detected-kitchen',
      levelId: 'L1',
      label: 'Incorrect old boundary',
      boundary: { outer: [{ x: -2, z: -2 }, { x: 7, z: -2 }, { x: 7, z: 7 }, { x: -2, z: 7 }] },
      boundaryWallGlobalIds: sourceWalls,
    }],
    sketchDocument: created.document,
  });
  assert.equal(model.rooms.length, 1);
  assert.equal(model.rooms[0].id, created.room.id);
  assert.equal(model.rooms[0].name, 'Corrected Kitchen');
  assert.deepEqual(model.rooms[0].boundary, selectedBoundary);
  assert.deepEqual(new Set(model.rooms[0].boundaryWallGlobalIds), new Set(sourceWalls));
});

test('wall-selected authored room uses its interior anchor to replace the stale detected floor-map region', () => {
  const detectedBoundary = { outer: square, holes: [] };
  const authoredBoundary = { outer: [
    { x: 0.2, z: 0.2 }, { x: 3.8, z: 0.2 }, { x: 3.8, z: 2.8 }, { x: 0.2, z: 2.8 },
  ], holes: [] };
  const result = buildRoomNavigationModel({
    detectedRooms: [{
      id: 'ifc-bedroom', navigationRoomId: 'nav-bedroom', levelId: 'L1', label: 'Old detected region',
      boundary: detectedBoundary, areaM2: 12, floorY: 0, recommendedCeilingY: 2.85,
      boundaryWallGlobalIds: ['north', 'south', 'east', 'west'],
    }],
    sketchDocument: { rooms: [{
      id: 'authored-bedroom', levelId: 'L1', source: 'manual', name: 'Master Bedroom',
      boundary: authoredBoundary, boundaryWallGlobalIds: ['north-piece', 'south-piece', 'east-piece', 'west-piece'],
      isBoundaryOverride: true,
      metadata: {
        authoringMode: 'ifc-wall-loop',
        roomInteriorPoint: { x: 2, z: 1.5 },
        physicalRoomId: 'ifc-bedroom',
        physicalRoomSourceId: 'ifc-bedroom',
        physicalRoomBoundary: detectedBoundary,
        physicalRoomCeilingY: 2.85,
      },
    }] },
  });

  assert.equal(result.rooms.length, 1, 'the stale detector entry is not drawn behind the authored room');
  assert.equal(result.rooms[0].id, 'authored-bedroom');
  assert.equal(result.rooms[0].label, 'Master Bedroom');
  assert.deepEqual(result.rooms[0].boundary, authoredBoundary, 'the exact user polygon is the map boundary');
  assert.deepEqual(result.rooms[0].physicalRoomContext.boundary, detectedBoundary, 'the IFC physical enclosure remains available as a separate context');
  assert.equal(result.rooms[0].navigationRoomId, 'nav-bedroom');
});

test('multiple authored wall-loop rooms can share one coarse detected host without displaying that host as a duplicate', () => {
  const detected = { id: 'ifc-open-plan', navigationRoomId: 'nav-open-plan', levelId: 'L1', boundary: { outer: square, holes: [] } };
  const left = [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 3 }, { x: 0, z: 3 }];
  const right = [{ x: 2, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 2, z: 3 }];
  const result = buildRoomNavigationModel({
    detectedRooms: [detected],
    sketchDocument: { rooms: [
      { id: 'left-room', source: 'manual', levelId: 'L1', name: 'Living Room', boundary: { outer: left }, metadata: { authoringMode: 'ifc-wall-loop', roomInteriorPoint: { x: 1, z: 1 }, physicalRoomSourceId: detected.id, physicalRoomBoundary: detected.boundary } },
      { id: 'right-room', source: 'manual', levelId: 'L1', name: 'Dining Room', boundary: { outer: right }, metadata: { authoringMode: 'ifc-wall-loop', roomInteriorPoint: { x: 3, z: 1 }, physicalRoomSourceId: detected.id, physicalRoomBoundary: detected.boundary } },
    ] },
  });
  assert.equal(result.rooms.length, 2);
  assert.deepEqual(new Set(result.rooms.map((room) => room.label)), new Set(['Living Room', 'Dining Room']));
  assert.ok(result.rooms.every((room) => room.navigationSource === '2d-authored'));
});


test('a named 2D room removes all old triangular detector fragments while preserving adjacent rooms', () => {
  const roomBoundary = { outer: square, holes: [] };
  const detectedRooms = [
    {
      id: 'old-triangle-a', levelId: 'L1', label: 'Room 3 A',
      boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }] },
      regionKind: 'physical-room',
    },
    {
      id: 'old-triangle-b', levelId: 'L1', label: 'Room 3 B',
      boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }] },
      regionKind: 'physical-room',
    },
    {
      id: 'next-room', levelId: 'L1', label: 'Kitchen',
      boundary: { outer: [{ x: 4, z: 0 }, { x: 8, z: 0 }, { x: 8, z: 3 }, { x: 4, z: 3 }] },
      regionKind: 'physical-room',
    },
  ];
  const result = buildRoomNavigationModel({
    detectedRooms,
    sketchDocument: {
      levels: [{ id: 'L1', label: 'Level 1', elevationY: 0 }],
      walls: [],
      rooms: [{
        id: 'authored-bedroom',
        levelId: 'L1',
        source: 'manual',
        name: 'Master Bedroom Test',
        type: 'bedroom',
        isBoundaryOverride: true,
        boundary: roomBoundary,
        metadata: { authoringMode: 'ifc-wall-loop' },
      }],
    },
  });

  assert.deepEqual(result.rooms.map((room) => room.id).sort(), ['authored-bedroom', 'next-room']);
  assert.equal(result.rooms.find((room) => room.id === 'authored-bedroom').label, 'Master Bedroom Test');
});

test('a small authored sub-room does not delete a much larger detected open-plan host', () => {
  const host = { id: 'open-plan-host', levelId: 'L1', label: 'Living and dining', boundary: { outer: square } };
  const result = buildRoomNavigationModel({
    detectedRooms: [host],
    sketchDocument: {
      levels: [{ id: 'L1', label: 'Level 1', elevationY: 0 }],
      walls: [],
      rooms: [{
        id: 'authored-study',
        levelId: 'L1',
        source: 'manual',
        name: 'Study nook',
        boundary: { outer: [{ x: 0.2, z: 0.2 }, { x: 1.8, z: 0.2 }, { x: 1.8, z: 1.4 }, { x: 0.2, z: 1.4 }] },
        metadata: { authoringMode: 'ifc-area-region', physicalRoomSourceId: 'open-plan-host', physicalRoomId: 'open-plan-host', roomInteriorPoint: { x: 1, z: 0.8 } },
      }],
    },
  });

  assert.equal(result.rooms.length, 2);
  assert.ok(result.rooms.some((room) => room.id === 'open-plan-host'));
  assert.ok(result.rooms.some((room) => room.id === 'authored-study'));
});

test('canonical 2D override replaces its imported room and semantic-zone triangles are never published', async () => {
  const { createEmptySketchDocument, createSketchDocumentFromDetectedRooms, createManualSketchRoom } = await import('./sketchDocument.mjs');
  const detectedRooms = [
    { id: 'physical-bedroom', navigationRoomId: 'nav-bedroom', levelId: 'L1', label: 'Bedroom', boundary: { outer: square, holes: [] }, areaM2: 12 },
    { id: 'old-triangle-a', levelId: 'L1', label: 'Room fragment A', regionKind: 'semantic-zone', boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }] } },
    { id: 'old-triangle-b', levelId: 'L1', label: 'Room fragment B', regionKind: 'semantic-zone', boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }] } },
    { id: 'adjacent-room', levelId: 'L1', label: 'Kitchen', boundary: { outer: [{ x: 4, z: 0 }, { x: 7, z: 0 }, { x: 7, z: 3 }, { x: 4, z: 3 }] } },
  ];
  const seeded = createSketchDocumentFromDetectedRooms(detectedRooms, [{ id: 'L1' }], createEmptySketchDocument());
  const canonicalId = seeded.rooms[0].id;
  const authored = createManualSketchRoom(seeded, [
    { x: 0.1, z: 0.1 }, { x: 3.9, z: 0.1 }, { x: 3.9, z: 2.9 }, { x: 0.1, z: 2.9 },
  ], 'L1', {
    name: 'Master Bedroom', type: 'bedroom', sourceRoomId: 'physical-bedroom',
    metadata: { authoringMode: 'ifc-wall-loop', physicalRoomSourceId: 'physical-bedroom', roomInteriorPoint: { x: 2, z: 1.5 } },
  });
  const model = buildRoomNavigationModel({ detectedRooms, sketchDocument: authored.document });

  assert.equal(authored.room.id, canonicalId);
  assert.equal(model.rooms.length, 2, 'only the corrected bedroom and its adjacent physical room should remain');
  assert.equal(model.rooms.find((room) => room.id === canonicalId).sourceRoomId, 'physical-bedroom');
  assert.ok(model.rooms.some((room) => room.sourceRoomId === 'adjacent-room'), 'the adjacent physical IFC room remains selectable');
  assert.deepEqual(model.rooms.find((room) => room.id === canonicalId).boundary.outer, authored.room.boundary.outer);
  assert.ok(model.rooms.every((room) => room.regionKind !== 'semantic-zone')); 
});
