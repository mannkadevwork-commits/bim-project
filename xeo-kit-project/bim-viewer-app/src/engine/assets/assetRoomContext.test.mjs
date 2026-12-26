import test from 'node:test';
import assert from 'node:assert/strict';
import { getWallAlignmentLabel, pointInRoomBoundary, resolveAssetRoomContext, supportsWallAlignment } from './assetRoomContext.mjs';

const roomA = { id: 'bedroom', areaM2: 18, boundary: { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 }] } };
const roomB = { id: 'bathroom', areaM2: 5, boundary: { outer: [{ x: 5, z: 0 }, { x: 8, z: 0 }, { x: 8, z: 2 }, { x: 5, z: 2 }] } };

test('resolves a furniture room from its current world position without active room focus', () => {
  assert.equal(resolveAssetRoomContext({ position: [2, 0.2, 2], rooms: [roomA, roomB] })?.id, 'bedroom');
});

test('prefers a valid saved room association when rooms overlap', () => {
  const nested = { ...roomB, id: 'closet-niche', navigationRoomId: 'bedroom', areaM2: 2, boundary: roomA.boundary };
  assert.equal(resolveAssetRoomContext({ position: [2, 0.2, 2], furnitureItem: { roomId: 'closet-niche' }, rooms: [roomA, nested] })?.id, 'closet-niche');
});

test('does not use stale active room when the item has moved to another room', () => {
  assert.equal(resolveAssetRoomContext({ position: [6, 0.2, 1], activeRoom: roomA, rooms: [roomA, roomB] })?.id, 'bathroom');
});

test('respects room holes', () => {
  const withHole = { ...roomA, boundary: { ...roomA.boundary, holes: [[{ x: 1, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 3 }, { x: 1, z: 3 }]] } };
  assert.equal(pointInRoomBoundary([2, 0, 2], withHole), false);
});

test('wardrobe and storage furniture can align to walls', () => {
  assert.equal(supportsWallAlignment({ name: 'Robe Layout' }), true);
  assert.equal(getWallAlignmentLabel({ name: 'Robe Layout' }), 'Align wardrobe to wall');
  assert.equal(supportsWallAlignment({ name: 'Kitchen Cabinet' }), true);
});

test('loose decor is not offered wall alignment', () => {
  assert.equal(supportsWallAlignment({ name: 'Accent Chair' }), false);
  assert.equal(supportsWallAlignment({ name: 'Floor Plant' }), false);
});


test('resolves a room from the world AABB centre when the GLB origin is outside the room', () => {
  const aabb = [0.4, 0, 0.5, 4.4, 2.2, 3.5];
  assert.equal(resolveAssetRoomContext({ position: [-0.4, 0.1, 0.2], aabb, rooms: [roomA] })?.id, 'bedroom');
});
