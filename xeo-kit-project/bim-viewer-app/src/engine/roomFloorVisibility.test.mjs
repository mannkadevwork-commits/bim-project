import test from 'node:test';
import assert from 'node:assert/strict';
import { isRoomFloorSurfaceInRoom } from './roomFloorVisibility.mjs';

const room = {
  id: 'living-room',
  floorY: 0,
  boundary: { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 }], holes: [] },
};

const floor = (aabb, type = 'IfcSlab') => ({ id: 'floor-1', aabb, type });

test('keeps a room-sized slab at the room floor elevation', () => {
  assert.equal(isRoomFloorSurfaceInRoom(floor([0, -0.18, 0, 5, 0.08, 4]), room), true);
});

test('keeps a shared floor slab when it fully covers the selected room footprint', () => {
  assert.equal(isRoomFloorSurfaceInRoom(floor([-8, -0.18, -7, 12, 0.08, 9]), room), true);
});

test('does not treat a ceiling slab as the room floor', () => {
  assert.equal(isRoomFloorSurfaceInRoom(floor([0, 2.65, 0, 5, 2.9, 4]), room), false);
});

test('does not show a slab that does not cover the room footprint', () => {
  assert.equal(isRoomFloorSurfaceInRoom(floor([8, -0.18, 8, 12, 0.08, 12]), room), false);
});

test('explicit floor identity is preserved', () => {
  assert.equal(isRoomFloorSurfaceInRoom(floor([8, -0.18, 8, 12, 0.08, 12]), room, {}, new Set(['floor-1'])), true);
});
