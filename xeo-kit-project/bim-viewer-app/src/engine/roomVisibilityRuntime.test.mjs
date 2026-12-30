import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRoomVisibilityRuntimeSnapshot,
  registerRoomVisibilityManager,
  syncRoomVisibilityContext,
} from './roomVisibilityRuntime.mjs';

const createRoom = (id) => ({
  id,
  boundary: {
    outer: [
      { x: 0, z: 0 },
      { x: 4, z: 0 },
      { x: 4, z: 4 },
      { x: 0, z: 4 },
    ],
    holes: [],
  },
  boundaryWallIds: [`${id}-north`, `${id}-south`],
});

test('room focus activates cutaway for the selected room', () => {
  const manager = { viewer: {}, focusRoomForEditing: () => ({ eye: [1, 2, 3] }) };
  const unregister = registerRoomVisibilityManager(manager);
  manager.focusRoomForEditing(createRoom('room-a'));
  assert.deepEqual(getRoomVisibilityRuntimeSnapshot(), { attached: true, roomId: 'room-a', mode: 'room-cutaway' });
  unregister();
});

test('room visibility mode changes apply to the active room', () => {
  const room = createRoom('room-b');
  const manager = { viewer: {}, focusRoomForEditing: () => true };
  const unregister = registerRoomVisibilityManager(manager);
  manager.focusRoomForEditing(room);
  assert.equal(syncRoomVisibilityContext(room, 'room-only'), true);
  assert.deepEqual(getRoomVisibilityRuntimeSnapshot(), { attached: true, roomId: 'room-b', mode: 'room-only' });
  unregister();
});

test('Walk and exit switch the active room visibility context', () => {
  const room = createRoom('room-c');
  const manager = {
    viewer: {},
    focusRoomForEditing: () => true,
    enterRoom: () => true,
    exitRoom: () => true,
  };
  const unregister = registerRoomVisibilityManager(manager);
  manager.focusRoomForEditing(room);
  manager.enterRoom(room);
  assert.deepEqual(getRoomVisibilityRuntimeSnapshot(), { attached: true, roomId: 'room-c', mode: 'room-only' });
  manager.exitRoom();
  assert.deepEqual(getRoomVisibilityRuntimeSnapshot(), { attached: true, roomId: null, mode: 'room-cutaway' });
  unregister();
});

test('perspective room focus activates cutaway while plan view preserves context', () => {
  const manager = { viewer: {}, focusRoom: () => true };
  const unregister = registerRoomVisibilityManager(manager);
  const room = createRoom('room-d');
  manager.focusRoom(room, 'perspective');
  assert.deepEqual(getRoomVisibilityRuntimeSnapshot(), { attached: true, roomId: 'room-d', mode: 'room-cutaway' });
  manager.focusRoom(room, 'plan');
  assert.deepEqual(getRoomVisibilityRuntimeSnapshot(), { attached: true, roomId: 'room-d', mode: 'room-cutaway' });
  unregister();
});
