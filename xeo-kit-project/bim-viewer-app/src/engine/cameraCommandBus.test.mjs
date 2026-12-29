import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchCameraCommand, getCameraWorkspaceSnapshot, publishCameraWorkspaceState, registerCameraManager, resetCameraWorkspaceForTests, subscribeCameraWorkspace, } from './cameraCommandBus.mjs';
test('publishes room-edit state and notifies subscribers', () => {
    resetCameraWorkspaceForTests();
    let count = 0;
    const unsubscribe = subscribeCameraWorkspace(() => { count += 1; });
    publishCameraWorkspaceState({ roomEditActive: true, insideRoom: true, roomId: 'room-1' });
    assert.deepEqual(getCameraWorkspaceSnapshot(), { roomEditActive: true, insideRoom: true, roomId: 'room-1', activePreset: 'iso' });
    assert.equal(count, 1);
    unsubscribe();
});
test('routes camera commands to the registered manager', () => {
    resetCameraWorkspaceForTests();
    const manager = { handleCameraCommand: (command) => command.preset === 'top' };
    const unregister = registerCameraManager(manager);
    assert.equal(dispatchCameraCommand({ type: 'global-preset', preset: 'top' }), true);
    unregister();
    assert.equal(dispatchCameraCommand({ type: 'global-preset', preset: 'top' }), false);
});
