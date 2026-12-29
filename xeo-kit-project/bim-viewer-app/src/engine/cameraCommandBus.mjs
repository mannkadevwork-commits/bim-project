let activeManager = null;
let snapshot = Object.freeze({ roomEditActive: false, insideRoom: false, roomId: null, activePreset: 'iso' });
const listeners = new Set();
const emit = () => {
    const next = Object.freeze({ ...snapshot });
    snapshot = next;
    listeners.forEach((listener) => {
        try {
            listener();
        }
        catch (_) { }
    });
};
export function getCameraWorkspaceSnapshot() {
    return snapshot;
}
export function subscribeCameraWorkspace(listener) {
    if (typeof listener !== 'function')
        return () => { };
    listeners.add(listener);
    return () => listeners.delete(listener);
}
export function publishCameraWorkspaceState(next = {}) {
    const roomEditActive = next.roomEditActive === true;
    const insideRoom = next.insideRoom === true || roomEditActive;
    const roomId = next.roomId == null ? null : String(next.roomId);
    const activePreset = next.activePreset || snapshot.activePreset || 'iso';
    if (snapshot.roomEditActive === roomEditActive
        && snapshot.insideRoom === insideRoom
        && snapshot.roomId === roomId
        && snapshot.activePreset === activePreset)
        return snapshot;
    snapshot = { roomEditActive, insideRoom, roomId, activePreset };
    emit();
    return snapshot;
}
export function registerCameraManager(manager) {
    activeManager = manager || null;
    publishCameraWorkspaceState({
        roomEditActive: Boolean(manager?.roomFocusEditing),
        insideRoom: Boolean(manager?.roomFocusEditing || manager?.isRoomInteriorNavigating?.()),
        roomId: manager?.activeRoom?.id || null,
    });
    return () => {
        if (activeManager !== manager)
            return;
        activeManager = null;
        publishCameraWorkspaceState({ roomEditActive: false, insideRoom: false, roomId: null });
    };
}
export function dispatchCameraCommand(command) {
    if (!activeManager || typeof activeManager.handleCameraCommand !== 'function')
        return false;
    try {
        return activeManager.handleCameraCommand(command);
    }
    catch (error) {
        console.error('[HCI Camera] Camera command failed.', error);
        return false;
    }
}
export function resetCameraWorkspaceForTests() {
    activeManager = null;
    snapshot = Object.freeze({ roomEditActive: false, insideRoom: false, roomId: null, activePreset: 'iso' });
    emit();
}
