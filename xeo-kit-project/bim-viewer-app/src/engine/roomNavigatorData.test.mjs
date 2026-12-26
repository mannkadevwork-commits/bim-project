import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoomNavigatorData } from './roomNavigatorData.mjs';

const boundary = { outer: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }] };

test('prefers canonical authored rooms when available', () => {
  const result = resolveRoomNavigatorData({
    canonicalRooms: [{ id: 'authored', label: 'Authored', boundary }],
    detectedRooms: [{ id: 'ifc', name: 'Detected', boundary }],
  });
  assert.equal(result.source, 'canonical');
  assert.deepEqual(result.rooms.map((room) => room.id), ['authored']);
});

test('falls back to detected IFC rooms when canonical room sync is empty', () => {
  const result = resolveRoomNavigatorData({
    canonicalRooms: [],
    detectedRooms: [{ id: 'ifc-room-1', name: 'Bedroom', geometry: { boundary }, floorY: 0 }],
  });
  assert.equal(result.source, 'detected-fallback');
  assert.equal(result.rooms[0].label, 'Bedroom');
  assert.deepEqual(result.rooms[0].boundary, boundary);
  assert.equal(result.levels[0].id, 'level_0');
});

test('does not expose rooms without usable footprints', () => {
  const result = resolveRoomNavigatorData({ detectedRooms: [{ id: 'broken-room', name: 'Broken' }] });
  assert.equal(result.rooms.length, 0);
  assert.equal(result.source, 'empty');
});

test('retains supplied level metadata and adds missing room levels', () => {
  const result = resolveRoomNavigatorData({
    detectedRooms: [{ id: 'bedroom', name: 'Bedroom', boundary, levelId: 'L1' }],
    detectedLevels: [{ id: 'L1', label: 'First floor', elevationY: 3 }],
  });
  assert.deepEqual(result.levels, [{ id: 'L1', label: 'First floor', elevationY: 3 }]);
});
