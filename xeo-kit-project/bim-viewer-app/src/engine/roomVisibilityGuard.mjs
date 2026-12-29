const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;
const idOf = (value) => String(value ?? '').trim();
const isExplicitRoomMember = (entity, meta, identitySet) => {
    if (!identitySet || typeof identitySet.has !== 'function')
        return false;
    const ids = [
        entity?.id,
        entity?.globalId,
        entity?.GlobalId,
        meta?.id,
        meta?.globalId,
        meta?.GlobalId,
        meta?.externalId,
        meta?.attributes?.GlobalId,
        entity?._hciParametricWall?.wallId,
    ].map(idOf).filter(Boolean);
    return ids.some((id) => identitySet.has(id));
};
const isWallLike = (entity, meta) => {
    if (entity?._hciParametricWall)
        return true;
    const type = [meta?.type, meta?.ifcType, meta?.objectType, entity?.type]
        .map((value) => String(value || '').toLowerCase()).join(' ');
    return /ifcwall|ifccurtainwall|ifcstandardcasewall/.test(type);
};
export function shouldExcludeOversizedRoomWall(entity, room, meta = null, identitySet = null) {
    if (!isWallLike(entity, meta))
        return false;
    const explicitRoomMember = isExplicitRoomMember(entity, meta, identitySet);
    const aabb = Array.from(entity?.aabb || []).slice(0, 6).map(finite);
    const outer = Array.isArray(room?.boundary?.outer) ? room.boundary.outer : [];
    if (aabb.length !== 6 || aabb.some((value) => value == null) || outer.length < 3)
        return false;
    const xs = outer.map((point) => finite(point?.x)).filter((value) => value != null);
    const zs = outer.map((point) => finite(point?.z)).filter((value) => value != null);
    if (xs.length < 3 || zs.length < 3)
        return false;
    const roomMinX = Math.min(...xs);
    const roomMaxX = Math.max(...xs);
    const roomMinZ = Math.min(...zs);
    const roomMaxZ = Math.max(...zs);
    const roomSpanX = Math.max(roomMaxX - roomMinX, 0.01);
    const roomSpanZ = Math.max(roomMaxZ - roomMinZ, 0.01);
    const roomSpan = Math.max(roomSpanX, roomSpanZ);
    const objectSpanX = Math.max(aabb[3] - aabb[0], 0);
    const objectSpanZ = Math.max(aabb[5] - aabb[2], 0);
    const objectSpan = Math.max(objectSpanX, objectSpanZ);
    const objectArea = objectSpanX * objectSpanZ;
    const roomArea = roomSpanX * roomSpanZ;
    const longFacade = objectSpan > roomSpan * 1.7 + 0.65;
    const broadFacade = objectSpan > roomSpan * 1.28 + 0.45 && objectArea > roomArea * 1.45;
    const extendsAcrossNeighbouringRooms = (aabb[0] < roomMinX - roomSpanX * 0.55
        || aabb[3] > roomMaxX + roomSpanX * 0.55
        || aabb[2] < roomMinZ - roomSpanZ * 0.55
        || aabb[5] > roomMaxZ + roomSpanZ * 0.55) && objectSpan > roomSpan * 1.35 + 0.45;
    const extremeFacade = objectSpan > roomSpan * 2.6 + 1.2;
    if (explicitRoomMember)
        return extremeFacade;
    return extremeFacade || longFacade || broadFacade || extendsAcrossNeighbouringRooms;
}

export function getRoomGhostOpacity(baseOpacity = 1) {
  const value = baseOpacity == null ? NaN : Number(baseOpacity);
  const baseline = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
  return Math.min(baseline, 0.06);
}
