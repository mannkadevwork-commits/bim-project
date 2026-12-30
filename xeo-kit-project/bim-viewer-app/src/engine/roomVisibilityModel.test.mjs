import test from 'node:test';
import assert from 'node:assert/strict';
import { enrichRoomForVisibility } from './roomVisibilityModel.mjs';

test('room visibility includes local and physical boundary wall IDs', () => {
  const room = enrichRoomForVisibility({
    id: 'room-a',
    boundaryWallIds: ['wall-local-a', 'wall-local-b'],
    boundaryWallGlobalIds: ['0global-a'],
    physicalRoomContext: {
      boundaryWallGlobalIds: ['0global-b'],
      boundaryWallIds: ['wall-local-c'],
    },
  });
  assert.deepEqual(room.boundaryWallGlobalIds, ['0global-a', 'wall-local-a', 'wall-local-b', '0global-b', 'wall-local-c']);
});

test('room visibility merges physical room elements without mutating the source', () => {
  const source = {
    id: 'room-b',
    elements: [{ id: 'element-a' }],
    physicalRoomContext: { elements: [{ globalId: 'element-b' }] },
  };
  const room = enrichRoomForVisibility(source);
  assert.deepEqual(room.elements, [{ id: 'element-a' }, { globalId: 'element-b' }]);
  assert.equal(source.elements.length, 1);
});

test('room visibility ignores missing room identities', () => {
  assert.equal(enrichRoomForVisibility(null), null);
  assert.equal(enrichRoomForVisibility({ boundary: { outer: [] } }), null);
});
