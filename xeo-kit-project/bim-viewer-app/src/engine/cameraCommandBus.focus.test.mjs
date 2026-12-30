import test from 'node:test';
import assert from 'node:assert/strict';
import { registerCameraManager, resetCameraWorkspaceForTests } from './cameraCommandBus.mjs';

const makeManager = ({ objects = {}, models = {}, bounds = {}, roomBounds = null, projection = 'perspective' } = {}) => {
  const calls = [];
  const manager = {
    viewer: {
      scene: {
        objects,
        models,
        getAABB: (id) => bounds[id] || null,
      },
    },
    camera: { projection },
    flight: { flyTo: (options) => calls.push(options) },
    isRoomInteriorNavigating: () => false,
    getRoomRenderBounds: () => roomBounds,
    roomFocusEditing: false,
    roomCameraLocked: false,
    calls,
  };
  return manager;
};

test('focus frames a selected IFC object using its own bounds', () => {
  const aabb = [0, 0, 0, 2, 3, 0.25];
  const manager = makeManager({ objects: { wall: { id: 'wall', aabb } } });
  const unregister = registerCameraManager(manager);

  assert.equal(manager.focus('wall', false), true);
  assert.deepEqual(manager.calls[0].aabb, aabb);
  assert.equal(manager.calls[0].projection, 'perspective');
  assert.equal(manager.calls[0].fit, true);
  unregister();
  resetCameraWorkspaceForTests();
});

test('focus frames a selected GLB model using model bounds', () => {
  const aabb = [4, 0, 2, 6, 1.8, 3.2];
  const manager = makeManager({ models: { sofa: { id: 'sofa', aabb } }, projection: 'ortho' });
  const unregister = registerCameraManager(manager);

  assert.equal(manager.focus('sofa', true), true);
  assert.deepEqual(manager.calls[0].aabb, aabb);
  assert.equal(manager.calls[0].projection, 'ortho');
  unregister();
  resetCameraWorkspaceForTests();
});

test('focus returns false without changing the camera when the target is missing', () => {
  const manager = makeManager();
  const unregister = registerCameraManager(manager);

  assert.equal(manager.focus('missing', false), false);
  assert.equal(manager.calls.length, 0);
  unregister();
  resetCameraWorkspaceForTests();
});

test('focus falls back to the scene object bounds lookup when the entity has no cached AABB', () => {
  const aabb = [1, 2, 3, 3, 4, 5];
  const manager = makeManager({ objects: { wall: { id: 'wall' } }, bounds: { wall: aabb } });
  const unregister = registerCameraManager(manager);

  assert.equal(manager.focus('wall', false), true);
  assert.deepEqual(manager.calls[0].aabb, aabb);
  unregister();
  resetCameraWorkspaceForTests();
});

test('focus frames a selected room without changing room editing state', () => {
  const aabb = [0, 0, 0, 5, 2.8, 4];
  const manager = makeManager({ roomBounds: aabb });
  const unregister = registerCameraManager(manager);

  assert.equal(manager.focusRoom({ id: 'room-1' }, 'perspective'), true);
  assert.deepEqual(manager.calls[0].aabb, aabb);
  assert.equal(manager.calls[0].projection, 'perspective');
  unregister();
  resetCameraWorkspaceForTests();
});

test('focus does not interrupt first-person room navigation', () => {
  const manager = makeManager({ objects: { wall: { id: 'wall', aabb: [0, 0, 0, 2, 3, 1] } } });
  manager.isRoomInteriorNavigating = () => true;
  const unregister = registerCameraManager(manager);

  assert.equal(manager.focus('wall', false), false);
  assert.equal(manager.calls.length, 0);
  unregister();
  resetCameraWorkspaceForTests();
});

test('enterRoom starts first-person navigation and installs a boundary lock', () => {
  const calls = [];
  const room = {
    id: 'room-1',
    floorY: 0,
    recommendedCeilingY: 2.8,
    boundary: {
      outer: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }],
      holes: [],
    },
  };
  const manager = {
    viewer: { scene: { objects: {}, models: {}, getAABB: () => null } },
    camera: { projection: 'perspective' },
    control: { navMode: 'orbit' },
    flight: { flyTo: (options, onComplete) => { calls.push(options); onComplete?.(); } },
    setRoomBoundaryLock: (enabled, target) => calls.push({ boundaryLock: enabled, roomId: target?.id || null }),
    setRoomCameraLocked: () => {},
    setRoomFocusEditing: () => { manager.activeRoom = null; manager.roomFocusEditing = false; },
    configureRoomNavigation: (enabled) => { manager.control.navMode = enabled ? 'firstPerson' : 'orbit'; },
    isRoomInteriorNavigating: () => Boolean(manager.activeRoom && manager.control.navMode === 'firstPerson'),
    setOrbit: () => { manager.control.navMode = 'orbit'; },
    overview: () => true,
  };
  const unregister = registerCameraManager(manager);

  assert.equal(manager.enterRoom(room, { duration: 0, lockBoundary: true }), true);
  assert.equal(manager.activeRoom.id, room.id);
  assert.equal(manager.control.navMode, 'firstPerson');
  assert.ok(calls.some((call) => call.boundaryLock === true && call.roomId === room.id));
  unregister();
  resetCameraWorkspaceForTests();
});

test('exitRoom releases the room boundary and restores orbit navigation', () => {
  const calls = [];
  const manager = makeManager();
  manager.control = { navMode: 'firstPerson' };
  manager.activeRoom = { id: 'room-1' };
  manager.setRoomBoundaryLock = (enabled) => calls.push({ boundaryLock: enabled });
  manager.setRoomCameraLocked = () => {};
  manager.configureRoomNavigation = (enabled) => { manager.control.navMode = enabled ? 'firstPerson' : 'orbit'; };
  manager.setRoomFocusEditing = () => { manager.activeRoom = null; manager.roomFocusEditing = false; };
  manager.setOrbit = () => { manager.control.navMode = 'orbit'; };
  manager.overview = () => true;
  const unregister = registerCameraManager(manager);

  assert.equal(manager.exitRoom(), true);
  assert.equal(manager.activeRoom, null);
  assert.equal(manager.control.navMode, 'orbit');
  assert.deepEqual(calls, [{ boundaryLock: false }]);
  unregister();
  resetCameraWorkspaceForTests();
});

test('switching rooms while walking keeps first-person navigation locked to the new room', () => {
  const calls = [];
  const makeRoom = (id, offset) => ({
    id,
    floorY: 0,
    recommendedCeilingY: 2.8,
    boundary: {
      outer: [
        { x: offset, z: 0 },
        { x: offset + 4, z: 0 },
        { x: offset + 4, z: 3 },
        { x: offset, z: 3 },
      ],
      holes: [],
    },
  });
  const firstRoom = makeRoom('room-1', 0);
  const secondRoom = makeRoom('room-2', 5);
  const manager = {
    viewer: { scene: { objects: {}, models: {}, getAABB: () => null } },
    camera: { projection: 'perspective' },
    control: { navMode: 'orbit' },
    flight: { flyTo: (options, onComplete) => { calls.push(options); onComplete?.(); } },
    setRoomBoundaryLock: (enabled, room) => calls.push({ boundaryLock: enabled, roomId: room?.id || null }),
    setRoomCameraLocked: () => {},
    setRoomFocusEditing: () => { manager.activeRoom = null; manager.roomFocusEditing = false; },
    configureRoomNavigation: (enabled) => { manager.control.navMode = enabled ? 'firstPerson' : 'orbit'; },
    isRoomInteriorNavigating: () => Boolean(manager.activeRoom && manager.control.navMode === 'firstPerson'),
    setOrbit: () => { manager.control.navMode = 'orbit'; },
    overview: () => true,
  };
  const unregister = registerCameraManager(manager);

  assert.equal(manager.enterRoom(firstRoom, { duration: 0, lockBoundary: true }), true);
  assert.equal(manager.enterRoom(secondRoom, { duration: 0, lockBoundary: true }), true);
  assert.equal(manager.activeRoom.id, secondRoom.id);
  assert.equal(manager.control.navMode, 'firstPerson');
  assert.ok(calls.some((call) => call.boundaryLock === true && call.roomId === secondRoom.id));
  unregister();
  resetCameraWorkspaceForTests();
});
