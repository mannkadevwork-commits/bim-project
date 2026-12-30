import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchCameraCommand, registerCameraManager } from './cameraCommandBus.mjs';

test('room workspace camera controls dispatch to the active camera manager', () => {
  const calls = [];
  const manager = {
    viewer: {},
    handleCameraCommand: (command) => { calls.push(['camera', command.type]); return true; },
    orbitRoomCameraFromNavigator: (delta) => { calls.push(['room-orbit', delta.deltaX, delta.deltaY]); return true; },
    panRoomCameraFromNavigator: (delta) => { calls.push(['room-pan', delta.deltaX, delta.deltaY]); return true; },
    zoomRoomCameraFromNavigator: (delta) => { calls.push(['room-zoom', delta.deltaY]); return true; },
    moveRoomCameraFromNavigator: (position) => { calls.push(['room-move', position.x, position.z]); return true; },
    setRoomCameraHeadingFromNavigator: (heading) => { calls.push(['room-heading', heading]); return true; },
    setRoomOrbitLock: (enabled) => { calls.push(['orbit-lock', enabled]); return true; },
    setRoomCameraRotationLocked: (enabled) => { calls.push(['rotation-lock', enabled]); return true; },
    orbitWalkCameraFromNavigator: (delta) => { calls.push(['walk-orbit', delta.deltaX, delta.deltaY]); return true; },
    moveWalkCameraFromNavigator: (position) => { calls.push(['walk-move', position.x, position.z]); return true; },
    applyRoomInteriorCameraSettings: (settings) => { calls.push(['walk-settings', settings.movementSpeed]); return true; },
  };
  const unregister = registerCameraManager(manager);

  assert.equal(dispatchCameraCommand({ type: 'room-camera-orbit', deltaX: 8, deltaY: -4 }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-pan', deltaX: 12, deltaY: -6 }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-zoom', deltaY: 80 }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-move', position: { x: 1.5, z: 2.5 } }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-heading', heading: 1.2 }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-orbit-lock', enabled: true }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-camera-rotation-lock', enabled: true }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-walk-orbit', deltaX: 3, deltaY: 2 }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-walk-move', position: { x: 2, z: 3 } }), true);
  assert.equal(dispatchCameraCommand({ type: 'room-interior-settings', settings: { movementSpeed: 125 } }), true);

  assert.deepEqual(calls, [
    ['room-orbit', 8, -4],
    ['room-pan', 12, -6],
    ['room-zoom', 80],
    ['room-move', 1.5, 2.5],
    ['room-heading', 1.2],
    ['orbit-lock', true],
    ['rotation-lock', true],
    ['walk-orbit', 3, 2],
    ['walk-move', 2, 3],
    ['walk-settings', 125],
  ]);
  unregister();
});
