const asArray = (value) => Array.isArray(value) ? value : [];
const asId = (value) => String(value?.globalId || value?.GlobalId || value?.guid || value?.id || value?.expressID || value?.expressId || value || '').trim();
const typeOf = (value) => String(value?.type || value?.ifcType || value?.elementType || value?.category || value?.kind || '').toLowerCase();
const unique = (values) => [...new Set(values.map(asId).filter(Boolean))];
const collectElementIds = (elements, expression) => asArray(elements)
    .filter((element) => expression.test(typeOf(element)))
    .map(asId)
    .filter(Boolean);
const getRoomWallIds = (room) => unique([
    ...asArray(room?.boundaryWallGlobalIds),
    ...asArray(room?.physicalRoomContext?.boundaryWallGlobalIds),
    ...asArray(room?.boundaryWallIds),
    ...collectElementIds(room?.elements, /ifcwall|wall|curtainwall/),
    ...collectElementIds(room?.physicalRoomContext?.elements, /ifcwall|wall|curtainwall/),
]);
const getRoomFloorIds = (room) => unique([
    room?.floorGlobalId,
    room?.floorId,
    room?.slabGlobalId,
    room?.slabId,
    ...asArray(room?.floorGlobalIds),
    ...asArray(room?.slabGlobalIds),
    ...asArray(room?.floorElementIds),
    ...collectElementIds(room?.elements, /ifcslab|floor|covering/),
    ...collectElementIds(room?.physicalRoomContext?.elements, /ifcslab|floor|covering/),
]);
const previewDefinition = (entry, surface = 'interior') => {
    const definition = entry?.definition || entry;
    if (!definition || typeof definition !== 'object')
        return null;
    if (definition.surfaces && typeof definition.surfaces === 'object') {
        return definition.surfaces[surface] || definition.surfaces.interior || definition.surfaces.exterior || definition;
    }
    return definition;
};
const latestOfType = (entries, expression) => entries
    .filter((entry) => expression.test(String(entry?.targetType || '').toLowerCase()))
    .sort((left, right) => Number(right?.updatedAt || 0) - Number(left?.updatedAt || 0))[0] || null;
const firstMatching = (ids, materials) => ids
    .map((id) => materials?.[id])
    .find(Boolean) || null;
export function resolveRoomMiniPreviewMaterials(room, snapshot = {}) {
    const materials = snapshot?.materials && typeof snapshot.materials === 'object' ? snapshot.materials : snapshot;
    const entries = Object.values(materials || {}).filter(Boolean);
    const wallIds = getRoomWallIds(room);
    const floorIds = getRoomFloorIds(room);
    const exactFloor = firstMatching(floorIds, materials);
    const exactWall = firstMatching(wallIds, materials);
    const floorEntry = exactFloor || latestOfType(entries, /ifcslab|floor|covering/)
        || entries.filter((entry) => entry?.definition?.floorTileSettings || entry?.definition?.tilePatternTextureSrc)
            .sort((left, right) => Number(right?.updatedAt || 0) - Number(left?.updatedAt || 0))[0]
        || null;
    const wallFallback = exactWall || latestOfType(entries, /ifcwall|curtainwall|wall/);
    const walls = Object.fromEntries(wallIds.map((id) => [id, previewDefinition(materials?.[id])]).filter(([, definition]) => definition));
    const resolvedWallDefinitions = Object.keys(walls).length
        ? walls
        : (wallFallback ? { fallback: previewDefinition(wallFallback) } : {});
    return {
        floor: floorEntry ? previewDefinition(floorEntry, 'interior') : null,
        floorTargetId: floorEntry?.targetId || floorIds[0] || null,
        walls: resolvedWallDefinitions,
        wallTargetIds: wallIds,
        defaultWall: wallFallback ? previewDefinition(wallFallback, 'interior') : null,
    };
}
export function resolveMiniPreviewTextureSource(definition, surface = 'floor') {
    if (!definition || typeof definition !== 'object')
        return null;
    const floorSettings = definition.floorTileSettings || definition;
    const sourceTexture = definition.sourceTextureSrc
        || definition.texture?.sourceSrc
        || definition.texture?.src
        || definition.textureSrc
        || null;
    const patternTexture = definition.tilePatternTextureSrc || floorSettings.tilePatternTextureSrc || null;
    const patternSource = definition.tilePatternSourceTextureSrc || floorSettings.tilePatternSourceTextureSrc || null;
    const layoutKey = definition.tilePatternLayoutKey || floorSettings.tilePatternLayoutKey || null;
    if (surface === 'floor' && patternTexture && patternSource && patternSource === sourceTexture && layoutKey)
        return patternTexture;
    return sourceTexture;
}
