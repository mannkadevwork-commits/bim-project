const hasBoundary = (room) => {
  const boundary = room?.boundary || room?.geometry?.boundary || room?.geometry?.footprint || null;
  return Array.isArray(boundary?.outer) && boundary.outer.length >= 3;
};

const normalizeDetectedRoom = (room) => {
  const boundary = room?.boundary || room?.geometry?.boundary || room?.geometry?.footprint || null;
  return {
    ...room,
    boundary,
    levelId: room?.levelId || room?.storeyId || room?.buildingStoreyId || 'level_0',
    label: room?.label || room?.name || room?.semanticSpace?.name || 'Room',
  };
};

/** Prefer the canonical authored room registry, but never hide navigation while it is syncing. */
export function resolveRoomNavigatorData({
  canonicalRooms = [],
  detectedRooms = [],
  canonicalLevels = [],
  detectedLevels = [],
} = {}) {
  const canonical = Array.isArray(canonicalRooms) ? canonicalRooms.filter((room) => room?.id && hasBoundary(room)) : [];
  const detected = Array.isArray(detectedRooms) ? detectedRooms.filter((room) => room?.id).map(normalizeDetectedRoom).filter(hasBoundary) : [];
  const rooms = canonical.length ? canonical : detected;

  const suppliedLevels = canonicalLevels.length ? canonicalLevels : detectedLevels;
  const levels = Array.isArray(suppliedLevels) ? suppliedLevels.filter((level) => level?.id) : [];
  const knownLevelIds = new Set(levels.map((level) => String(level.id)));
  rooms.forEach((room) => {
    const id = String(room.levelId || 'level_0');
    if (!knownLevelIds.has(id)) {
      knownLevelIds.add(id);
      levels.push({ id, label: id === 'level_0' ? 'Ground floor' : id, elevationY: Number(room.floorY) || 0 });
    }
  });

  return { rooms, levels, source: canonical.length ? 'canonical' : detected.length ? 'detected-fallback' : 'empty' };
}
