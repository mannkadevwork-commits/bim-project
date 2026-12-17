/**
 * Versioned 2D sketch document for HCI floor-plan authoring.
 * Coordinates use the existing HCI horizontal X/Z scene plane and metres.
 * The sketch document is intentionally separate from the IFC detector output:
 * detected rooms seed editable records, while user edits remain persistent.
 */
export const SKETCH_DOCUMENT_SCHEMA_VERSION = 1;
export const SKETCH_COORDINATE_SYSTEM = 'hci-y-up-xz-horizontal';
export const MAX_SKETCH_ROOMS = 2000;
export const MAX_SKETCH_WALLS = 10000;
export const MAX_SKETCH_OPENINGS = 5000;
export const MAX_RING_POINTS = 10000;

const finite = (value) => Number.isFinite(Number(value));
const safeText = (value, maxLength, fallback = '') => (
  typeof value === 'string' ? value.trim().slice(0, maxLength) : fallback
);

function normalizeDisplayStyle(style) {
  if (!style || typeof style !== 'object') return null;
  const diffuse = Array.isArray(style.diffuse) && style.diffuse.length >= 3
    ? style.diffuse.slice(0, 3).map((value) => Math.max(0, Math.min(1, Number.isFinite(Number(value)) ? Number(value) : 0.74)))
    : null;
  if (!diffuse) return null;
  return { diffuse, alpha: Number.isFinite(Number(style.alpha)) ? Math.max(0.2, Math.min(1, Number(style.alpha))) : 1, source: style.source === 'ifc-style' ? 'ifc-style' : 'neutral-fallback' };
}

export function createSketchId(prefix = 'sketch') {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `${prefix}_${uuid}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createEmptySketchDocument() {
  return {
    schemaVersion: SKETCH_DOCUMENT_SCHEMA_VERSION,
    coordinateSystem: SKETCH_COORDINATE_SYSTEM,
    units: 'metre',
    revision: 0,
    levels: [],
    walls: [],
    openings: [],
    rooms: [],
    updatedAt: null,
  };
}

export function normalizeRing(points) {
  if (!Array.isArray(points)) return [];
  return points.slice(0, MAX_RING_POINTS).map((point) => ({
    x: Number(point?.x),
    z: Number(point?.z),
  })).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));
}

function normalizeBoundary(boundary) {
  const outer = normalizeRing(boundary?.outer);
  const holes = Array.isArray(boundary?.holes)
    ? boundary.holes.slice(0, 100).map(normalizeRing).filter((ring) => ring.length >= 3)
    : [];
  return { outer, holes };
}

function deriveLegacyArcFrame(start, end, radiusValue, sweepValue) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const chord = Math.hypot(dx, dz);
  const radius = Number(radiusValue);
  const sweep = Number(sweepValue);
  if (!Number.isFinite(radius) || !Number.isFinite(sweep) || radius <= 0 || chord < 1e-6 || chord > (radius * 2) + 1e-5) return null;
  const safeRadius = Math.max(radius, chord / 2);
  const midpoint = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
  const offset = Math.sqrt(Math.max(0, safeRadius * safeRadius - (chord * chord / 4)));
  const normal = { x: -dz / chord, z: dx / chord };
  const candidates = [1, -1].map((sign) => {
    const center = { x: midpoint.x + normal.x * offset * sign, z: midpoint.z + normal.z * offset * sign };
    const startAngle = Math.atan2(start.z - center.z, start.x - center.x);
    const endAngle = Math.atan2(end.z - center.z, end.x - center.x);
    const positive = ((endAngle - startAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const resolvedSweep = sweep < 0 ? positive - Math.PI * 2 : positive;
    return { center, startAngle, sweepRadians: Math.abs(resolvedSweep) < 1e-6 ? (sweep < 0 ? -Math.PI * 2 : Math.PI * 2) : resolvedSweep };
  });
  candidates.sort((a, b) => Math.abs(Math.abs(a.sweepRadians) - Math.abs(sweep)) - Math.abs(Math.abs(b.sweepRadians) - Math.abs(sweep)));
  return { ...candidates[0], radius: safeRadius };
}

function normalizeWall(wall) {
  if (!wall || typeof wall !== 'object') return null;
  let kind = wall.kind === 'arc' ? 'arc' : 'line';
  const start = { x: Number(wall.start?.x), z: Number(wall.start?.z) };
  const end = { x: Number(wall.end?.x), z: Number(wall.end?.z) };
  if (!wall.id || !Number.isFinite(start.x) || !Number.isFinite(start.z) || !Number.isFinite(end.x) || !Number.isFinite(end.z)) return null;
  const thickness = Number(wall.thickness);
  const height = Number(wall.height);
  const base = {
    id: String(wall.id).slice(0, 128),
    levelId: safeText(wall.levelId, 128, 'level_0'),
    kind,
    start,
    end,
    thickness: Number.isFinite(thickness) && thickness > 0 ? Math.min(thickness, 5) : 0.15,
    height: Number.isFinite(height) && height > 0 ? Math.min(height, 100) : 3,
    baseY: Number.isFinite(Number(wall.baseY)) ? Number(wall.baseY) : 0,
    wallType: ['interior', 'exterior', 'partition', 'structural', 'custom'].includes(wall.wallType) ? wall.wallType : 'interior',
    isRoomBounding: wall.isRoomBounding !== false,
    source: wall.source === 'ifc' ? 'ifc' : 'manual',
    sourceGlobalId: safeText(wall.sourceGlobalId, 128) || null,
    sourceExpressId: Number.isSafeInteger(Number(wall.sourceExpressId)) ? Number(wall.sourceExpressId) : null,
    sourceName: safeText(wall.sourceName, 160) || null,
    sourceIfcType: safeText(wall.sourceIfcType, 80) || null,
    adopted: wall.adopted === true,
    geometryEdited: wall.geometryEdited === true,
    deleted: wall.deleted === true,
    locked: wall.locked === true,
    visible: wall.visible !== false,
    adoptionMethod: safeText(wall.adoptionMethod, 80) || null,
    displayStyle: normalizeDisplayStyle(wall.displayStyle),
    revision: Math.max(1, Math.floor(Number(wall.revision) || 1)),
  };
  if (kind === 'arc') {
    let radius = Number(wall.radius);
    let sweep = Number(wall.sweepRadians);
    let center = { x: Number(wall.center?.x), z: Number(wall.center?.z) };
    let startAngle = Number(wall.startAngle);
    // Schema-v1 arc walls created before parametric authoring stored only the
    // endpoints, radius and sweep. Reconstruct their circle frame on load so
    // existing saved projects are not silently stripped of their arc walls.
    if (![center.x, center.z, startAngle].every(Number.isFinite) && Number.isFinite(radius) && Number.isFinite(sweep)) {
      const legacy = deriveLegacyArcFrame(start, end, radius, sweep);
      if (legacy) ({ center, startAngle, sweepRadians: sweep, radius } = legacy);
      else kind = 'line'; // Preserve the segment if old arc metadata is unusable.
    }
    if (kind === 'arc') {
      if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(sweep) || Math.abs(sweep) < 1e-6 ||
          !Number.isFinite(center.x) || !Number.isFinite(center.z) || !Number.isFinite(startAngle)) return null;
      base.kind = 'arc';
      base.radius = Math.min(radius, 10000);
      base.sweepRadians = Math.max(-Math.PI * 2, Math.min(Math.PI * 2, sweep));
      base.center = center;
      base.startAngle = startAngle;
    } else {
      base.kind = 'line';
      base.legacyArcFallback = true;
    }
  }
  return base;
}

function normalizeOpening(opening) {
  if (!opening || typeof opening !== 'object' || !opening.id || !opening.hostWallId) return null;
  const kind = ['door', 'window', 'opening'].includes(opening.kind) ? opening.kind : 'opening';
  const offset = Number(opening.offset);
  const width = Number(opening.width);
  const height = Number(opening.height);
  const sillHeight = Number(opening.sillHeight);
  if (![offset, width, height].every(Number.isFinite) || offset < 0 || width <= 0 || height <= 0) return null;
  return {
    id: String(opening.id).slice(0, 128),
    kind,
    hostWallId: String(opening.hostWallId).slice(0, 128),
    offset,
    width: Math.min(width, 100),
    height: Math.min(height, 100),
    sillHeight: Number.isFinite(sillHeight) && sillHeight >= 0 ? sillHeight : 0,
    source: opening.source === 'ifc' ? 'ifc' : 'manual',
    sourceGlobalId: safeText(opening.sourceGlobalId, 128) || null,
    revision: Math.max(1, Math.floor(Number(opening.revision) || 1)),
  };
}

function normalizeRoom(room) {
  if (!room || typeof room !== 'object' || !room.id) return null;
  const boundary = normalizeBoundary(room.boundary);
  if (boundary.outer.length < 3) return null;
  const source = room.source === 'manual' ? 'manual' : 'ifc-detected';
  return {
    id: String(room.id).slice(0, 128),
    sourceRoomId: safeText(room.sourceRoomId, 256) || null,
    levelId: safeText(room.levelId, 128, 'level_0'),
    source,
    name: safeText(room.name, 120, source === 'manual' ? 'New Room' : 'Unnamed'),
    type: safeText(room.type, 48, 'customized'),
    boundary,
    boundaryWallIds: Array.isArray(room.boundaryWallIds) ? [...new Set(room.boundaryWallIds.map((id) => String(id || '').trim()).filter(Boolean))] : [],
    boundaryWallGlobalIds: Array.isArray(room.boundaryWallGlobalIds) ? [...new Set(room.boundaryWallGlobalIds.map((id) => String(id || '').trim()).filter(Boolean))] : [],
    isBoundaryOverride: room.isBoundaryOverride === true || source === 'manual',
    // Manual rooms can optionally author lightweight 3D floor/wall geometry.
    // Detected IFC rooms never generate duplicate geometry by default.
    generateGeometry: room.generateGeometry === true,
    wallHeight: Number.isFinite(Number(room.wallHeight)) ? Math.max(0.5, Math.min(20, Number(room.wallHeight))) : 3,
    wallThickness: Number.isFinite(Number(room.wallThickness)) ? Math.max(0.05, Math.min(1, Number(room.wallThickness))) : 0.15,
    floorThickness: Number.isFinite(Number(room.floorThickness)) ? Math.max(0.02, Math.min(0.5, Number(room.floorThickness))) : 0.12,
    geometryMode: room.geometryMode === 'floor-only' ? 'floor-only' : 'floor-and-walls',
    displayStyle: normalizeDisplayStyle(room.displayStyle),
    revision: Math.max(1, Math.floor(Number(room.revision) || 1)),
    ...(room.metadata && typeof room.metadata === 'object' ? { metadata: room.metadata } : {}),
  };
}

export function normalizeSketchDocument(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : createEmptySketchDocument();
  const levels = (Array.isArray(source.levels) ? source.levels : []).slice(0, 100).map((level) => ({
    id: safeText(level?.id, 128),
    label: safeText(level?.label, 120, 'Floor'),
    elevationY: finite(level?.elevationY) ? Number(level.elevationY) : 0,
    source: level?.source === 'ifc' ? 'ifc' : 'manual',
  })).filter((level) => level.id);
  const walls = (Array.isArray(source.walls) ? source.walls : []).slice(0, MAX_SKETCH_WALLS).map(normalizeWall).filter(Boolean);
  const wallIds = new Set(walls.map((wall) => wall.id));
  const openings = (Array.isArray(source.openings) ? source.openings : []).slice(0, MAX_SKETCH_OPENINGS)
    .map(normalizeOpening).filter((opening) => opening && wallIds.has(opening.hostWallId));
  const rooms = (Array.isArray(source.rooms) ? source.rooms : []).slice(0, MAX_SKETCH_ROOMS).map(normalizeRoom).filter(Boolean);
  const seenRoomIds = new Set();
  const uniqueRooms = rooms.filter((room) => {
    if (seenRoomIds.has(room.id)) return false;
    seenRoomIds.add(room.id);
    return true;
  });
  return {
    schemaVersion: SKETCH_DOCUMENT_SCHEMA_VERSION,
    coordinateSystem: SKETCH_COORDINATE_SYSTEM,
    units: 'metre',
    revision: Math.max(0, Math.floor(Number(source.revision) || 0)),
    levels,
    walls,
    openings,
    rooms: uniqueRooms,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : null,
  };
}


function findSimilarDetectedRoom(existingRooms, detectedRoom, claimedIds) {
  const targetBoundary = normalizeBoundary(detectedRoom.boundary);
  const targetArea = polygonArea(targetBoundary.outer);
  if (targetArea <= 0) return null;
  const targetCenter = getPolygonCentroid(targetBoundary.outer);
  let best = null;

  existingRooms.forEach((candidate) => {
    if (candidate.source !== 'ifc-detected' || claimedIds.has(candidate.id)) return;
    if (candidate.levelId !== String(detectedRoom.levelId)) return;
    const candidateArea = polygonArea(candidate.boundary.outer);
    if (candidateArea <= 0) return;
    const areaRatio = Math.min(candidateArea, targetArea) / Math.max(candidateArea, targetArea);
    if (areaRatio < 0.6) return;
    const center = getPolygonCentroid(candidate.boundary.outer);
    const distance = Math.hypot(center.x - targetCenter.x, center.z - targetCenter.z);
    const maxDistance = Math.max(0.35, Math.min(1.25, Math.sqrt(Math.max(candidateArea, targetArea)) * 0.18));
    if (distance > maxDistance) return;
    const score = distance / maxDistance + (1 - areaRatio) * 0.8;
    if (!best || score < best.score) best = { room: candidate, score };
  });
  return best?.room || null;
}

export function createSketchDocumentFromDetectedRooms(detectedRooms, levels, existingDocument, roomProperties = {}) {
  const current = normalizeSketchDocument(existingDocument);
  const currentBySource = new Map(
    current.rooms.filter((room) => room.sourceRoomId).map((room) => [room.sourceRoomId, room]),
  );
  const currentIds = new Set(current.rooms.map((room) => room.id));
  const claimedRoomIds = new Set();
  const detected = (Array.isArray(detectedRooms) ? detectedRooms : []).filter((room) => (
    room?.id && room?.levelId && room.regionKind !== 'semantic-zone'
    && Array.isArray(room.boundary?.outer) && room.boundary.outer.length >= 3
  ));
  const nextRooms = [...current.rooms];

  detected.forEach((room) => {
    const sourceRoomId = String(room.id);
    const existing = currentBySource.get(sourceRoomId) || findSimilarDetectedRoom(current.rooms, room, claimedRoomIds);
    if (existing) {
      claimedRoomIds.add(existing.id);
      const properties = roomProperties?.[sourceRoomId] || {};
      const index = nextRooms.findIndex((item) => item.id === existing.id);
      const fallbackName = safeText(room.label, 120, 'Unnamed');
      const fallbackType = 'customized';
      nextRooms[index] = {
        ...existing,
        sourceRoomId,
        levelId: String(room.levelId),
        name: existing.name !== 'Unnamed' ? existing.name : (safeText(properties.name, 120) || fallbackName),
        type: existing.type !== 'customized' ? existing.type : (safeText(properties.type, 48) || fallbackType),
        // Preserve the user's override; otherwise keep the detector's latest polygon.
        boundary: existing.isBoundaryOverride ? existing.boundary : normalizeBoundary(room.boundary),
      };
      return;
    }

    const properties = roomProperties?.[sourceRoomId] || {};
    let roomId = createSketchId('room');
    while (currentIds.has(roomId)) roomId = createSketchId('room');
    currentIds.add(roomId);
    nextRooms.push({
      id: roomId,
      sourceRoomId,
      levelId: String(room.levelId),
      source: 'ifc-detected',
      name: safeText(properties.name, 120) || safeText(room.label, 120, 'Unnamed'),
      type: safeText(properties.type, 48) || 'customized',
      boundary: normalizeBoundary(room.boundary),
      isBoundaryOverride: false,
      revision: 1,
      metadata: {
        areaM2: Number(room.areaM2) || null,
        geometrySource: room.geometrySource || null,
        confidence: Number.isFinite(Number(room.confidence)) ? Number(room.confidence) : null,
      },
    });
  });

  const normalizedLevels = (Array.isArray(levels) ? levels : []).map((level) => ({
    id: String(level.id),
    label: String(level.label || level.id),
    elevationY: Number(level.elevationY) || 0,
    source: 'ifc',
  }));
  const knownLevelIds = new Set(normalizedLevels.map((level) => level.id));
  current.levels.forEach((level) => {
    if (!knownLevelIds.has(level.id)) normalizedLevels.push(level);
  });

  return normalizeSketchDocument({
    ...current,
    levels: normalizedLevels,
    rooms: nextRooms,
  });
}

/**
 * Synchronise room labels/types changed in the sketch document into the
 * legacy roomProperties lookup used by the 3D panels and floor-map UI.
 * Only changed rooms are written unless force=true (initial hydration).
 */
export function syncRoomPropertiesFromSketchDocument(roomProperties, previousDocument, nextDocument, force = false) {
  const previous = normalizeSketchDocument(previousDocument);
  const next = normalizeSketchDocument(nextDocument);
  const previousById = new Map(previous.rooms.map((room) => [String(room.id), room]));
  const result = { ...(roomProperties && typeof roomProperties === 'object' && !Array.isArray(roomProperties) ? roomProperties : {}) };

  next.rooms.forEach((room) => {
    const prior = previousById.get(String(room.id));
    const changed = {};
    if (force || !prior || prior.name !== room.name) changed.name = room.name;
    if (force || !prior || prior.type !== room.type) changed.type = room.type;
    if (!Object.keys(changed).length) return;

    const aliases = [...new Set([room.id, room.sourceRoomId, room.navigationRoomId, room.metadata?.sourceRoomId]
      .map((value) => String(value || '').trim()).filter(Boolean))];
    aliases.forEach((alias) => {
      result[alias] = { ...(result[alias] || {}), ...changed };
    });
  });

  return result;
}

export function polygonArea(points) {
  if (!Array.isArray(points) || points.length < 3) return 0;
  const twiceArea = points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.z - next.x * point.z;
  }, 0);
  return Math.abs(twiceArea) / 2;
}

function pointInRing(point, ring) {
  if (!point || !Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const a = ring[index];
    const b = ring[previous];
    const on = Math.abs(orientation(a, b, point)) <= 1e-8
      && point.x >= Math.min(a.x, b.x) - 1e-8
      && point.x <= Math.max(a.x, b.x) + 1e-8
      && point.z >= Math.min(a.z, b.z) - 1e-8
      && point.z <= Math.max(a.z, b.z) + 1e-8;
    if (on) return true;
    const crosses = ((a.z > point.z) !== (b.z > point.z))
      && point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function polygonCoverageRatio(subjectRing, containerRing) {
  if (!Array.isArray(subjectRing) || subjectRing.length < 3 || !Array.isArray(containerRing) || containerRing.length < 3) return 0;
  const xs = subjectRing.map((point) => point.x);
  const zs = subjectRing.map((point) => point.z);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minZ = Math.min(...zs); const maxZ = Math.max(...zs);
  const samples = [];
  const divisions = 20;
  for (let ix = 0; ix < divisions; ix += 1) {
    for (let iz = 0; iz < divisions; iz += 1) {
      const point = {
        x: minX + ((ix + 0.5) / divisions) * (maxX - minX),
        z: minZ + ((iz + 0.5) / divisions) * (maxZ - minZ),
      };
      if (pointInRing(point, subjectRing)) samples.push(point);
    }
  }
  const centre = getPolygonCentroid(subjectRing);
  if (centre && pointInRing(centre, subjectRing)) samples.push(centre);
  subjectRing.forEach((vertex) => {
    const inset = { x: vertex.x * 0.82 + centre.x * 0.18, z: vertex.z * 0.82 + centre.z * 0.18 };
    if (pointInRing(inset, subjectRing)) samples.push(inset);
  });
  if (!samples.length) return 0;
  return samples.reduce((count, point) => count + (pointInRing(point, containerRing) ? 1 : 0), 0) / samples.length;
}

function shouldReplaceRoomBoundary(existingBoundary, nextRing) {
  const existingRing = normalizeRing(existingBoundary?.outer);
  const targetRing = normalizeRing(nextRing);
  const existingArea = polygonArea(existingRing);
  const targetArea = polygonArea(targetRing);
  if (existingArea <= 0 || targetArea <= 0) return false;
  const relativeArea = Math.min(existingArea, targetArea) / Math.max(existingArea, targetArea);
  if (relativeArea < 0.55) return false;
  const existingInsideNext = polygonCoverageRatio(existingRing, targetRing);
  const nextInsideExisting = polygonCoverageRatio(targetRing, existingRing);
  // Replace when this is a near-complete room correction, or when the new
  // boundary expands to cover detector fragments. A small new zone inside a
  // much larger open-plan host is a child region, not a host replacement.
  return existingInsideNext >= 0.72 || nextInsideExisting >= 0.90;
}

function orientation(a, b, c) {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

function pointOnSegment(point, a, b) {
  const epsilon = 1e-9;
  return Math.abs(orientation(a, b, point)) <= epsilon &&
    point.x >= Math.min(a.x, b.x) - epsilon && point.x <= Math.max(a.x, b.x) + epsilon &&
    point.z >= Math.min(a.z, b.z) - epsilon && point.z <= Math.max(a.z, b.z) + epsilon;
}

function segmentsIntersectInclusive(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 * o2 < -1e-10 && o3 * o4 < -1e-10) return true;
  return pointOnSegment(c, a, b) || pointOnSegment(d, a, b) ||
    pointOnSegment(a, c, d) || pointOnSegment(b, c, d);
}

export function validateRoomBoundary(points) {
  if (!Array.isArray(points)) return { valid: false, reason: 'A room boundary must be a list of points.' };
  if (points.length > MAX_RING_POINTS) return { valid: false, reason: 'The boundary has too many points.' };
  if (points.length < 3) return { valid: false, reason: 'A room boundary needs at least three points.' };
  if (points.some((point) => !Number.isFinite(Number(point?.x)) || !Number.isFinite(Number(point?.z)))) {
    return { valid: false, reason: 'Every boundary point must have finite X and Z coordinates.' };
  }
  const ring = normalizeRing(points);
  if (polygonArea(ring) < 0.01) return { valid: false, reason: 'The room area is too small or degenerate.' };
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 0.01) {
      return { valid: false, reason: 'Two adjacent boundary points are too close together.' };
    }
    for (let j = i + 1; j < ring.length; j += 1) {
      if (j === i || j === (i + 1) % ring.length || (j + 1) % ring.length === i) continue;
      const c = ring[j];
      const d = ring[(j + 1) % ring.length];
      if (segmentsIntersectInclusive(a, b, c, d)) {
        return { valid: false, reason: 'The room boundary crosses or touches itself.' };
      }
    }
  }
  return { valid: true, areaM2: polygonArea(ring) };
}

/**
 * Resolve the boundary currently shown for a room without dereferencing an
 * absent/stale draft. The editor renders before a room is selected, so the
 * draft and selected room can both be null during the initial React render.
 */
export function getRoomBoundaryDraftPoints(room, draft) {
  const savedPoints = Array.isArray(room?.boundary?.outer) ? room.boundary.outer : [];
  if (!room || !draft || String(draft.roomId ?? '') !== String(room.id ?? '')
    || !Array.isArray(draft.points)) {
    return savedPoints;
  }
  return draft.points;
}

export function updateSketchRoomBoundary(document, roomId, points) {
  const validation = validateRoomBoundary(points);
  if (!validation.valid) return { document, validation };
  const current = normalizeSketchDocument(document);
  const roomExists = current.rooms.some((room) => room.id === roomId);
  if (!roomExists) return { document: current, validation: { valid: false, reason: 'The selected room no longer exists.' } };
  const rooms = current.rooms.map((room) => room.id === roomId ? {
    ...room,
    boundary: { ...room.boundary, outer: normalizeRing(points) },
    isBoundaryOverride: true,
    revision: room.revision + 1,
  } : room);
  return { document: normalizeSketchDocument({ ...current, rooms, revision: current.revision + 1, updatedAt: new Date().toISOString() }), validation };
}

/** Inserts a new editable vertex halfway along the selected boundary edge. */
export function insertSketchRoomBoundaryPoint(document, roomId, segmentIndex) {
  const current = normalizeSketchDocument(document);
  const room = current.rooms.find((item) => item.id === roomId);
  if (!room) return { document: current, validation: { valid: false, reason: 'The selected room no longer exists.' }, insertedIndex: -1 };
  const points = room.boundary.outer.map((point) => ({ ...point }));
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= points.length) {
    return { document: current, validation: { valid: false, reason: 'Select a valid boundary edge.' }, insertedIndex: -1 };
  }
  if (points.length >= MAX_RING_POINTS) {
    return { document: current, validation: { valid: false, reason: 'The boundary has reached the maximum number of points.' }, insertedIndex: -1 };
  }
  const next = points[(segmentIndex + 1) % points.length];
  const point = {
    x: (points[segmentIndex].x + next.x) / 2,
    z: (points[segmentIndex].z + next.z) / 2,
  };
  points.splice(segmentIndex + 1, 0, point);
  const result = updateSketchRoomBoundary(current, roomId, points);
  return { ...result, insertedIndex: segmentIndex + 1 };
}

/** Removes a selected vertex while preserving a valid room polygon. */
export function removeSketchRoomBoundaryPoint(document, roomId, pointIndex) {
  const current = normalizeSketchDocument(document);
  const room = current.rooms.find((item) => item.id === roomId);
  if (!room) return { document: current, validation: { valid: false, reason: 'The selected room no longer exists.' } };
  const points = room.boundary.outer.map((point) => ({ ...point }));
  if (!Number.isInteger(pointIndex) || pointIndex < 0 || pointIndex >= points.length) {
    return { document: current, validation: { valid: false, reason: 'Select a valid boundary point.' } };
  }
  if (points.length <= 3) {
    return { document: current, validation: { valid: false, reason: 'A room needs at least three boundary points.' } };
  }
  points.splice(pointIndex, 1);
  return updateSketchRoomBoundary(current, roomId, points);
}

export function createManualSketchRoom(document, points, levelId = 'level_0', metadata = {}) {
  const validation = validateRoomBoundary(points);
  if (!validation.valid) return { document: normalizeSketchDocument(document), room: null, validation };
  const current = normalizeSketchDocument(document);
  const roomMetadata = metadata?.metadata && typeof metadata.metadata === 'object'
    ? metadata.metadata
    : {};
  const authoringMode = safeText(roomMetadata.authoringMode, 64);
  const replacementModes = new Set(['ifc-wall-loop', 'ifc-area-region', 'ifc-boundary-edit']);
  const sourceRoomId = safeText(metadata?.sourceRoomId, 256)
    || safeText(roomMetadata.physicalRoomSourceId, 256)
    || safeText(roomMetadata.physicalRoomId, 256)
    || null;
  const replacementCandidate = sourceRoomId && replacementModes.has(authoringMode)
    ? current.rooms.find((room) => (
      String(room.id) === String(sourceRoomId)
      || String(room.sourceRoomId || '') === String(sourceRoomId)
    ))
    : null;
  const replacementTarget = replacementCandidate && (
    authoringMode === 'ifc-wall-loop'
    || authoringMode === 'ifc-boundary-edit'
    || shouldReplaceRoomBoundary(replacementCandidate.boundary, points)
  ) ? replacementCandidate : null;
  const boundary = { outer: normalizeRing(points), holes: [] };
  const boundaryWallIds = Array.isArray(metadata?.boundaryWallIds)
    ? [...new Set(metadata.boundaryWallIds.map((id) => String(id || '').trim()).filter(Boolean))]
    : null;
  const boundaryWallGlobalIds = Array.isArray(metadata?.boundaryWallGlobalIds)
    ? [...new Set(metadata.boundaryWallGlobalIds.map((id) => String(id || '').trim()).filter(Boolean))]
    : null;

  // Existing imported IFC rooms keep their stable sketch ID and sourceRoomId.
  // A 2D correction changes the canonical polygon in place; it does not add a
  // second room on top of the old detected room. Split Area is deliberately
  // excluded because it creates child regions rather than replacing a room.
  if (replacementTarget) {
    const updatedRoom = {
      ...replacementTarget,
      sourceRoomId: replacementTarget.sourceRoomId || sourceRoomId,
      levelId: String(levelId || replacementTarget.levelId || 'level_0'),
      name: safeText(metadata?.name, 120) || replacementTarget.name,
      type: safeText(metadata?.type, 48) || replacementTarget.type,
      boundary,
      ...(boundaryWallIds ? { boundaryWallIds } : {}),
      ...(boundaryWallGlobalIds ? { boundaryWallGlobalIds } : {}),
      isBoundaryOverride: true,
      generateGeometry: typeof metadata?.generateGeometry === 'boolean'
        ? metadata.generateGeometry
        : replacementTarget.generateGeometry,
      wallHeight: Number.isFinite(Number(metadata?.wallHeight)) ? Number(metadata.wallHeight) : replacementTarget.wallHeight,
      wallThickness: Number.isFinite(Number(metadata?.wallThickness)) ? Number(metadata.wallThickness) : replacementTarget.wallThickness,
      floorThickness: Number.isFinite(Number(metadata?.floorThickness)) ? Number(metadata.floorThickness) : replacementTarget.floorThickness,
      geometryMode: metadata?.geometryMode === 'floor-only' ? 'floor-only' : replacementTarget.geometryMode,
      displayStyle: metadata?.displayStyle ? normalizeDisplayStyle(metadata.displayStyle) : replacementTarget.displayStyle,
      metadata: {
        ...(replacementTarget.metadata || {}),
        ...roomMetadata,
        roomDefinitionVersion: 2,
        boundaryEditedIn2D: true,
        boundaryRevision: Math.max(1, Number(replacementTarget.metadata?.boundaryRevision) || 0) + 1,
      },
      revision: replacementTarget.revision + 1,
    };
    const rooms = current.rooms.map((room) => room.id === replacementTarget.id ? updatedRoom : room);
    const nextDocument = normalizeSketchDocument({
      ...current,
      rooms,
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    });
    return {
      document: nextDocument,
      room: nextDocument.rooms.find((room) => room.id === replacementTarget.id) || updatedRoom,
      validation,
      replacedRoom: true,
    };
  }

  // No stable imported host was resolved: create a new canonical manual room.
  const roomCount = current.rooms.filter((room) => room.source === 'manual').length;
  const room = {
    id: createSketchId('room'),
    sourceRoomId: replacementCandidate ? null : sourceRoomId,
    levelId: String(levelId || 'level_0'),
    source: 'manual',
    name: safeText(metadata?.name, 120) || `New Room ${roomCount + 1}`,
    type: safeText(metadata?.type, 48) || 'customized',
    boundary,
    boundaryWallIds: boundaryWallIds || [],
    boundaryWallGlobalIds: boundaryWallGlobalIds || [],
    isBoundaryOverride: false,
    generateGeometry: metadata?.generateGeometry === true,
    wallHeight: Number.isFinite(Number(metadata?.wallHeight)) ? Number(metadata.wallHeight) : 3,
    wallThickness: Number.isFinite(Number(metadata?.wallThickness)) ? Number(metadata.wallThickness) : 0.15,
    floorThickness: Number.isFinite(Number(metadata?.floorThickness)) ? Number(metadata.floorThickness) : 0.12,
    geometryMode: metadata?.geometryMode === 'floor-only' ? 'floor-only' : 'floor-and-walls',
    displayStyle: normalizeDisplayStyle(metadata?.displayStyle),
    ...(Object.keys(roomMetadata).length ? { metadata: { ...roomMetadata, roomDefinitionVersion: 2 } } : {}),
    revision: 1,
  };
  return {
    document: normalizeSketchDocument({
      ...current,
      rooms: [...current.rooms, room],
      revision: current.revision + 1,
      updatedAt: new Date().toISOString(),
    }),
    room,
    validation,
    replacedRoom: false,
  };
}

export function updateSketchRoomMetadata(document, roomId, patch) {
  const current = normalizeSketchDocument(document);
  const rooms = current.rooms.map((room) => room.id === roomId ? {
    ...room,
    ...(typeof patch?.name === 'string' ? { name: patch.name.trim().slice(0, 120) } : {}),
    ...(typeof patch?.type === 'string' ? { type: patch.type.trim().slice(0, 48) || 'customized' } : {}),
    ...(typeof patch?.generateGeometry === 'boolean' ? { generateGeometry: patch.generateGeometry } : {}),
    ...(patch?.wallHeight !== '' && Number.isFinite(Number(patch?.wallHeight)) ? { wallHeight: Math.max(0.5, Math.min(20, Number(patch.wallHeight))) } : {}),
    ...(patch?.wallThickness !== '' && Number.isFinite(Number(patch?.wallThickness)) ? { wallThickness: Math.max(0.05, Math.min(1, Number(patch.wallThickness))) } : {}),
    ...(patch?.floorThickness !== '' && Number.isFinite(Number(patch?.floorThickness)) ? { floorThickness: Math.max(0.02, Math.min(0.5, Number(patch.floorThickness))) } : {}),
    ...(patch?.metadata && typeof patch.metadata === 'object' ? { metadata: { ...(room.metadata || {}), ...patch.metadata } } : {}),
    revision: room.revision + 1,
  } : room);
  return normalizeSketchDocument({ ...current, rooms, revision: current.revision + 1, updatedAt: new Date().toISOString() });
}

export function deleteManualSketchRoom(document, roomId) {
  const current = normalizeSketchDocument(document);
  const target = current.rooms.find((room) => room.id === roomId);
  if (!target || target.source !== 'manual') return current;
  return normalizeSketchDocument({ ...current, rooms: current.rooms.filter((room) => room.id !== roomId), revision: current.revision + 1, updatedAt: new Date().toISOString() });
}

export function getSketchBounds(rooms) {
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  (Array.isArray(rooms) ? rooms : []).forEach((room) => {
    (room.boundary?.outer || []).forEach((point) => {
      minX = Math.min(minX, point.x);
      minZ = Math.min(minZ, point.z);
      maxX = Math.max(maxX, point.x);
      maxZ = Math.max(maxZ, point.z);
    });
  });
  if (![minX, minZ, maxX, maxZ].every(Number.isFinite)) {
    return { minX: -5, minZ: -5, maxX: 5, maxZ: 5, width: 10, height: 10 };
  }
  const width = Math.max(2, maxX - minX);
  const height = Math.max(2, maxZ - minZ);
  const padding = Math.max(width, height) * 0.12 + 0.5;
  return {
    minX: minX - padding,
    minZ: minZ - padding,
    maxX: maxX + padding,
    maxZ: maxZ + padding,
    width: width + padding * 2,
    height: height + padding * 2,
  };
}

export function getPolygonCentroid(points) {
  if (!Array.isArray(points) || points.length < 3) return { x: 0, z: 0 };
  let areaFactor = 0;
  let x = 0;
  let z = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    const cross = point.x * next.z - next.x * point.z;
    areaFactor += cross;
    x += (point.x + next.x) * cross;
    z += (point.z + next.z) * cross;
  });
  if (Math.abs(areaFactor) < 1e-9) {
    return {
      x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
      z: points.reduce((sum, point) => sum + point.z, 0) / points.length,
    };
  }
  return { x: x / (3 * areaFactor), z: z / (3 * areaFactor) };
}
