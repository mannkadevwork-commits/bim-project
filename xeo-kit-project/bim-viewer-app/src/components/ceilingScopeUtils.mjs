/**
 * Immutable helpers for applying generated ceilings at room/floor scope.
 * Each target is built independently from its own room boundary and identity.
 */
export function roomIdentityKeys(room) {
  return new Set([room?.id, room?.navigationRoomId].filter(Boolean).map(String));
}

function ceilingMatchesAnyRoom(ceiling, targetRooms, allRooms) {
  const ceilingRoomId = ceiling?.roomId == null ? '' : String(ceiling.roomId);
  const ceilingNavigationId = ceiling?.navigationRoomId == null ? '' : String(ceiling.navigationRoomId);
  const targetIds = new Set(targetRooms.map((room) => String(room.id || room.navigationRoomId || '')).filter(Boolean));
  const allCanonicalIds = new Set(allRooms.map((room) => String(room.id || '')).filter(Boolean));

  // A canonical roomId always wins. In particular, two authored 2D rooms may
  // share one IFC navigationRoomId; that shared alias must never cause one
  // authored room's ceiling to replace its neighbour's ceiling.
  if (ceilingRoomId && allCanonicalIds.has(ceilingRoomId)) return targetIds.has(ceilingRoomId);
  if (ceilingRoomId && targetIds.has(ceilingRoomId)) return true;

  // Older ceilings may be keyed by the original IFC host ID. Once that host is
  // replaced by an authored room, remove the stale host ceiling when applying
  // the authored room. Do not use this fallback for another known authored ID.
  const aliases = new Set([ceilingRoomId, ceilingNavigationId].filter(Boolean));
  return targetRooms.some((room) => {
    const navigationId = room?.navigationRoomId == null ? '' : String(room.navigationRoomId);
    return (navigationId && aliases.has(navigationId))
      || (!ceilingRoomId && String(room?.id || '') === ceilingNavigationId);
  });
}

export function mergeRoomScopedCeilings(existingCeilings, targetRooms, buildDesign, allRoomDefinitions = targetRooms) {
  const existing = Array.isArray(existingCeilings) ? existingCeilings : [];
  const rooms = Array.isArray(targetRooms) ? targetRooms.filter(Boolean) : [];
  const allRooms = Array.isArray(allRoomDefinitions) ? allRoomDefinitions.filter(Boolean) : rooms;
  if (!rooms.length) throw new Error('Choose at least one room before applying a ceiling.');
  if (typeof buildDesign !== 'function') throw new TypeError('A room-specific ceiling builder is required.');

  const targetIds = new Set();
  for (const room of rooms) {
    const key = String(room.id || room.navigationRoomId || '');
    if (!key) throw new Error('A target room is missing its stable identity.');
    if (targetIds.has(key)) throw new Error(`Duplicate ceiling target detected for ${key}.`);
    targetIds.add(key);
  }

  // Build every target before returning any update. If one boundary is invalid,
  // the caller receives an error and the existing project state remains intact.
  const created = rooms.map((room) => {
    const design = buildDesign(room);
    if (!design?.id || !design?.roomId) {
      throw new Error(`The ceiling builder returned an invalid design for ${room.label || room.id}.`);
    }
    return { ...design, visible: true };
  });

  const designIds = created.map((design) => String(design.id));
  if (new Set(designIds).size !== designIds.length) {
    throw new Error('The generated ceilings do not have unique IDs. No changes were applied.');
  }

  const retained = existing.filter((ceiling) => !ceilingMatchesAnyRoom(ceiling, rooms, allRooms));
  return {
    ceilings: [...retained, ...created],
    created,
  };
}

/**
 * Merge user-authored 2D room definitions into the IFC ceiling-analysis rooms.
 * Authored boundaries are authoritative for the ceiling footprint. When an
 * authored region points at an IFC host (sourceRoomId/navigationRoomId or
 * physicalRoomContext), the stale detected polygon is removed from this list
 * so floor-scope ceiling creation cannot also create a duplicate rectangle.
 */
export function mergeAuthoredRoomDefinitions(detectedRooms, authoredRooms) {
  const detected = Array.isArray(detectedRooms) ? detectedRooms.filter(Boolean) : [];
  const authored = (Array.isArray(authoredRooms) ? authoredRooms : []).filter((room) => (
    room?.id
    && Array.isArray(room?.boundary?.outer)
    && room.boundary.outer.length >= 3
    && ['ifc-wall-loop', 'ifc-area-region'].includes(room?.metadata?.authoringMode)
  ));

  if (!authored.length) return detected;

  const supersededAliases = new Set();
  authored.forEach((room) => {
    const physical = room.physicalRoomContext || {};
    [
      room.sourceRoomId,
      room.navigationRoomId,
      room.metadata?.physicalRoomSourceId,
      room.metadata?.physicalRoomId,
      physical.id,
      physical.navigationRoomId,
    ].filter(Boolean).forEach((id) => supersededAliases.add(String(id)));
  });

  const remainingDetected = detected.filter((room) => {
    const aliases = [room.id, room.navigationRoomId, room.stableId].filter(Boolean).map(String);
    return !aliases.some((id) => supersededAliases.has(id));
  });

  const normalizedAuthored = authored.map((room) => {
    const physical = room.physicalRoomContext || {};
    const floorY = Number.isFinite(Number(room.floorY))
      ? Number(room.floorY)
      : Number.isFinite(Number(physical.floorY)) ? Number(physical.floorY) : 0;
    const recommendedCeilingY = Number.isFinite(Number(room.recommendedCeilingY))
      ? Number(room.recommendedCeilingY)
      : Number.isFinite(Number(physical.recommendedCeilingY))
        ? Number(physical.recommendedCeilingY)
        : floorY + 2.7;
    return {
      ...physical,
      ...room,
      id: String(room.id),
      navigationRoomId: String(room.navigationRoomId || room.sourceRoomId || physical.navigationRoomId || physical.id || room.id),
      levelId: String(room.levelId || physical.levelId || 'level_0'),
      label: String(room.name || room.label || 'Unnamed room'),
      name: String(room.name || room.label || 'Unnamed room'),
      // This is the critical hand-off: do not use physicalRoomContext.boundary
      // here. The ceiling must follow the polygon the user defined in 2D.
      boundary: room.boundary,
      areaM2: Number.isFinite(Number(room.areaM2)) ? Number(room.areaM2) : undefined,
      floorY,
      recommendedCeilingY,
      regionKind: 'physical-room',
      boundarySource: room.metadata?.authoringMode === 'ifc-wall-loop'
        ? '2d-authored-wall-selection'
        : '2d-authored-region',
      boundaryConfidence: Number.isFinite(Number(room.boundaryConfidence)) ? Number(room.boundaryConfidence) : 1,
      // The outline has already passed validateRoomBoundary in the 2D editor.
      validation: room.validation || { selfIntersection: false, overlapsOtherRooms: false },
      source: '2d-authored',
    };
  });

  return [...remainingDetected, ...normalizedAuthored];
}
