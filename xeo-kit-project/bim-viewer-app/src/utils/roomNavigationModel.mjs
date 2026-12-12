const finite = (value, fallback = null) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const unique = (values) => [...new Set((Array.isArray(values) ? values : [])
  .map((value) => String(value || '').trim()).filter(Boolean))];

const validBoundary = (boundary) => Array.isArray(boundary?.outer) && boundary.outer.length >= 3;

const pointInRing = (point, ring) => {
  if (!point || !Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const crosses = ((Number(a?.z) > point.z) !== (Number(b?.z) > point.z))
      && point.x < ((Number(b?.x) - Number(a?.x)) * (point.z - Number(a?.z))) / ((Number(b?.z) - Number(a?.z)) || Number.EPSILON) + Number(a?.x);
    if (crosses) inside = !inside;
  }
  return inside;
};

const pointInBoundary = (point, boundary) => validBoundary(boundary)
  && pointInRing(point, boundary.outer)
  && !(Array.isArray(boundary.holes) ? boundary.holes : []).some((hole) => pointInRing(point, hole));

const polygonCenter = (points = []) => {
  if (!Array.isArray(points) || points.length < 3) return null;
  let twiceArea = 0;
  let x = 0;
  let z = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    const cross = Number(point.x) * Number(next.z) - Number(next.x) * Number(point.z);
    twiceArea += cross;
    x += (Number(point.x) + Number(next.x)) * cross;
    z += (Number(point.z) + Number(next.z)) * cross;
  });
  if (Math.abs(twiceArea) < 1e-8) {
    return {
      x: points.reduce((sum, point) => sum + Number(point.x), 0) / points.length,
      z: points.reduce((sum, point) => sum + Number(point.z), 0) / points.length,
    };
  }
  return { x: x / (3 * twiceArea), z: z / (3 * twiceArea) };
};

export const getRoomPolygonArea = (points = []) => {
  if (!Array.isArray(points) || points.length < 3) return 0;
  const twiceArea = points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + (Number(point?.x) * Number(next?.z)) - (Number(next?.x) * Number(point?.z));
  }, 0);
  return Math.abs(twiceArea) / 2;
};

export const getRoomBoundaryArea = (boundary) => {
  const gross = getRoomPolygonArea(boundary?.outer || []);
  const holes = (Array.isArray(boundary?.holes) ? boundary.holes : [])
    .reduce((sum, ring) => sum + getRoomPolygonArea(ring), 0);
  return Math.max(0, gross - holes);
};

const getDetectedRoomAliases = (room) => unique([
  room?.id,
  room?.navigationRoomId,
  room?.stableId,
]);

const buildDetectedRoomLookup = (detectedRooms) => {
  const lookup = new Map();
  detectedRooms.forEach((room) => {
    getDetectedRoomAliases(room).forEach((id) => {
      // Keep the first canonical room for an alias. `id` is the stable room id;
      // navigationRoomId is retained as a compatibility alias for older saves.
      if (!lookup.has(id)) lookup.set(id, room);
    });
  });
  return lookup;
};

const findContainingDetectedRoom = (sketchRoom, detectedRooms) => {
  const metadata = sketchRoom?.metadata || {};
  const explicitAnchor = metadata.roomInteriorPoint || metadata.interiorPoint || metadata.anchorPoint;
  const center = polygonCenter(sketchRoom?.boundary?.outer || []);
  const anchor = explicitAnchor && Number.isFinite(Number(explicitAnchor.x)) && Number.isFinite(Number(explicitAnchor.z))
    ? { x: Number(explicitAnchor.x), z: Number(explicitAnchor.z) }
    : center;
  if (!anchor) return null;
  const candidates = detectedRooms.filter((room) => (
    room?.levelId != null
    && String(room.levelId) === String(sketchRoom.levelId)
    && room.regionKind !== 'semantic-zone'
    && validBoundary(room.boundary)
    && pointInBoundary(anchor, room.boundary)
  ));
  candidates.sort((a, b) => getRoomBoundaryArea(a.boundary) - getRoomBoundaryArea(b.boundary));
  return candidates[0] || null;
};

const resolvePhysicalRoom = ({ sketchRoom, detectedRoom, sketchById, detectedByAlias, detectedRooms }) => {
  const metadata = sketchRoom?.metadata || {};
  const parentIds = unique([
    metadata.physicalRoomSourceId,
    metadata.physicalRoomId,
    metadata.parentRoomId,
    sketchRoom?.physicalRoomId,
  ]);

  let parentSketch = null;
  let parentDetected = null;
  for (const parentId of parentIds) {
    const sketchCandidate = sketchById.get(parentId);
    if (sketchCandidate && sketchCandidate.id !== sketchRoom.id) {
      parentSketch = sketchCandidate;
      if (sketchCandidate.sourceRoomId) parentDetected = detectedByAlias.get(String(sketchCandidate.sourceRoomId)) || null;
      if (!parentDetected) parentDetected = detectedByAlias.get(parentId) || null;
      if (parentDetected || validBoundary(sketchCandidate.metadata?.physicalRoomBoundary) || validBoundary(sketchCandidate.boundary)) break;
    }
    const detectedCandidate = detectedByAlias.get(parentId);
    if (detectedCandidate && detectedCandidate.id !== detectedRoom?.id) {
      parentDetected = detectedCandidate;
      break;
    }
  }

  if (!parentDetected && !parentSketch && !detectedRoom && sketchRoom?.source === 'manual') {
    parentDetected = findContainingDetectedRoom(sketchRoom, detectedRooms);
  }

  const physicalDetected = detectedRoom || parentDetected;
  const physicalBoundary = (
    validBoundary(metadata.physicalRoomBoundary) ? metadata.physicalRoomBoundary : null
  ) || (
    validBoundary(parentSketch?.metadata?.physicalRoomBoundary) ? parentSketch.metadata.physicalRoomBoundary : null
  ) || (
    validBoundary(physicalDetected?.boundary) ? physicalDetected.boundary : null
  ) || (
    validBoundary(parentSketch?.boundary) ? parentSketch.boundary : null
  ) || sketchRoom.boundary;

  const boundaryWallGlobalIds = unique([
    ...(physicalDetected?.boundaryWallGlobalIds || []),
    ...(parentSketch?.boundaryWallGlobalIds || []),
    ...(metadata.physicalRoomBoundaryWallGlobalIds || []),
    ...(metadata.boundaryWallGlobalIds || []),
  ]);
  const elements = Array.isArray(physicalDetected?.elements) ? physicalDetected.elements : [];
  const floorY = finite(metadata.physicalRoomFloorY, finite(physicalDetected?.floorY, finite(parentSketch?.floorY, null)));
  const recommendedCeilingY = finite(metadata.physicalRoomCeilingY, finite(physicalDetected?.recommendedCeilingY, finite(parentSketch?.recommendedCeilingY, null)));
  const physicalRoomId = String(physicalDetected?.id || parentSketch?.id || metadata.physicalRoomId || detectedRoom?.id || sketchRoom.id);

  return {
    id: physicalRoomId,
    navigationRoomId: physicalDetected?.navigationRoomId || physicalDetected?.id || parentSketch?.sourceRoomId || null,
    label: physicalDetected?.label || parentSketch?.name || sketchRoom.name,
    boundary: physicalBoundary,
    boundaryWallGlobalIds,
    elements,
    semanticSpaces: physicalDetected?.semanticSpaces || [],
    semanticSpace: physicalDetected?.semanticSpace || null,
    floorY,
    recommendedCeilingY,
    regionKind: physicalDetected?.regionKind || 'physical-room',
    source: physicalDetected ? 'ifc' : (parentSketch ? 'sketch-parent' : 'logical-region'),
  };
};

/**
 * Combines all automatically detected IFC rooms with user-authored 2D regions.
 * Imported rooms are never discarded merely because an old sketch record has a
 * stale sourceRoomId. A logical region can carry a separate physical-room
 * context so room camera/visibility use the real enclosing IFC room while the
 * floor map continues to select the user's exact 2D region.
 */
export function buildRoomNavigationModel({
  detectedRooms = [],
  sketchDocument = null,
  levels = [],
  roomProperties = {},
} = {}) {
  const document = sketchDocument && typeof sketchDocument === 'object' ? sketchDocument : {};
  const sketchRooms = Array.isArray(document.rooms) ? document.rooms : [];
  const sketchWalls = Array.isArray(document.walls) ? document.walls : [];
  const detected = Array.isArray(detectedRooms) ? detectedRooms.filter((room) => room?.id) : [];
  const detectedByAlias = buildDetectedRoomLookup(detected);
  const sketchById = new Map(sketchRooms.filter((room) => room?.id).map((room) => [String(room.id), room]));
  const levelById = new Map();

  [...(Array.isArray(levels) ? levels : []), ...(Array.isArray(document.levels) ? document.levels : [])].forEach((level) => {
    if (!level?.id) return;
    const id = String(level.id);
    const existing = levelById.get(id);
    const merged = {
      ...(existing || {}),
      ...level,
      id,
      label: level.label || level.name || existing?.label || id,
      elevationY: finite(level.elevationY, finite(existing?.elevationY, 0)),
    };
    levelById.set(id, merged);
  });

  const representedSourceIds = new Set();
  const navigationRooms = [];
  const wallsById = new Map(sketchWalls.map((wall) => [String(wall.id), wall]));
  const seenNavigationIds = new Set();

  sketchRooms.forEach((sketchRoom) => {
    if (!sketchRoom?.id || !validBoundary(sketchRoom?.boundary)) return;
    const sourceRoomId = sketchRoom.sourceRoomId ? String(sketchRoom.sourceRoomId) : null;
    // A normal wall-defined or point-drawn 2D room can be linked to its host
    // IFC room by an explicit interior anchor even when the source wall IDs do
    // not match the room detector's wall list. This lets the authored polygon
    // replace the old detected map region instead of being drawn on top of it.
    const metadataSourceId = String(sketchRoom.metadata?.physicalRoomSourceId || sketchRoom.metadata?.physicalRoomId || '').trim();
    const explicitlyLinkedRoom = (sourceRoomId ? detectedByAlias.get(sourceRoomId) : null)
      || (metadataSourceId ? detectedByAlias.get(metadataSourceId) : null)
      || null;
    const canInferHost = Boolean(sketchRoom.metadata?.roomInteriorPoint)
      || ['ifc-wall-loop', 'ifc-area-region'].includes(sketchRoom.metadata?.authoringMode);
    const detectedRoom = explicitlyLinkedRoom || (canInferHost ? findContainingDetectedRoom(sketchRoom, detected) : null);
    // A split-area is different: it creates logical sub-regions inside the
    // original physical IFC room, so retain the original IFC room as a
    // separate selectable navigation target as well.
    const hasSplitSibling = sketchRooms.some((candidate) => (
      candidate?.id !== sketchRoom.id
      && candidate?.source === 'manual'
      && String(candidate?.metadata?.parentRoomId || '') === String(sketchRoom.id)
    ));
    const isSplitRegion = sketchRoom.metadata?.authoringMode === 'split-area'
      || sketchRoom.metadata?.isSplitRegion === true
      || (sketchRoom.isBoundaryOverride === true && String(sketchRoom.metadata?.parentRoomId || '') === String(sketchRoom.id))
      || hasSplitSibling;
    if (detectedRoom && !isSplitRegion) {
      getDetectedRoomAliases(detectedRoom).forEach((id) => representedSourceIds.add(id));
    }

    const physicalRoomContext = resolvePhysicalRoom({
      sketchRoom,
      detectedRoom,
      sketchById,
      detectedByAlias,
      detectedRooms: detected,
    });
    const roomLevelId = String(sketchRoom.levelId || detectedRoom?.levelId || 'level_0');
    const level = levelById.get(roomLevelId);
    const floorY = finite(detectedRoom?.floorY, finite(physicalRoomContext.floorY, finite(level?.elevationY, 0)));
    const wallIds = unique([
      ...(sketchRoom.boundaryWallIds || []),
      ...(sketchRoom.metadata?.boundaryWallIds || []),
      ...(sketchRoom.metadata?.wallIds || []),
    ]);
    const wallGlobalIds = unique([
      ...(detectedRoom?.boundaryWallGlobalIds || []),
      ...(physicalRoomContext.boundaryWallGlobalIds || []),
      ...(sketchRoom.boundaryWallGlobalIds || []),
      ...(sketchRoom.metadata?.boundaryWallGlobalIds || []),
      ...wallIds.map((id) => wallsById.get(id)?.sourceGlobalId),
    ]);
    const sketchLabel = String(sketchRoom.name || '').trim();
    const label = (sketchLabel && sketchLabel !== 'Unnamed' ? sketchLabel : '')
      || roomProperties?.[sketchRoom.id]?.name
      || roomProperties?.[sourceRoomId]?.name
      || roomProperties?.[detectedRoom?.navigationRoomId]?.name
      || sketchLabel
      || detectedRoom?.label
      || 'Unnamed room';
    const geometryAreaM2 = getRoomBoundaryArea(sketchRoom.boundary);
    const areaM2 = sketchRoom.isBoundaryOverride || sketchRoom.source === 'manual'
      ? geometryAreaM2
      : finite(detectedRoom?.areaM2, finite(sketchRoom.metadata?.areaM2, geometryAreaM2));
    const wallHeight = finite(sketchRoom.wallHeight, finite(physicalRoomContext.recommendedCeilingY, floorY + 2.8) - floorY);
    const room = {
      ...(detectedRoom || {}),
      ...sketchRoom,
      id: String(sketchRoom.id),
      sourceRoomId,
      navigationRoomId: detectedRoom?.navigationRoomId || sketchRoom.sourceRoomId || String(sketchRoom.id),
      levelId: roomLevelId,
      label,
      name: label,
      boundary: sketchRoom.boundary,
      areaM2,
      floorY,
      recommendedCeilingY: finite(detectedRoom?.recommendedCeilingY, finite(physicalRoomContext.recommendedCeilingY, floorY + Math.max(2, wallHeight))),
      boundaryWallIds: wallIds,
      boundaryWallGlobalIds: wallGlobalIds,
      elements: physicalRoomContext.elements,
      semanticSpace: physicalRoomContext.semanticSpace,
      semanticSpaces: physicalRoomContext.semanticSpaces,
      physicalRoomContext,
      cameraBoundary: physicalRoomContext.boundary,
      navigationSource: sketchRoom.source === 'manual' || isSplitRegion
        ? '2d-authored'
        : (sketchRoom.isBoundaryOverride ? 'ifc-boundary-override' : 'ifc-room-definition'),
    };
    const identity = `${room.id}:${room.levelId}`;
    if (!seenNavigationIds.has(identity)) {
      navigationRooms.push(room);
      seenNavigationIds.add(identity);
    }
  });

  detected.forEach((room) => {
    const aliases = getDetectedRoomAliases(room);
    if (aliases.some((id) => representedSourceIds.has(id))) return;
    const canonicalId = String(room.id);
    const identity = `${canonicalId}:${String(room.levelId || 'level_0')}`;
    if (seenNavigationIds.has(identity)) return;
    const properties = roomProperties?.[room.id] || roomProperties?.[room.navigationRoomId] || {};
    const label = properties.name || room.label || room.semanticSpace?.name || 'Unnamed room';
    const floorY = finite(room.floorY, finite(levelById.get(String(room.levelId))?.elevationY, 0));
    const physicalRoomContext = {
      id: canonicalId,
      navigationRoomId: room.navigationRoomId || canonicalId,
      label,
      boundary: room.boundary,
      boundaryWallGlobalIds: Array.isArray(room.boundaryWallGlobalIds) ? room.boundaryWallGlobalIds : [],
      elements: Array.isArray(room.elements) ? room.elements : [],
      semanticSpaces: Array.isArray(room.semanticSpaces) ? room.semanticSpaces : [],
      semanticSpace: room.semanticSpace || null,
      floorY,
      recommendedCeilingY: finite(room.recommendedCeilingY, floorY + 2.8),
      regionKind: room.regionKind || 'physical-room',
      source: 'ifc',
    };
    navigationRooms.push({
      ...room,
      navigationRoomId: room.navigationRoomId || canonicalId,
      label,
      name: label,
      areaM2: finite(room.areaM2, getRoomBoundaryArea(room.boundary)),
      floorY,
      navigationSource: 'ifc-detected',
      physicalRoomContext,
      cameraBoundary: room.boundary,
    });
    aliases.forEach((id) => representedSourceIds.add(id));
    seenNavigationIds.add(identity);
  });

  navigationRooms.sort((a, b) => {
    const levelA = finite(levelById.get(String(a.levelId))?.elevationY, finite(a.floorY, 0));
    const levelB = finite(levelById.get(String(b.levelId))?.elevationY, finite(b.floorY, 0));
    return levelA - levelB || String(a.label).localeCompare(String(b.label));
  });

  return { rooms: navigationRooms, levels: [...levelById.values()] };
}
