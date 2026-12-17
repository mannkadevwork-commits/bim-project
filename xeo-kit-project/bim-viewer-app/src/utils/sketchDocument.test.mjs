import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptySketchDocument,
  createManualSketchRoom,
  createSketchDocumentFromDetectedRooms,
  getRoomBoundaryDraftPoints,
  deleteManualSketchRoom,
  normalizeSketchDocument,
  polygonArea,
  insertSketchRoomBoundaryPoint,
  removeSketchRoomBoundaryPoint,
  updateSketchRoomBoundary,
  updateSketchRoomMetadata,
  validateRoomBoundary,
  syncRoomPropertiesFromSketchDocument,
} from './sketchDocument.mjs';

const rectangle = [
  { x: 0, z: 0 },
  { x: 4, z: 0 },
  { x: 4, z: 3 },
  { x: 0, z: 3 },
];

test('room boundary draft resolver safely handles the initial null editor state', () => {
  assert.deepEqual(getRoomBoundaryDraftPoints(null, null), []);
  assert.deepEqual(getRoomBoundaryDraftPoints(null, { roomId: 'room-a', points: rectangle }), []);

  const room = { id: 'room-a', boundary: { outer: rectangle } };
  assert.deepEqual(getRoomBoundaryDraftPoints(room, null), rectangle);

  const changed = rectangle.map((point, index) => index === 1 ? { x: 5, z: 0 } : point);
  assert.deepEqual(getRoomBoundaryDraftPoints(room, { roomId: 'room-a', points: changed }), changed);
  assert.deepEqual(getRoomBoundaryDraftPoints(room, { roomId: 'another-room', points: changed }), rectangle);
  assert.deepEqual(getRoomBoundaryDraftPoints(room, { roomId: 'room-a', points: null }), rectangle);
});

test('normalizes the schema and drops malformed room/wall/opening records', () => {
  const document = normalizeSketchDocument({
    schemaVersion: 999,
    rooms: [{ id: 'valid', levelId: 'L1', boundary: { outer: rectangle } }, { id: 'bad', boundary: { outer: [{ x: 1, z: 2 }] } }],
    walls: [{ id: 'wall', start: { x: 0, z: 0 }, end: { x: 4, z: 0 }, thickness: 0.2 }],
    openings: [{ id: 'door', hostWallId: 'wall', kind: 'door', offset: 1, width: 0.9, height: 2 }],
  });
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.rooms.length, 1);
  assert.equal(document.walls.length, 1);
  assert.equal(document.openings.length, 1);
  assert.equal(document.units, 'metre');
});

test('imports detected rooms once and preserves a user boundary override', () => {
  const detected = [{ id: 'ifc-room-a', levelId: '2F', label: 'Living Room', boundary: { outer: rectangle, holes: [] }, areaM2: 12 }];
  const seeded = createSketchDocumentFromDetectedRooms(detected, [{ id: '2F', label: 'Second Floor', elevationY: 3 }], createEmptySketchDocument());
  assert.equal(seeded.rooms.length, 1);
  assert.equal(seeded.rooms[0].source, 'ifc-detected');
  const changed = rectangle.map((point, index) => index === 1 ? { x: 5, z: 0 } : point);
  const edited = updateSketchRoomBoundary(seeded, seeded.rooms[0].id, changed);
  assert.equal(edited.validation.valid, true);
  const refreshed = createSketchDocumentFromDetectedRooms(detected, [{ id: '2F', label: 'Second Floor', elevationY: 3 }], edited.document);
  assert.equal(refreshed.rooms[0].boundary.outer[1].x, 5);
  assert.equal(refreshed.rooms[0].isBoundaryOverride, true);
});

test('preserves a sketch room identity when the detector regenerates its source ID', () => {
  const original = [{ id: 'detected-a', levelId: '2F', label: 'Bedroom', boundary: { outer: rectangle, holes: [] } }];
  const seeded = createSketchDocumentFromDetectedRooms(original, [{ id: '2F', label: 'Second Floor', elevationY: 3 }], createEmptySketchDocument());
  const stableId = seeded.rooms[0].id;
  const newSource = [{ id: 'detected-b', levelId: '2F', label: 'Bedroom', boundary: { outer: rectangle, holes: [] } }];
  const refreshed = createSketchDocumentFromDetectedRooms(newSource, [{ id: '2F', label: 'Second Floor', elevationY: 3 }], seeded);
  assert.equal(refreshed.rooms.length, 1);
  assert.equal(refreshed.rooms[0].id, stableId);
  assert.equal(refreshed.rooms[0].sourceRoomId, 'detected-b');
});

test('creates manual regions, computes area and stores room metadata', () => {
  const created = createManualSketchRoom(createEmptySketchDocument(), rectangle, '2F');
  assert.ok(created.room);
  assert.equal(polygonArea(created.room.boundary.outer), 12);
  const named = updateSketchRoomMetadata(created.document, created.room.id, { name: 'Kitchen', type: 'kitchen' });
  assert.equal(named.rooms[0].name, 'Kitchen');
  assert.equal(named.rooms[0].type, 'kitchen');
  const cleared = updateSketchRoomMetadata(named, created.room.id, { name: '' });
  assert.equal(cleared.rooms[0].name, '');
});

test('creates a manually selected area with its name and room type in one operation', () => {
  const created = createManualSketchRoom(
    createEmptySketchDocument(),
    rectangle,
    '2F',
    { name: 'Study Room', type: 'study' },
  );
  assert.ok(created.room);
  assert.equal(created.room.name, 'Study Room');
  assert.equal(created.room.type, 'study');
  assert.equal(created.room.levelId, '2F');
});

test('rejects degenerate and self-intersecting boundaries', () => {
  assert.equal(validateRoomBoundary([{ x: 0, z: 0 }, { x: 1, z: 0 }]).valid, false);
  const bowTie = [{ x: 0, z: 0 }, { x: 2, z: 2 }, { x: 0, z: 2 }, { x: 2, z: 0 }];
  assert.equal(validateRoomBoundary(bowTie).valid, false);
});

test('only manually authored rooms can be deleted', () => {
  const detected = [{ id: 'ifc-room-a', levelId: '2F', boundary: { outer: rectangle } }];
  const seeded = createSketchDocumentFromDetectedRooms(detected, [], createEmptySketchDocument());
  const withManual = createManualSketchRoom(seeded, rectangle, '2F');
  const next = deleteManualSketchRoom(withManual.document, withManual.room.id);
  assert.equal(next.rooms.length, 1);
  const protectedDetected = deleteManualSketchRoom(next, next.rooms[0].id);
  assert.equal(protectedDetected.rooms.length, 1);
});

test('manual room 3D geometry settings are persisted and bounded', () => {
  const created = createManualSketchRoom(
    createEmptySketchDocument(),
    rectangle,
    'level_0',
    { name: 'Generated Room', type: 'bedroom', generateGeometry: true, wallHeight: 3.2, wallThickness: 0.2, floorThickness: 0.15 },
  );
  assert.equal(created.room.generateGeometry, true);
  assert.equal(created.room.wallHeight, 3.2);
  assert.equal(created.room.wallThickness, 0.2);
  assert.equal(created.room.floorThickness, 0.15);

  const updated = updateSketchRoomMetadata(created.document, created.room.id, {
    generateGeometry: false,
    wallHeight: 99,
    wallThickness: 0.001,
    floorThickness: 1,
  });
  const savedRoom = normalizeSketchDocument(updated).rooms[0];
  assert.equal(savedRoom.generateGeometry, false);
  assert.equal(savedRoom.wallHeight, 20);
  assert.equal(savedRoom.wallThickness, 0.05);
  assert.equal(savedRoom.floorThickness, 0.5);
});

test('legacy manual sketch rooms do not unexpectedly generate duplicate 3D geometry', () => {
  const normalized = normalizeSketchDocument({
    rooms: [{ id: 'legacy-manual', source: 'manual', levelId: 'level_0', boundary: { outer: rectangle } }],
  });
  assert.equal(normalized.rooms[0].generateGeometry, false);
});


test('inserts boundary vertices at edge midpoints and keeps the room valid', () => {
  const created = createManualSketchRoom(createEmptySketchDocument(), rectangle, '2F', { name: 'Kitchen' });
  const inserted = insertSketchRoomBoundaryPoint(created.document, created.room.id, 0);
  assert.equal(inserted.validation.valid, true);
  assert.equal(inserted.insertedIndex, 1);
  assert.equal(inserted.document.rooms[0].boundary.outer.length, 5);
  assert.deepEqual(inserted.document.rooms[0].boundary.outer[1], { x: 2, z: 0 });
});

test('removes a selected boundary vertex but never allows fewer than three points', () => {
  const created = createManualSketchRoom(createEmptySketchDocument(), rectangle, '2F');
  const removed = removeSketchRoomBoundaryPoint(created.document, created.room.id, 1);
  assert.equal(removed.validation.valid, true);
  assert.equal(removed.document.rooms[0].boundary.outer.length, 3);
  const rejected = removeSketchRoomBoundaryPoint(removed.document, created.room.id, 0);
  assert.equal(rejected.validation.valid, false);
  assert.equal(rejected.document.rooms[0].boundary.outer.length, 3);
});


test('vertex editing an imported room preserves its stable ID, IFC host link and override state', () => {
  const detected = [{ id: 'ifc-bedroom', levelId: 'L1', label: 'Bedroom', boundary: { outer: rectangle, holes: [] } }];
  const seeded = createSketchDocumentFromDetectedRooms(detected, [{ id: 'L1', label: 'Level 1', elevationY: 0 }], createEmptySketchDocument());
  const room = seeded.rooms[0];
  const updated = updateSketchRoomBoundary(seeded, room.id, [
    { x: 0, z: 0 }, { x: 4.5, z: 0 }, { x: 4.5, z: 3 }, { x: 0, z: 3 },
  ]);
  assert.equal(updated.validation.valid, true);
  const inserted = insertSketchRoomBoundaryPoint(updated.document, room.id, 1);
  assert.equal(inserted.validation.valid, true);
  assert.equal(inserted.document.rooms[0].id, room.id);
  assert.equal(inserted.document.rooms[0].sourceRoomId, 'ifc-bedroom');
  assert.equal(inserted.document.rooms[0].isBoundaryOverride, true);
  const removed = removeSketchRoomBoundaryPoint(inserted.document, room.id, inserted.insertedIndex);
  assert.equal(removed.validation.valid, true);
  assert.equal(removed.document.rooms[0].id, room.id);
  assert.equal(removed.document.rooms[0].sourceRoomId, 'ifc-bedroom');
  assert.equal(removed.document.rooms[0].isBoundaryOverride, true);
  assert.equal(polygonArea(removed.document.rooms[0].boundary.outer), 13.5);
});

test('redrawing an imported IFC room preserves its persistent ID and metadata source link', () => {
  const detected = [{ id: 'ifc-room-stable', levelId: '1F', label: 'Old detected name', boundary: { outer: rectangle, holes: [] } }];
  const seeded = createSketchDocumentFromDetectedRooms(detected, [{ id: '1F', label: 'Level 1', elevationY: 0 }], createEmptySketchDocument());
  const original = seeded.rooms[0];
  const corrected = [
    { x: 0.2, z: 0.2 }, { x: 3.8, z: 0.2 }, { x: 3.8, z: 2.8 }, { x: 0.2, z: 2.8 },
  ];
  const boundaryUpdate = updateSketchRoomBoundary(seeded, original.id, corrected);
  assert.equal(boundaryUpdate.validation.valid, true);
  const renamed = updateSketchRoomMetadata(boundaryUpdate.document, original.id, { name: 'Common Bathroom', type: 'bathroom' });
  const refreshed = createSketchDocumentFromDetectedRooms(detected, [{ id: '1F', label: 'Level 1', elevationY: 0 }], renamed);
  assert.equal(refreshed.rooms.length, 1);
  assert.equal(refreshed.rooms[0].id, original.id);
  assert.equal(refreshed.rooms[0].sourceRoomId, 'ifc-room-stable');
  assert.equal(refreshed.rooms[0].name, 'Common Bathroom');
  assert.equal(refreshed.rooms[0].type, 'bathroom');
  assert.equal(refreshed.rooms[0].isBoundaryOverride, true);
  assert.deepEqual(refreshed.rooms[0].boundary.outer, corrected);
});


test('preserves legacy schema-v1 arc walls by deriving their missing circle frame', () => {
  const normalized = normalizeSketchDocument({
    walls: [{
      id: 'legacy-arc', levelId: 'L1', kind: 'arc',
      start: { x: 1, z: 0 }, end: { x: -1, z: 0 },
      radius: 1, sweepRadians: Math.PI,
      thickness: 0.12, height: 3,
    }],
  });
  assert.equal(normalized.walls.length, 1);
  assert.equal(normalized.walls[0].kind, 'arc');
  assert.ok(Number.isFinite(normalized.walls[0].center.x));
  assert.ok(Number.isFinite(normalized.walls[0].startAngle));
});

test('preserves parametric wall metadata through normalization', () => {
  const normalized = normalizeSketchDocument({
    walls: [{
      id: 'wall-meta', levelId: 'L1', kind: 'line',
      start: { x: 0, z: 0 }, end: { x: 2, z: 0 },
      thickness: 0.2, height: 3.1, baseY: 0.25,
      wallType: 'exterior', sourceGlobalId: 'ifc-guid-123', isRoomBounding: true,
    }],
  });
  assert.equal(normalized.walls[0].baseY, 0.25);
  assert.equal(normalized.walls[0].wallType, 'exterior');
  assert.equal(normalized.walls[0].sourceGlobalId, 'ifc-guid-123');
});


test('syncs renamed IFC sketch rooms to both sketch-id and source-id room-property aliases', () => {
  const previous = normalizeSketchDocument({ rooms: [{
    id: 'sketch-room-1', sourceRoomId: 'ifc-room-1', levelId: 'L1', source: 'ifc-detected',
    name: 'Master Bedroom', type: 'bedroom', boundary: { outer: rectangle },
  }] });
  const renamed = updateSketchRoomMetadata(previous, 'sketch-room-1', { name: 'Kids Bedroom', type: 'bedroom' });
  const roomProperties = syncRoomPropertiesFromSketchDocument({
    'sketch-room-1': { name: 'Master Bedroom', type: 'bedroom' },
    'ifc-room-1': { name: 'Master Bedroom', type: 'bedroom' },
  }, previous, renamed);
  assert.equal(roomProperties['sketch-room-1'].name, 'Kids Bedroom');
  assert.equal(roomProperties['ifc-room-1'].name, 'Kids Bedroom');
  assert.equal(roomProperties['ifc-room-1'].type, 'bedroom');
});

test('does not overwrite unrelated room-property names during wall-only sketch edits', () => {
  const previous = normalizeSketchDocument({ rooms: [{
    id: 'sketch-room-1', sourceRoomId: 'ifc-room-1', levelId: 'L1', source: 'ifc-detected',
    name: 'Room 1', type: 'customized', boundary: { outer: rectangle },
  }] });
  const next = normalizeSketchDocument({ ...previous, revision: previous.revision + 1, walls: [{
    id: 'wall-1', levelId: 'L1', start: { x: 0, z: 0 }, end: { x: 1, z: 0 }, thickness: 0.15, height: 3,
  }] });
  const roomProperties = syncRoomPropertiesFromSketchDocument({ 'ifc-room-1': { name: 'Custom saved name', type: 'bedroom' } }, previous, next);
  assert.equal(roomProperties['ifc-room-1'].name, 'Custom saved name');
});

test('a 2D wall-loop correction updates the existing imported room in place', () => {
  const detected = [{
    id: 'ifc-bedroom', levelId: 'L1', label: 'Bedroom',
    boundary: { outer: rectangle, holes: [] }, areaM2: 12,
    boundaryWallGlobalIds: ['north', 'east', 'south', 'west'],
  }];
  const seeded = createSketchDocumentFromDetectedRooms(detected, [{ id: 'L1', label: 'Level 1', elevationY: 0 }], createEmptySketchDocument());
  const stableRoomId = seeded.rooms[0].id;
  const corrected = [
    { x: 0.1, z: 0.1 }, { x: 4.2, z: 0.1 },
    { x: 4.2, z: 3.1 }, { x: 0.1, z: 3.1 },
  ];
  const result = createManualSketchRoom(seeded, corrected, 'L1', {
    name: 'Master Bedroom',
    type: 'bedroom',
    sourceRoomId: 'ifc-bedroom',
    generateGeometry: true,
    geometryMode: 'floor-only',
    boundaryWallGlobalIds: ['north', 'east', 'south', 'west'],
    metadata: {
      authoringMode: 'ifc-wall-loop',
      physicalRoomSourceId: 'ifc-bedroom',
      physicalRoomId: 'ifc-bedroom',
      physicalRoomBoundary: { outer: rectangle, holes: [] },
      roomInteriorPoint: { x: 2, z: 1.5 },
    },
  });

  assert.equal(result.replacedRoom, true);
  assert.equal(result.document.rooms.length, 1, 'editing a detected room must not append a duplicate 2D room');
  assert.equal(result.room.id, stableRoomId, 'the canonical room GUID must remain stable');
  assert.equal(result.room.source, 'ifc-detected', 'the room retains its IFC identity');
  assert.equal(result.room.sourceRoomId, 'ifc-bedroom');
  assert.equal(result.room.isBoundaryOverride, true);
  assert.equal(result.room.name, 'Master Bedroom');
  assert.deepEqual(result.room.boundary.outer, corrected);
  assert.deepEqual(result.room.metadata.physicalRoomBoundary.outer, rectangle);
});


test('a small named region inside a detected host remains a child instead of replacing the whole imported room', () => {
  const hostBoundary = [
    { x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 },
  ];
  const seeded = createSketchDocumentFromDetectedRooms([{
    id: 'open-plan-host', levelId: 'L1', label: 'Living / Dining',
    boundary: { outer: hostBoundary, holes: [] }, areaM2: 80,
  }], [{ id: 'L1' }], createEmptySketchDocument());
  const created = createManualSketchRoom(seeded, [
    { x: 1, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 3 }, { x: 1, z: 3 },
  ], 'L1', {
    name: 'Study Nook', type: 'study',
    metadata: {
      authoringMode: 'ifc-area-region',
      physicalRoomSourceId: 'open-plan-host',
      physicalRoomId: 'open-plan-host',
      roomInteriorPoint: { x: 2, z: 2 },
    },
  });

  assert.equal(created.replacedRoom, false);
  assert.equal(created.document.rooms.length, 2);
  assert.equal(created.document.rooms.find((room) => room.sourceRoomId === 'open-plan-host').boundary.outer.length, 4);
  assert.equal(created.room.sourceRoomId, null);
  assert.equal(created.room.metadata.physicalRoomSourceId, 'open-plan-host');
  assert.equal(created.room.isBoundaryOverride, false);
});
