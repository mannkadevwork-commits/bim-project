import test from 'node:test';
import assert from 'node:assert/strict';
import { getRoomGhostOpacity, shouldExcludeOversizedRoomWall } from './roomVisibilityGuard.mjs';
const room = {
    boundary: { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 }] },
};
const wall = (aabb, id = 'wall-1') => ({ id, type: 'IfcWall', aabb });
test('excludes a large exterior facade from a small room context', () => {
    assert.equal(shouldExcludeOversizedRoomWall(wall([-8, 0, -0.1, 18, 3, 0.25]), room), true);
});
test('keeps a normal room perimeter wall', () => {
    assert.equal(shouldExcludeOversizedRoomWall(wall([0, 0, -0.12, 5.1, 2.8, 0.15]), room), false);
});
test('keeps a wide wall when the IFC identity explicitly belongs to the room', () => {
    assert.equal(shouldExcludeOversizedRoomWall(wall([0, 0, -0.1, 5.5, 3, 0.25], 'wall-1'), room, null, new Set(['wall-1'])), false);
});
test('excludes an extreme building-wide wall even when it was included in the boundary ID list', () => {
    assert.equal(shouldExcludeOversizedRoomWall(wall([-30, 0, -0.1, 30, 3, 0.25]), room, null, new Set(['wall-1'])), true);
});
test('does not classify non-wall elements as oversized facade walls', () => {
    assert.equal(shouldExcludeOversizedRoomWall({ id: 'slab', type: 'IfcSlab', aabb: [-8, 0, -0.1, 18, 0.2, 0.25] }, room), false);
});
test('ignores incomplete room or geometry bounds', () => {
    assert.equal(shouldExcludeOversizedRoomWall(wall([0, 0, 0, 100, 3, 0]), null), false);
});

test('ghost surroundings remain visible only as a faint context layer', () => {
  assert.equal(getRoomGhostOpacity(1), 0.06);
  assert.equal(getRoomGhostOpacity(0.03), 0.03);
  assert.equal(getRoomGhostOpacity(undefined), 0.06);
  assert.equal(getRoomGhostOpacity(null), 0.06);
});
