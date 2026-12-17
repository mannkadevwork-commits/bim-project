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


const pointOnSegmentInclusive = (point, a, b, tolerance = 0.015) => {
  const dx = Number(b?.x) - Number(a?.x);
  const dz = Number(b?.z) - Number(a?.z);
  const length2 = dx * dx + dz * dz;
  const t = length2 > 1e-12
    ? Math.max(0, Math.min(1, ((point.x - Number(a.x)) * dx + (point.z - Number(a.z)) * dz) / length2))
    : 0;
  return Math.hypot(point.x - (Number(a.x) + dx * t), point.z - (Number(a.z) + dz * t)) <= tolerance;
};

const pointInRingInclusive = (point, ring) => (
  pointInRing(point, ring)
  || (Array.isArray(ring) && ring.some((a, index) => pointOnSegmentInclusive(point, a, ring[(index + 1) % ring.length])))
);

const getPolygonInteriorSamples = (ring) => {
  if (!Array.isArray(ring) || ring.length < 3) return [];
  const xs = ring.map((point) => Number(point.x));
  const zs = ring.map((point) => Number(point.z));
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minZ = Math.min(...zs); const maxZ = Math.max(...zs);
  const samples = [];
  const nx = 24;
  const ny = 24;
  for (let ix = 0; ix < nx; ix += 1) {
    for (let iz = 0; iz < ny; iz += 1) {
      const point = {
        x: minX + ((ix + 0.5) / nx) * (maxX - minX),
        z: minZ + ((iz + 0.5) / ny) * (maxZ - minZ),
      };
      if (pointInRing(point, ring)) samples.push(point);
    }
  }
  const center = polygonCenter(ring);
  if (center && pointInRing(center, ring)) samples.push(center);
  // Inset each vertex toward the polygon centre. This keeps narrow triangles
  // and small rooms represented even when a regular grid misses their area.
  if (center) {
    ring.forEach((vertex) => {
      const point = {
        x: Number(vertex.x) * 0.82 + center.x * 0.18,
        z: Number(vertex.z) * 0.82 + center.z * 0.18,
      };
      if (pointInRing(point, ring)) samples.push(point);
    });
  }
  return samples;
};

export const getRoomPolygonCoverageRatio = (subjectRing, containerRing) => {
  const samples = getPolygonInteriorSamples(subjectRing);
  if (!samples.length || !Array.isArray(containerRing) || containerRing.length < 3) return 0;
  const contained = samples.reduce((count, point) => (
    count + (pointInRingInclusive(point, containerRing) ? 1 : 0)
  ), 0);
  return contained / samples.length;
};

/**
 * Returns IFC room IDs which are superseded by a saved 2D room definition.
 * Exact source aliases are preferred; geometric coverage also removes stale
 * triangulated/fragmented detector regions fully contained in the authored
 * outline. Split-area children deliberately retain their physical parent.
 */
export const getSupersededDetectedRoomIds = (detectedRooms = [], authoredRooms = []) => {
  const detected = Array.isArray(detectedRooms) ? detectedRooms.filter(Boolean) : [];
  const authored = (Array.isArray(authoredRooms) ? authoredRooms : []).filter((room) => (
    room?.id
    && validBoundary(room.boundary)
    && room?.metadata?.authoringMode !== 'split-area'
    && room?.metadata?.isSplitRegion !== true
    && String(room?.metadata?.parentRoomId || '') !== String(room.id)
    && (
      room?.metadata?.authoringMode === 'ifc-wall-loop'
      || room?.metadata?.authoringMode === 'ifc-area-region'
      || room?.metadata?.authoringMode === 'ifc-boundary-edit'
      || room?.isBoundaryOverride === true
      || room?.navigationSource === 'ifc-boundary-override'
    )
  ));
  const superseded = new Set();

  authored.forEach((room) => {
    const metadata = room.metadata || {};
    // `navigationRoomId` may be inferred from the nearest containing room
    // for display/camera context. It is not necessarily a request to replace
    // that entire host (for example, a small room region inside an open plan).
    // Only durable source links and explicit physical-room metadata are hard
    // replacement aliases; all inferred matches go through polygon coverage.
    const authoringMode = metadata.authoringMode;
    const hasExplicitWallLoopHost = authoringMode === 'ifc-wall-loop'
      || authoringMode === 'ifc-boundary-edit'
      || room.isBoundaryOverride === true
      || room.navigationSource === 'ifc-boundary-override';
    const explicitAliases = unique([
      room.sourceRoomId,
      hasExplicitWallLoopHost ? metadata.physicalRoomSourceId : null,
      hasExplicitWallLoopHost ? metadata.physicalRoomId : null,
      room.navigationSource === 'ifc-boundary-override' ? room.navigationRoomId : null,
    ]);
    explicitAliases.forEach((id) => superseded.add(id));

    detected.forEach((candidate) => {
      if (String(candidate.levelId || 'level_0') !== String(room.levelId || 'level_0')) return;
      if (!validBoundary(candidate.boundary)) return;
      const aliases = getDetectedRoomAliases(candidate);
      if (aliases.some((id) => explicitAliases.includes(id))) {
        aliases.forEach((id) => superseded.add(id));
        return;
      }

      const authoredRing = room.boundary.outer;
      const detectedRing = candidate.boundary.outer;
      const detectorInsideAuthored = getRoomPolygonCoverageRatio(detectedRing, authoredRing);
      const authoredInsideDetector = getRoomPolygonCoverageRatio(authoredRing, detectedRing);
      const detectedArea = getRoomPolygonArea(detectedRing);
      const authoredArea = getRoomPolygonArea(authoredRing);
      const relativeArea = Math.min(detectedArea, authoredArea) / Math.max(0.001, Math.max(detectedArea, authoredArea));
      // Remove detector fragments contained by the authored outline (this is
      // the common old-triangle case). If the detector is a larger host room,
      // remove it only when the new outline is a near-complete replacement,
      // not when the user has authored a small sub-room inside an open-plan area.
      const detectorIsFragment = detectorInsideAuthored >= 0.72;
      const authoredReplacesWholeHost = authoredInsideDetector >= 0.90 && relativeArea >= 0.55;
      const nearIdenticalOutlines = detectorInsideAuthored >= 0.72
        && authoredInsideDetector >= 0.72
        && relativeArea >= 0.55;
      if (detectorIsFragment || authoredReplacesWholeHost || nearIdenticalOutlines) {
        aliases.forEach((id) => superseded.add(id));
      }
    });
  });
  return superseded;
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
  // Semantic-zone entries are geodesic/Voronoi labels inside an open wall face,
  // not closed physical rooms. Keep them out of the canonical room registry so
  // they cannot create triangular floor-map targets or partial ceilings.
  const detected = Array.isArray(detectedRooms)
    ? detectedRooms.filter((room) => room?.id && room.regionKind !== 'semantic-zone')
    : [];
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
      || ['ifc-wall-loop', 'ifc-area-region', 'ifc-boundary-edit'].includes(sketchRoom.metadata?.authoringMode);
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
    const shouldReplaceDetectedRoom = Boolean(detectedRoom && !isSplitRegion && (
      // An explicit edit of an imported room is a replacement operation even
      // when the user moves the boundary enough to change its area materially.
      // New child regions remain separate because they are not marked as a
      // boundary override linked to the same imported room.
      ((sketchRoom.isBoundaryOverride === true || sketchRoom.metadata?.authoringMode === 'ifc-boundary-edit') && Boolean(explicitlyLinkedRoom))
      || (sketchRoom.metadata?.authoringMode === 'ifc-wall-loop' && Boolean(explicitlyLinkedRoom))
      || (() => {
        const detectedRing = detectedRoom?.boundary?.outer || [];
        const authoredRing = sketchRoom?.boundary?.outer || [];
        if (detectedRing.length < 3 || authoredRing.length < 3) return false;
        const detectedInsideAuthored = getRoomPolygonCoverageRatio(detectedRing, authoredRing);
        const authoredInsideDetected = getRoomPolygonCoverageRatio(authoredRing, detectedRing);
        const detectedArea = getRoomPolygonArea(detectedRing);
        const authoredArea = getRoomPolygonArea(authoredRing);
        const relativeArea = Math.min(detectedArea, authoredArea) / Math.max(0.001, Math.max(detectedArea, authoredArea));
        // An area-region link is physical context; only a near-complete
        // correction replaces its host. Wall-loop selection explicitly defines
        // a physical room from its bounding wall run and can replace the host.
        return detectedInsideAuthored >= 0.72
          || (authoredInsideDetected >= 0.90 && relativeArea >= 0.55);
      })()
    ));
    if (shouldReplaceDetectedRoom) {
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

  const authoredForReplacement = navigationRooms.filter((room) => (
    room?.navigationSource === '2d-authored'
    || room?.navigationSource === 'ifc-boundary-override'
    || room?.metadata?.authoringMode === 'ifc-wall-loop'
    || room?.metadata?.authoringMode === 'ifc-area-region'
    || room?.metadata?.authoringMode === 'ifc-boundary-edit'
  ));
  getSupersededDetectedRoomIds(detected, authoredForReplacement)
    .forEach((id) => representedSourceIds.add(id));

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
