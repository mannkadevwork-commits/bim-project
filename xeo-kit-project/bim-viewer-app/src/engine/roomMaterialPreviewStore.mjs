let materials = Object.create(null);
let revision = 0;
const listeners = new Set();
const emit = () => {
    revision += 1;
    const snapshot = getRoomMaterialPreviewSnapshot();
    listeners.forEach((listener) => {
        try {
            listener(snapshot);
        }
        catch (_) { }
    });
};
export function getRoomMaterialPreviewSnapshot() {
    return { revision, materials: { ...materials } };
}
export function publishRoomMaterialPreview(targetId, definition, targetType = '') {
    const id = String(targetId || '').trim();
    if (!id || !definition || typeof definition !== 'object')
        return getRoomMaterialPreviewSnapshot();
    const previous = materials[id];
    const next = {
        targetId: id,
        targetType: String(targetType || previous?.targetType || ''),
        updatedAt: Date.now(),
        definition: { ...definition },
    };
    if (previous && JSON.stringify(previous.definition) === JSON.stringify(next.definition) && previous.targetType === next.targetType) {
        return getRoomMaterialPreviewSnapshot();
    }
    materials = { ...materials, [id]: next };
    emit();
    return getRoomMaterialPreviewSnapshot();
}
export function clearRoomMaterialPreview(targetId) {
    const id = String(targetId || '').trim();
    if (!id || !materials[id])
        return getRoomMaterialPreviewSnapshot();
    const next = { ...materials };
    delete next[id];
    materials = next;
    emit();
    return getRoomMaterialPreviewSnapshot();
}
export function replaceRoomMaterialPreviewDefinitions(definitions = {}, typeLookup = {}) {
    const next = Object.create(null);
    Object.entries(definitions || {}).forEach(([targetId, definition]) => {
        if (!targetId || !definition || typeof definition !== 'object')
            return;
        const previous = materials[targetId];
        next[targetId] = {
            targetId,
            targetType: String(typeLookup[targetId] || previous?.targetType || ''),
            updatedAt: previous?.updatedAt || Date.now(),
            definition: { ...definition },
        };
    });
    materials = next;
    emit();
    return getRoomMaterialPreviewSnapshot();
}
export function subscribeRoomMaterialPreview(listener) {
    if (typeof listener !== 'function')
        return () => { };
    listeners.add(listener);
    return () => listeners.delete(listener);
}
export function resetRoomMaterialPreviewStore() {
    materials = Object.create(null);
    emit();
}
