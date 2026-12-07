const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSketchDocument } = require('./SketchDocumentContract');

const base = () => ({
  schemaVersion: 1,
  coordinateSystem: 'hci-y-up-xz-horizontal',
  units: 'metre',
  revision: 1,
  levels: [{ id: '2F', label: 'Second Floor', elevationY: 3 }],
  walls: [{ id: 'wall_1', levelId: '2F', start: { x: 0, z: 0 }, end: { x: 4, z: 0 }, thickness: 0.15, height: 3 }],
  openings: [{ id: 'door_1', kind: 'door', hostWallId: 'wall_1', offset: 1, width: 0.9, height: 2.1 }],
  rooms: [{ id: 'room_1', levelId: '2F', boundary: { outer: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }], holes: [] } }],
});

test('accepts a valid sketch document', () => {
  assert.equal(validateSketchDocument(base()), null);
});

test('allows legacy projects with no sketch document', () => {
  assert.equal(validateSketchDocument(undefined), null);
});

test('rejects an unsupported schema or coordinate system', () => {
  const badVersion = base();
  badVersion.schemaVersion = 2;
  assert.match(validateSketchDocument(badVersion), /schemaVersion/);
  const badCoordinates = base();
  badCoordinates.coordinateSystem = 'world';
  assert.match(validateSketchDocument(badCoordinates), /coordinateSystem/);
});

test('rejects malformed room polygons and duplicate IDs', () => {
  const badPolygon = base();
  badPolygon.rooms[0].boundary.outer = [{ x: 0, z: 0 }, { x: 1, z: 0 }];
  assert.match(validateSketchDocument(badPolygon), /between 3/);
  const duplicate = base();
  duplicate.rooms.push({ ...duplicate.rooms[0] });
  assert.match(validateSketchDocument(duplicate), /duplicate room id/);
});

test('rejects an opening without a valid host wall', () => {
  const badOpening = base();
  badOpening.openings[0].hostWallId = 'missing';
  assert.match(validateSketchDocument(badOpening), /missing host wall/);
});
