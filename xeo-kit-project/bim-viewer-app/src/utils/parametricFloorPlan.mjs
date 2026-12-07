import {
  createSketchId,
  normalizeSketchDocument,
  polygonArea,
  validateRoomBoundary,
} from './sketchDocument.mjs';

const EPS = 1e-7;
const DEFAULTS = Object.freeze({ thickness: 0.12, height: 3, wallType: 'interior', baseY: 0 });
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const cross = (a, b, c) => ((b.x - a.x) * (c.z - a.z)) - ((b.z - a.z) * (c.x - a.x));
const normalizeAngle = (angle) => ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

export function getParametricWallsForScene(walls = []) {
  return (Array.isArray(walls) ? walls : []).filter((wall) => (
    wall?.deleted !== true && wall?.visible !== false && (
      wall?.source !== 'ifc' || (wall?.adopted === true && wall?.geometryEdited === true)
    )
  ));
}

export function wallLength(wall) {
  if (wall?.kind === 'arc' && Number.isFinite(Number(wall.radius)) && Number.isFinite(Number(wall.sweepRadians))) {
    return Math.abs(Number(wall.radius) * Number(wall.sweepRadians));
  }
  return distance(wall?.start || { x: 0, z: 0 }, wall?.end || { x: 0, z: 0 });
}

export function wallPointAt(wall, ratio) {
  const t = clamp(finite(ratio), 0, 1);
  if (wall?.kind === 'arc' && wall.center && Number.isFinite(Number(wall.radius))) {
    const startAngle = finite(wall.startAngle, Math.atan2(wall.start.z - wall.center.z, wall.start.x - wall.center.x));
    const angle = startAngle + (finite(wall.sweepRadians) * t);
    return {
      x: wall.center.x + (wall.radius * Math.cos(angle)),
      z: wall.center.z + (wall.radius * Math.sin(angle)),
    };
  }
  return {
    x: finite(wall?.start?.x) + ((finite(wall?.end?.x) - finite(wall?.start?.x)) * t),
    z: finite(wall?.start?.z) + ((finite(wall?.end?.z) - finite(wall?.start?.z)) * t),
  };
}

export function tessellateWall(wall, maxSegmentLength = 0.25) {
  if (!wall?.start || !wall?.end) return [];
  if (wall.kind !== 'arc' || !wall.center || !(Number(wall.radius) > 0)) return [
    { x: Number(wall.start.x), z: Number(wall.start.z) },
    { x: Number(wall.end.x), z: Number(wall.end.z) },
  ];
  const arcLength = Math.abs(Number(wall.radius) * Number(wall.sweepRadians));
  const steps = clamp(Math.ceil(arcLength / Math.max(0.05, maxSegmentLength)), 4, 256);
  return Array.from({ length: steps + 1 }, (_, index) => wallPointAt(wall, index / steps));
}

function normalizeWallType(value) {
  return ['interior', 'exterior', 'partition', 'structural', 'custom'].includes(value) ? value : 'interior';
}

function normalizeDisplayStyle(style) {
  if (!style || typeof style !== 'object' || !Array.isArray(style.diffuse) || style.diffuse.length < 3) return null;
  return {
    diffuse: style.diffuse.slice(0, 3).map((value) => clamp(finite(value), 0, 1)),
    alpha: clamp(finite(style.alpha, 1), 0.2, 1),
    source: style.source === 'ifc-style' ? 'ifc-style' : 'neutral-fallback',
  };
}

export function normalizeParametricWall(wall) {
  if (!wall || typeof wall !== 'object' || !wall.id) return null;
  const start = { x: finite(wall.start?.x, NaN), z: finite(wall.start?.z, NaN) };
  const end = { x: finite(wall.end?.x, NaN), z: finite(wall.end?.z, NaN) };
  if (![start.x, start.z, end.x, end.z].every(Number.isFinite) || distance(start, end) < 0.01) return null;
  const kind = wall.kind === 'arc' ? 'arc' : 'line';
  const thickness = clamp(finite(wall.thickness, DEFAULTS.thickness), 0.05, 2);
  const height = clamp(finite(wall.height, DEFAULTS.height), 0.5, 20);
  const baseY = finite(wall.baseY, 0);
  const result = {
    id: String(wall.id).slice(0, 128),
    levelId: String(wall.levelId || 'level_0').slice(0, 128),
    kind,
    start,
    end,
    thickness,
    height,
    baseY,
    wallType: normalizeWallType(wall.wallType),
    isRoomBounding: wall.isRoomBounding !== false,
    source: wall.source === 'ifc' ? 'ifc' : 'manual',
    sourceGlobalId: typeof wall.sourceGlobalId === 'string' ? wall.sourceGlobalId.slice(0, 128) : null,
    sourceExpressId: Number.isSafeInteger(Number(wall.sourceExpressId)) ? Number(wall.sourceExpressId) : null,
    sourceName: typeof wall.sourceName === 'string' ? wall.sourceName.slice(0, 160) : null,
    sourceIfcType: typeof wall.sourceIfcType === 'string' ? wall.sourceIfcType.slice(0, 80) : null,
    sourceOpeningRelationshipCount: Math.max(0, Math.floor(finite(wall.sourceOpeningRelationshipCount, 0))),
    openingMigrationStatus: typeof wall.openingMigrationStatus === 'string' ? wall.openingMigrationStatus.slice(0, 80) : 'none',
    adopted: wall.adopted === true,
    geometryEdited: wall.geometryEdited === true,
    deleted: wall.deleted === true,
    locked: wall.locked === true,
    visible: wall.visible !== false,
    adoptionMethod: typeof wall.adoptionMethod === 'string' ? wall.adoptionMethod.slice(0, 80) : null,
    displayStyle: normalizeDisplayStyle(wall.displayStyle),
    revision: Math.max(1, Math.floor(finite(wall.revision, 1))),
  };
  if (kind === 'arc') {
    const center = { x: finite(wall.center?.x, NaN), z: finite(wall.center?.z, NaN) };
    const radius = finite(wall.radius, NaN);
    const startAngle = finite(wall.startAngle, NaN);
    const sweepRadians = finite(wall.sweepRadians, NaN);
    if (![center.x, center.z, radius, startAngle, sweepRadians].every(Number.isFinite) || radius <= (thickness / 2) + 0.025 || Math.abs(sweepRadians) < 0.01 || Math.abs(sweepRadians) > Math.PI * 2) return null;
    result.center = center;
    result.radius = radius;
    result.startAngle = startAngle;
    result.sweepRadians = sweepRadians;
  }
  return result;
}

function withRevision(document, patch) {
  const current = normalizeSketchDocument(document);
  return normalizeSketchDocument({
    ...current,
    ...patch,
    revision: current.revision + 1,
    updatedAt: new Date().toISOString(),
  });
}

function snapPoint(point, existingWalls, tolerance) {
  const candidates = [];
  for (const wall of existingWalls) {
    const polyline = tessellateWall(wall, 0.2);
    for (let index = 0; index < polyline.length; index += 1) {
      const endpoint = polyline[index];
      const endpointDistance = distance(point, endpoint);
      if (endpointDistance <= tolerance) candidates.push({ point: endpoint, distance: endpointDistance, kind: 'endpoint', wallId: wall.id });
      if (index === 0) continue;
      const a = polyline[index - 1];
      const b = endpoint;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length2 = dx * dx + dz * dz;
      if (length2 < EPS) continue;
      const t = clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / length2, 0, 1);
      const projected = { x: a.x + dx * t, z: a.z + dz * t };
      const d = distance(point, projected);
      if (d <= tolerance) candidates.push({ point: projected, distance: d, kind: 'edge', wallId: wall.id });
    }
  }
  candidates.sort((a, b) => (a.kind === 'endpoint' ? -1 : 0) - (b.kind === 'endpoint' ? -1 : 0) || a.distance - b.distance);
  return candidates[0] || { point, distance: Infinity, kind: null, wallId: null };
}

export function resolvePlanPoint(point, { walls = [], snapTolerance = 0.12, gridSize = 0, orthogonalFrom = null } = {}) {
  let result = { x: finite(point?.x), z: finite(point?.z) };
  let snapped = null;
  if (orthogonalFrom) {
    const dx = Math.abs(result.x - orthogonalFrom.x);
    const dz = Math.abs(result.z - orthogonalFrom.z);
    if (dx >= dz) result.z = orthogonalFrom.z;
    else result.x = orthogonalFrom.x;
  }
  if (gridSize > 0) {
    result = {
      x: Math.round(result.x / gridSize) * gridSize,
      z: Math.round(result.z / gridSize) * gridSize,
    };
  }
  if (snapTolerance > 0 && walls.length) {
    const wallSnap = snapPoint(result, walls, snapTolerance);
    if (wallSnap.distance < Infinity) {
      result = { ...wallSnap.point };
      snapped = { wallId: wallSnap.wallId, kind: wallSnap.kind, distance: wallSnap.distance };
    }
  }
  return { point: result, snapped };
}

export function createParametricWall(document, start, end, properties = {}) {
  const current = normalizeSketchDocument(document);
  const normalizedStart = { x: finite(start?.x, NaN), z: finite(start?.z, NaN) };
  const normalizedEnd = { x: finite(end?.x, NaN), z: finite(end?.z, NaN) };
  if (![normalizedStart.x, normalizedStart.z, normalizedEnd.x, normalizedEnd.z].every(Number.isFinite) || distance(normalizedStart, normalizedEnd) < 0.05) {
    return { document: current, wall: null, error: 'A wall must be at least 5 cm long.' };
  }
  const wall = normalizeParametricWall({
    id: properties.id || createSketchId('wall'),
    levelId: properties.levelId || current.levels[0]?.id || 'level_0',
    kind: 'line',
    start: normalizedStart,
    end: normalizedEnd,
    thickness: finite(properties.thickness, DEFAULTS.thickness),
    height: finite(properties.height, DEFAULTS.height),
    baseY: finite(properties.baseY, 0),
    wallType: properties.wallType || DEFAULTS.wallType,
    isRoomBounding: properties.isRoomBounding !== false,
    source: 'manual',
    displayStyle: properties.displayStyle || null,
    revision: 1,
  });
  if (!wall) return { document: current, wall: null, error: 'Wall properties are invalid.' };
  if (current.walls.some((item) => item.id === wall.id)) return { document: current, wall: null, error: 'Wall ID already exists.' };
  return { document: withRevision(current, { walls: [...current.walls, wall] }), wall, error: null };
}

export function createRectangleWalls(document, first, opposite, properties = {}) {
  const minX = Math.min(finite(first?.x), finite(opposite?.x));
  const maxX = Math.max(finite(first?.x), finite(opposite?.x));
  const minZ = Math.min(finite(first?.z), finite(opposite?.z));
  const maxZ = Math.max(finite(first?.z), finite(opposite?.z));
  if (maxX - minX < 0.1 || maxZ - minZ < 0.1) return { document: normalizeSketchDocument(document), walls: [], error: 'A rectangular room needs at least 10 cm in both directions.' };
  const points = [
    { x: minX, z: minZ },
    { x: maxX, z: minZ },
    { x: maxX, z: maxZ },
    { x: minX, z: maxZ },
  ];
  let current = normalizeSketchDocument(document);
  const created = [];
  points.forEach((point, index) => {
    const result = createParametricWall(current, point, points[(index + 1) % points.length], properties);
    if (result.error) return;
    current = result.document;
    created.push(result.wall);
  });
  return created.length === 4
    ? { document: current, walls: created, error: null }
    : { document: normalizeSketchDocument(document), walls: [], error: 'Could not create all four connected walls.' };
}

function circleThroughPoints(start, middle, end) {
  const ax = start.x, az = start.z;
  const bx = middle.x, bz = middle.z;
  const cx = end.x, cz = end.z;
  const determinant = 2 * (ax * (bz - cz) + bx * (cz - az) + cx * (az - bz));
  if (Math.abs(determinant) < 1e-8) return null;
  const a2 = ax * ax + az * az;
  const b2 = bx * bx + bz * bz;
  const c2 = cx * cx + cz * cz;
  const center = {
    x: (a2 * (bz - cz) + b2 * (cz - az) + c2 * (az - bz)) / determinant,
    z: (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / determinant,
  };
  const radius = distance(center, start);
  const startAngle = Math.atan2(start.z - center.z, start.x - center.x);
  const middleAngle = Math.atan2(middle.z - center.z, middle.x - center.x);
  const endAngle = Math.atan2(end.z - center.z, end.x - center.x);
  const ccwSweep = normalizeAngle(endAngle - startAngle);
  const middleSweep = normalizeAngle(middleAngle - startAngle);
  const sweepRadians = middleSweep <= ccwSweep + 1e-6 ? ccwSweep : ccwSweep - (Math.PI * 2);
  return { center, radius, startAngle, sweepRadians };
}

export function createArcWall(document, start, middle, end, properties = {}) {
  const current = normalizeSketchDocument(document);
  const arc = circleThroughPoints(start, middle, end);
  if (!arc || arc.radius < 0.05 || Math.abs(arc.sweepRadians) < 0.03 || Math.abs(arc.sweepRadians) > Math.PI * 1.95) {
    return { document: current, wall: null, error: 'Arc points must define a stable curve with a visible sweep.' };
  }
  const wall = normalizeParametricWall({
    id: properties.id || createSketchId('wall'),
    levelId: properties.levelId || current.levels[0]?.id || 'level_0',
    kind: 'arc',
    start: { ...start },
    end: { ...end },
    ...arc,
    thickness: finite(properties.thickness, DEFAULTS.thickness),
    height: finite(properties.height, DEFAULTS.height),
    baseY: finite(properties.baseY, 0),
    wallType: properties.wallType || DEFAULTS.wallType,
    isRoomBounding: properties.isRoomBounding !== false,
    source: 'manual',
    displayStyle: properties.displayStyle || null,
    revision: 1,
  });
  if (!wall) return { document: current, wall: null, error: 'Arc wall properties are invalid.' };
  if (current.walls.some((item) => item.id === wall.id)) return { document: current, wall: null, error: 'Wall ID already exists.' };
  return { document: withRevision(current, { walls: [...current.walls, wall] }), wall, error: null };
}

export function updateParametricWall(document, wallId, patch = {}) {
  const current = normalizeSketchDocument(document);
  const target = current.walls.find((wall) => wall.id === wallId);
  if (!target) return { document: current, error: 'The selected wall no longer exists.' };
  if (target.source === 'ifc' && target.adopted !== true) return { document: current, error: 'Imported IFC reference geometry is read-only. Adopt this wall into the parametric plan before editing it.' };
  const geometryKeys = ['start', 'end', 'center', 'radius', 'startAngle', 'sweepRadians', 'thickness', 'height', 'baseY', 'wallType', 'isRoomBounding'];
  const changesGeometry = geometryKeys.some((key) => Object.prototype.hasOwnProperty.call(patch, key));
  const changesVisibility = Object.prototype.hasOwnProperty.call(patch, 'visible') && patch.visible !== target.visible;
  const unlockOnly = patch.locked === false && Object.keys(patch).every((key) => key === 'locked');
  if (target.locked && !unlockOnly && !(Object.keys(patch).length === 1 && patch.visible === target.visible)) {
    return { document: current, error: 'This wall is locked. Unlock it before changing its geometry or visibility.' };
  }
  const merged = {
    ...target,
    ...patch,
    start: patch.start ? { ...target.start, ...patch.start } : target.start,
    end: patch.end ? { ...target.end, ...patch.end } : target.end,
    center: patch.center ? { ...target.center, ...patch.center } : target.center,
    revision: target.revision + 1,
    ...(target.source === 'ifc' && (changesGeometry || changesVisibility) ? { geometryEdited: true } : {}),
  };
  if (target.kind === 'arc') {
    const radius = finite(merged.radius, target.radius);
    const startAngle = finite(merged.startAngle, target.startAngle);
    const sweepRadians = finite(merged.sweepRadians, target.sweepRadians);
    const center = merged.center || target.center;
    merged.radius = radius;
    merged.startAngle = startAngle;
    merged.sweepRadians = sweepRadians;
    merged.center = center;
    merged.start = { x: center.x + radius * Math.cos(startAngle), z: center.z + radius * Math.sin(startAngle) };
    merged.end = { x: center.x + radius * Math.cos(startAngle + sweepRadians), z: center.z + radius * Math.sin(startAngle + sweepRadians) };
  }
  const candidate = normalizeParametricWall(merged);
  if (!candidate) return { document: current, error: 'This edit would make the wall invalid. Check its endpoints and dimensions.' };
  const hosted = current.openings.filter((opening) => opening.hostWallId === wallId);
  if (hosted.some((opening) => opening.offset + opening.width > wallLength(candidate) - 0.05 || opening.sillHeight + opening.height > candidate.height + EPS)) {
    return { document: current, error: 'This wall edit would invalidate a hosted door or window. Move or resize the opening first.' };
  }
  const walls = current.walls.map((wall) => wall.id === wallId ? candidate : wall);
  return { document: withRevision(current, { walls }), wall: candidate, error: null };
}

export function moveParametricWall(document, wallId, dx, dz) {
  const current = normalizeSketchDocument(document);
  const wall = current.walls.find((item) => item.id === wallId);
  if (!wall) return { document: current, error: 'The selected wall no longer exists.' };
  const patch = {
    start: { x: wall.start.x + finite(dx), z: wall.start.z + finite(dz) },
    end: { x: wall.end.x + finite(dx), z: wall.end.z + finite(dz) },
  };
  if (wall.kind === 'arc') patch.center = { x: wall.center.x + finite(dx), z: wall.center.z + finite(dz) };
  return updateParametricWall(current, wallId, patch);
}

export function deleteParametricWall(document, wallId) {
  const current = normalizeSketchDocument(document);
  const wall = current.walls.find((item) => item.id === wallId);
  if (!wall) return { document: current, deleted: false, error: 'Wall not found.' };
  if (wall.locked) return { document: current, deleted: false, error: 'This wall is locked. Unlock it before deleting.' };
  if (wall.source === 'ifc' && wall.adopted !== true) return { document: current, deleted: false, error: 'Adopt this IFC wall before removing it from the authored plan.' };
  if (wall.source === 'ifc') {
    // Preserve the source IFC record as a tombstone. The viewer hides the source
    // element and omits its replacement proxy; the original IFC bytes remain intact.
    const walls = current.walls.map((item) => item.id === wallId ? { ...item, deleted: true, geometryEdited: true, revision: item.revision + 1 } : item);
    return { document: withRevision(current, { walls, openings: current.openings.filter((opening) => opening.hostWallId !== wallId) }), deleted: true, error: null, sourceIfc: true };
  }
  return {
    document: withRevision(current, {
      walls: current.walls.filter((item) => item.id !== wallId),
      openings: current.openings.filter((opening) => opening.hostWallId !== wallId),
    }),
    deleted: true,
    error: null,
  };
}

export function createHostedOpening(document, wallId, offset, properties = {}) {
  const current = normalizeSketchDocument(document);
  const wall = current.walls.find((item) => item.id === wallId);
  if (!wall) return { document: current, opening: null, error: 'Select a wall before placing a door or window.' };
  if (wall.source === 'ifc' && wall.adopted !== true) return { document: current, opening: null, error: 'Imported IFC reference geometry is read-only. Adopt the wall before adding a hosted opening.' };
  if (wall.deleted) return { document: current, opening: null, error: 'This wall has been removed from the authored plan.' };
  if (wall.kind !== 'line') return { document: current, opening: null, error: 'Hosted openings on curved walls are not supported in this first release.' };
  const length = wallLength(wall);
  const width = finite(properties.width, properties.kind === 'window' ? 1.2 : 0.9);
  const requestedOffset = finite(offset, NaN);
  if (!Number.isFinite(requestedOffset) || width < 0.3 || requestedOffset < 0 || requestedOffset + width > length - 0.05) {
    return { document: current, opening: null, error: 'The opening must fit completely inside its host wall.' };
  }
  const safeOffset = requestedOffset;
  const kind = ['door', 'window', 'opening'].includes(properties.kind) ? properties.kind : 'door';
  const requestedEnd = safeOffset + width;
  const overlaps = current.openings.some((existing) => existing.hostWallId === wallId &&
    safeOffset < existing.offset + existing.width - EPS && requestedEnd > existing.offset + EPS);
  if (overlaps) return { document: current, opening: null, error: 'This opening overlaps another door or window on the same wall.' };
  const opening = {
    id: properties.id || createSketchId(kind),
    kind,
    hostWallId: wall.id,
    offset: safeOffset,
    width,
    height: clamp(finite(properties.height, kind === 'window' ? 1.2 : 2.1), 0.3, wall.height),
    sillHeight: kind === 'window' ? clamp(finite(properties.sillHeight, 0.9), 0, Math.max(0, wall.height - 0.3)) : 0,
    source: 'manual',
    revision: 1,
  };
  const maximumTop = opening.sillHeight + opening.height;
  if (maximumTop > wall.height + EPS) return { document: current, opening: null, error: 'The opening height exceeds its host wall.' };
  const walls = wall.source === 'ifc'
    ? current.walls.map((item) => item.id === wallId ? { ...item, geometryEdited: true, revision: item.revision + 1 } : item)
    : current.walls;
  return { document: withRevision(current, { walls, openings: [...current.openings, opening] }), opening, error: null };
}

function intersectSegments(a, b, c, d, tolerance = 1e-8) {
  const rx = b.x - a.x, rz = b.z - a.z;
  const sx = d.x - c.x, sz = d.z - c.z;
  const denominator = rx * sz - rz * sx;
  const qpx = c.x - a.x, qpz = c.z - a.z;
  if (Math.abs(denominator) <= tolerance) return null;
  const t = (qpx * sz - qpz * sx) / denominator;
  const u = (qpx * rz - qpz * rx) / denominator;
  if (t < -tolerance || t > 1 + tolerance || u < -tolerance || u > 1 + tolerance) return null;
  return { point: { x: a.x + t * rx, z: a.z + t * rz }, t: clamp(t, 0, 1), u: clamp(u, 0, 1) };
}

function signedArea(points) {
  return points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.z - next.x * point.z;
  }, 0) / 2;
}

function quantizedKey(point, tolerance) {
  return `${Math.round(point.x / tolerance)}:${Math.round(point.z / tolerance)}`;
}

function lineIntersection(a, b, c, d) {
  const rx = b.x - a.x, rz = b.z - a.z;
  const sx = d.x - c.x, sz = d.z - c.z;
  const denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-9) return null;
  const t = ((c.x - a.x) * sz - (c.z - a.z) * sx) / denominator;
  return { x: a.x + rx * t, z: a.z + rz * t };
}

function insetFaceBoundary(ring, edgeThicknesses) {
  if (!Array.isArray(ring) || ring.length < 3) return ring;
  const shiftedEdges = ring.map((point, index) => {
    const next = ring[(index + 1) % ring.length];
    const dx = next.x - point.x;
    const dz = next.z - point.z;
    const length = Math.hypot(dx, dz) || 1;
    // Faces emitted by the half-edge walker have positive winding, so the
    // left-hand normal points toward the interior of the room.
    const half = Math.max(0.025, Number(edgeThicknesses[index]) || DEFAULTS.thickness) / 2;
    const normal = { x: -dz / length, z: dx / length };
    return {
      a: { x: point.x + normal.x * half, z: point.z + normal.z * half },
      b: { x: next.x + normal.x * half, z: next.z + normal.z * half },
      half,
    };
  });
  const inset = ring.map((point, index) => {
    const previous = shiftedEdges[(index - 1 + ring.length) % ring.length];
    const current = shiftedEdges[index];
    const intersection = lineIntersection(previous.a, previous.b, current.a, current.b);
    if (!intersection) return {
      x: (previous.b.x + current.a.x) / 2,
      z: (previous.b.z + current.a.z) / 2,
    };
    const maxMiter = Math.max(previous.half, current.half) * 4;
    const dx = intersection.x - point.x;
    const dz = intersection.z - point.z;
    if (Math.hypot(dx, dz) > maxMiter) return {
      x: (previous.b.x + current.a.x) / 2,
      z: (previous.b.z + current.a.z) / 2,
    };
    return intersection;
  });
  const validation = validateRoomBoundary(inset);
  return validation.valid ? inset : ring;
}

/**
 * Derive bounded room faces from authored wall centerlines. It splits crossing
 * segments, builds a planar half-edge graph and walks each bounded face once.
 * The returned room boundary is inset by half the host wall thickness so area
 * represents the usable clear floor area rather than the wall centreline loop.
 */
export function deriveClosedFacesFromWalls(walls = [], levelId = null, { tolerance = 0.015, minArea = 0.5 } = {}) {
  const sourceWalls = (Array.isArray(walls) ? walls : []).filter((wall) => (
    wall && wall.isRoomBounding !== false && (!levelId || String(wall.levelId) === String(levelId))
  ));
  const sourceSegments = [];
  sourceWalls.forEach((wall) => {
    const points = tessellateWall(wall, 0.2);
    for (let index = 1; index < points.length; index += 1) {
      if (distance(points[index - 1], points[index]) >= 0.01) {
        sourceSegments.push({ a: points[index - 1], b: points[index], wallId: wall.id, thickness: Number(wall.thickness) || DEFAULTS.thickness, cuts: [0, 1] });
      }
    }
  });
  for (let first = 0; first < sourceSegments.length; first += 1) {
    for (let second = first + 1; second < sourceSegments.length; second += 1) {
      const a = sourceSegments[first], b = sourceSegments[second];
      const hit = intersectSegments(a.a, a.b, b.a, b.b, tolerance * 0.05);
      if (hit) {
        a.cuts.push(hit.t);
        b.cuts.push(hit.u);
      }
    }
  }

  const nodeMap = new Map();
  const edges = [];
  const edgeMap = new Map();
  const getNode = (point) => {
    const key = quantizedKey(point, tolerance);
    let node = nodeMap.get(key);
    if (!node) {
      node = { key, point: { x: point.x, z: point.z }, outgoing: [] };
      nodeMap.set(key, node);
    }
    return node;
  };
  sourceSegments.forEach((segment) => {
    const dx = segment.b.x - segment.a.x;
    const dz = segment.b.z - segment.a.z;
    const sorted = [...new Set(segment.cuts)].sort((a, b) => a - b);
    for (let index = 1; index < sorted.length; index += 1) {
      const t0 = sorted[index - 1], t1 = sorted[index];
      if (t1 - t0 < 1e-7) continue;
      const aPoint = { x: segment.a.x + dx * t0, z: segment.a.z + dz * t0 };
      const bPoint = { x: segment.a.x + dx * t1, z: segment.a.z + dz * t1 };
      const aNode = getNode(aPoint), bNode = getNode(bPoint);
      if (aNode.key === bNode.key) continue;
      const key = aNode.key < bNode.key ? `${aNode.key}|${bNode.key}` : `${bNode.key}|${aNode.key}`;
      const existingEdgeIndex = edgeMap.get(key);
      if (existingEdgeIndex !== undefined) {
        const existingEdge = edges[existingEdgeIndex];
        if (!existingEdge.wallIds.includes(segment.wallId)) {
          existingEdge.wallIds.push(segment.wallId);
          existingEdge.thicknesses.push(segment.thickness);
        }
        continue;
      }
      const edgeIndex = edges.length;
      edgeMap.set(key, edgeIndex);
      edges.push({ a: aNode, b: bNode, wallIds: [segment.wallId], thicknesses: [segment.thickness] });
      aNode.outgoing.push({ edgeIndex, to: bNode });
      bNode.outgoing.push({ edgeIndex, to: aNode });
    }
  });

  nodeMap.forEach((node) => {
    node.outgoing.sort((left, right) => {
      const angleLeft = Math.atan2(left.to.point.z - node.point.z, left.to.point.x - node.point.x);
      const angleRight = Math.atan2(right.to.point.z - node.point.z, right.to.point.x - node.point.x);
      return angleLeft - angleRight;
    });
  });

  const faces = [];
  const directedVisited = new Set();
  for (const edge of edges) {
    for (const [from, to] of [[edge.a, edge.b], [edge.b, edge.a]]) {
      const startKey = `${from.key}>${to.key}`;
      if (directedVisited.has(startKey)) continue;
      const points = [];
      const faceEdges = [];
      let currentFrom = from;
      let currentTo = to;
      let closed = false;
      let guard = 0;
      while (guard < edges.length * 2 + 4) {
        guard += 1;
        const directedKey = `${currentFrom.key}>${currentTo.key}`;
        if (directedVisited.has(directedKey)) {
          closed = directedKey === startKey;
          break;
        }
        directedVisited.add(directedKey);
        points.push(currentFrom.point);
        const traversed = currentFrom.outgoing.find((item) => item.to.key === currentTo.key);
        faceEdges.push(traversed ? edges[traversed.edgeIndex] : null);
        const outgoing = currentTo.outgoing;
        const reverseIndex = outgoing.findIndex((item) => item.to.key === currentFrom.key);
        if (reverseIndex < 0 || outgoing.length < 2) break;
        // Previous angular neighbour keeps the traversed face on the left.
        const next = outgoing[(reverseIndex - 1 + outgoing.length) % outgoing.length];
        currentFrom = currentTo;
        currentTo = next.to;
        if (currentFrom.key === from.key && currentTo.key === to.key) {
          closed = true;
          break;
        }
      }
      if (!closed || points.length < 3) continue;
      const centerlineArea = signedArea(points);
      if (centerlineArea <= minArea) continue; // negative winding is the unbounded exterior face.
      const centerlineValidation = validateRoomBoundary(points);
      if (!centerlineValidation.valid) continue;
      const edgeThicknesses = faceEdges.map((edge) => edge?.thicknesses?.length
        ? Math.max(...edge.thicknesses)
        : DEFAULTS.thickness);
      const innerBoundary = insetFaceBoundary(points, edgeThicknesses);
      const area = polygonArea(innerBoundary);
      if (area <= minArea) continue;
      const center = ringCentroid(innerBoundary);
      const wallIds = [...new Set(faceEdges.flatMap((edge) => edge?.wallIds || []))];
      const key = `${Math.round(center.x * 100)}:${Math.round(center.z * 100)}:${Math.round(area * 100)}`;
      if (!faces.some((face) => face.key === key)) faces.push({ key, boundary: { outer: innerBoundary, holes: [] }, areaM2: area, centroid: center, wallIds });
    }
  }
  return faces.sort((a, b) => a.centroid.z - b.centroid.z || a.centroid.x - b.centroid.x);
}

/** Maintain room labels for closed faces generated by the authored wall graph. */
export function syncWallDerivedRooms(document, levelId = null) {
  const current = normalizeSketchDocument(document);
  const faces = deriveClosedFacesFromWalls(current.walls, levelId);
  const generated = current.rooms.filter((room) => room.metadata?.generatedFromWalls === true && (!levelId || String(room.levelId) === String(levelId)));
  const used = new Set();
  const nextGenerated = faces.map((face, index) => {
    let best = null;
    generated.forEach((candidate) => {
      if (used.has(candidate.id)) return;
      const areaRatio = Math.min(candidateArea(candidate), face.areaM2) / Math.max(candidateArea(candidate), face.areaM2);
      const center = ringCentroid(candidate.boundary.outer);
      const dist = distance(center, face.centroid);
      const score = dist + (1 - areaRatio) * 0.5;
      if (areaRatio > 0.55 && dist < 1.5 && (!best || score < best.score)) best = { room: candidate, score };
    });
    const prior = best?.room;
    if (prior) used.add(prior.id);
    const level = current.levels.find((item) => String(item.id) === String(levelId)) || current.levels[0];
    return {
      id: prior?.id || createSketchId('room'),
      sourceRoomId: null,
      levelId: String(levelId || level?.id || 'level_0'),
      source: 'manual',
      name: prior?.name || `Room ${index + 1}`,
      type: prior?.type || 'customized',
      boundary: face.boundary,
      isBoundaryOverride: true,
      generateGeometry: false,
      wallHeight: prior?.wallHeight || 3,
      wallThickness: prior?.wallThickness || 0.12,
      floorThickness: prior?.floorThickness || 0.12,
      boundaryWallIds: face.wallIds,
      boundaryWallGlobalIds: [...new Set(face.wallIds
        .map((wallId) => current.walls.find((wall) => String(wall.id) === String(wallId))?.sourceGlobalId)
        .filter(Boolean))],
      revision: (prior?.revision || 0) + 1,
      metadata: {
        ...(prior?.metadata || {}),
        generatedFromWalls: true,
        wallFaceKey: face.key,
        wallIds: face.wallIds,
        boundaryWallIds: face.wallIds,
        boundaryWallGlobalIds: [...new Set(face.wallIds
          .map((wallId) => current.walls.find((wall) => String(wall.id) === String(wallId))?.sourceGlobalId)
          .filter(Boolean))],
      },
    };
  });
  const retained = current.rooms.filter((room) => room.metadata?.generatedFromWalls !== true || (levelId && String(room.levelId) !== String(levelId)));
  return withRevision(current, { rooms: [...retained, ...nextGenerated] });
}

function candidateArea(room) { return polygonArea(room?.boundary?.outer || []); }
function ringCentroid(ring) {
  if (!ring?.length) return { x: 0, z: 0 };
  let twiceArea = 0, x = 0, z = 0;
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length];
    const factor = point.x * next.z - next.x * point.z;
    twiceArea += factor;
    x += (point.x + next.x) * factor;
    z += (point.z + next.z) * factor;
  });
  if (Math.abs(twiceArea) < EPS) return ring.reduce((acc, point) => ({ x: acc.x + point.x / ring.length, z: acc.z + point.z / ring.length }), { x: 0, z: 0 });
  return { x: x / (3 * twiceArea), z: z / (3 * twiceArea) };
}

/** Returns a closed plan-view wall footprint polygon for SVG/Canvas rendering. */
export function wallOutlinePolygon(wall, miterLimit = 4) {
  const centerline = tessellateWall(wall, 0.12);
  if (centerline.length < 2) return [];
  const half = Math.max(0.025, finite(wall.thickness, DEFAULTS.thickness) / 2);
  const offsetSide = (sign) => centerline.map((point, index) => {
    const previous = centerline[Math.max(0, index - 1)];
    const next = centerline[Math.min(centerline.length - 1, index + 1)];
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const length = Math.hypot(dx, dz) || 1;
    const normal = { x: (-dz / length) * sign, z: (dx / length) * sign };
    if (index === 0 || index === centerline.length - 1) return { x: point.x + normal.x * half, z: point.z + normal.z * half };
    const prevDx = point.x - previous.x;
    const prevDz = point.z - previous.z;
    const nextDx = next.x - point.x;
    const nextDz = next.z - point.z;
    const prevLength = Math.hypot(prevDx, prevDz) || 1;
    const nextLength = Math.hypot(nextDx, nextDz) || 1;
    const n1 = { x: (-prevDz / prevLength) * sign, z: (prevDx / prevLength) * sign };
    const n2 = { x: (-nextDz / nextLength) * sign, z: (nextDx / nextLength) * sign };
    const mx = n1.x + n2.x;
    const mz = n1.z + n2.z;
    const miterLength = Math.hypot(mx, mz) || 1;
    const miter = { x: mx / miterLength, z: mz / miterLength };
    const denominator = Math.max(0.2, Math.abs(miter.x * n2.x + miter.z * n2.z));
    const distanceToMiter = Math.min(half / denominator, half * miterLimit);
    return { x: point.x + miter.x * distanceToMiter, z: point.z + miter.z * distanceToMiter };
  });
  const left = offsetSide(1);
  const right = offsetSide(-1).reverse();
  return [...left, ...right];
}

export function distanceToParametricWall(point, wall) {
  const points = tessellateWall(wall, 0.12);
  let best = { distance: Infinity, offset: 0, point: null };
  let accumulated = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length2 = dx * dx + dz * dz;
    const length = Math.sqrt(length2);
    if (length < EPS) continue;
    const ratio = clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / length2, 0, 1);
    const projected = { x: a.x + dx * ratio, z: a.z + dz * ratio };
    const d = distance(point, projected);
    if (d < best.distance) best = { distance: d, offset: accumulated + length * ratio, point: projected };
    accumulated += length;
  }
  return best;
}

export function updateHostedOpening(document, openingId, patch = {}) {
  const current = normalizeSketchDocument(document);
  const opening = current.openings.find((item) => item.id === openingId);
  if (!opening) return { document: current, error: 'The selected opening no longer exists.' };
  const wall = current.walls.find((item) => item.id === opening.hostWallId);
  if (!wall) return { document: current, error: 'The opening host wall no longer exists.' };
  if (wall.source === 'ifc') return { document: current, error: 'Imported IFC wall openings are read-only until that wall is adopted.' };
  if (wall.kind !== 'line') return { document: current, error: 'Curved-wall opening edits are not available yet.' };
  const candidate = {
    ...opening,
    ...patch,
    offset: finite(patch.offset, opening.offset),
    width: finite(patch.width, opening.width),
    height: finite(patch.height, opening.height),
    sillHeight: finite(patch.sillHeight, opening.sillHeight),
    revision: opening.revision + 1,
  };
  if (candidate.offset < 0 || candidate.width < 0.3 || candidate.offset + candidate.width > wallLength(wall) - 0.05 ||
      candidate.height <= 0.2 || candidate.sillHeight < 0 || candidate.sillHeight + candidate.height > wall.height + EPS) {
    return { document: current, error: 'The opening dimensions must fit inside the selected wall.' };
  }
  const overlaps = current.openings.some((item) => item.id !== openingId && item.hostWallId === opening.hostWallId &&
    candidate.offset < item.offset + item.width - EPS && candidate.offset + candidate.width > item.offset + EPS);
  if (overlaps) return { document: current, error: 'This edit would overlap another door or window on the same wall.' };
  const openings = current.openings.map((item) => item.id === openingId ? candidate : item);
  return { document: withRevision(current, { openings }), opening: candidate, error: null };
}

export function deleteHostedOpening(document, openingId) {
  const current = normalizeSketchDocument(document);
  return withRevision(current, { openings: current.openings.filter((opening) => opening.id !== openingId) });
}

/** Split a straight wall at a measured distance. Openings are rehosted to the
 * resulting segment; an opening crossing the cut prevents the operation. */
export function splitParametricWall(document, wallId, offset) {
  const current = normalizeSketchDocument(document);
  const wall = current.walls.find((item) => item.id === wallId);
  if (!wall || wall.deleted) return { document: current, walls: [], error: 'The selected wall no longer exists.' };
  if (wall.locked) return { document: current, walls: [], error: 'Unlock this wall before splitting it.' };
  if (wall.kind !== 'line') return { document: current, walls: [], error: 'Only straight walls can be split in this version.' };
  if (wall.source === 'ifc' && wall.adopted !== true) return { document: current, walls: [], error: 'Adopt the IFC wall before splitting it.' };
  const length = wallLength(wall);
  const cut = finite(offset, NaN);
  if (!Number.isFinite(cut) || cut < 0.1 || cut > length - 0.1) return { document: current, walls: [], error: 'Choose a split point at least 10 cm from either end.' };
  const hosted = current.openings.filter((opening) => opening.hostWallId === wallId);
  if (hosted.some((opening) => opening.offset < cut - 1e-5 && opening.offset + opening.width > cut + 1e-5)) {
    return { document: current, walls: [], error: 'The split crosses a door or window. Move the opening first.' };
  }
  const splitPoint = wallPointAt(wall, cut / length);
  const secondId = createSketchId('wall');
  const firstWall = normalizeParametricWall({ ...wall, end: splitPoint, revision: wall.revision + 1, ...(wall.source === 'ifc' ? { geometryEdited: true } : {}) });
  const secondWall = normalizeParametricWall({
    ...wall,
    id: secondId,
    start: splitPoint,
    end: wall.end,
    source: 'manual',
    sourceGlobalId: null,
    sourceExpressId: null,
    sourceName: null,
    sourceIfcType: null,
    sourceOpeningRelationshipCount: 0,
    openingMigrationStatus: 'split-from-adopted-wall',
    adopted: false,
    geometryEdited: false,
    deleted: false,
    locked: false,
    visible: wall.visible !== false,
    revision: 1,
  });
  if (!firstWall || !secondWall) return { document: current, walls: [], error: 'The split would create an invalid wall segment.' };
  const openings = current.openings.map((opening) => {
    if (opening.hostWallId !== wallId || opening.offset + opening.width <= cut + 1e-5) return opening;
    return { ...opening, hostWallId: secondId, offset: opening.offset - cut, revision: opening.revision + 1 };
  });
  const walls = current.walls.map((item) => item.id === wallId ? firstWall : item).concat(secondWall);
  const next = withRevision(current, { walls, openings });
  return { document: next, walls: [firstWall, secondWall], splitPoint, error: null };
}

function sameWallStyle(a, b) {
  const left = a?.displayStyle?.diffuse;
  const right = b?.displayStyle?.diffuse;
  if (!left && !right) return true;
  if (!left || !right) return false;
  return left.every((value, index) => Math.abs(value - right[index]) < 0.015);
}

/** Merge two collinear, compatible straight wall segments that share an endpoint. */
export function mergeParametricWalls(document, firstWallId, secondWallId, tolerance = 0.015) {
  const current = normalizeSketchDocument(document);
  const first = current.walls.find((wall) => wall.id === firstWallId);
  const second = current.walls.find((wall) => wall.id === secondWallId);
  if (!first || !second || first.id === second.id || first.deleted || second.deleted) return { document: current, wall: null, error: 'Select two different existing walls.' };
  if (first.locked || second.locked) return { document: current, wall: null, error: 'Unlock both walls before merging them.' };
  if (first.kind !== 'line' || second.kind !== 'line') return { document: current, wall: null, error: 'Only straight walls can be merged.' };
  if (first.source === 'ifc' && first.adopted !== true) return { document: current, wall: null, error: 'Adopt the first IFC wall before merging.' };
  if (second.source === 'ifc' && second.adopted !== true) return { document: current, wall: null, error: 'Adopt the second IFC wall before merging.' };
  if (String(first.levelId) !== String(second.levelId) || first.wallType !== second.wallType ||
      Math.abs(first.thickness - second.thickness) > 0.002 || Math.abs(first.height - second.height) > 0.01 ||
      Math.abs(first.baseY - second.baseY) > 0.01 || !sameWallStyle(first, second)) {
    return { document: current, wall: null, error: 'Walls must share a floor, type, thickness, height and finish to merge.' };
  }
  if (first.source === 'ifc' && second.source === 'ifc' && first.sourceGlobalId !== second.sourceGlobalId) {
    return { document: current, wall: null, error: 'Two different IFC GlobalIds cannot be merged until composite source mapping is supported.' };
  }
  const pairs = [
    { a: first.start, b: second.start, outerA: first.end, outerB: second.end },
    { a: first.start, b: second.end, outerA: first.end, outerB: second.start },
    { a: first.end, b: second.start, outerA: first.start, outerB: second.end },
    { a: first.end, b: second.end, outerA: first.start, outerB: second.start },
  ];
  const connected = pairs.find((pair) => distance(pair.a, pair.b) <= tolerance);
  if (!connected) return { document: current, wall: null, error: 'Walls must share an endpoint to merge.' };
  const start = connected.outerA;
  const end = connected.outerB;
  const totalLength = distance(start, end);
  if (totalLength < 0.1) return { document: current, wall: null, error: 'The merged wall would be too short.' };
  const shared = { x: (connected.a.x + connected.b.x) / 2, z: (connected.a.z + connected.b.z) / 2 };
  const ux = (end.x - start.x) / totalLength;
  const uz = (end.z - start.z) / totalLength;
  const projectedShared = (shared.x - start.x) * ux + (shared.z - start.z) * uz;
  const crossTrack = Math.abs((shared.x - start.x) * uz - (shared.z - start.z) * ux);
  if (crossTrack > tolerance || projectedShared < 0.01 || projectedShared > totalLength - 0.01 ||
      Math.abs((distance(start, shared) + distance(shared, end)) - totalLength) > tolerance * 2) {
    return { document: current, wall: null, error: 'Walls are not collinear or overlap; align their endpoints before merging.' };
  }
  const primary = first.source === 'ifc' ? first : second.source === 'ifc' ? second : first;
  const candidate = normalizeParametricWall({
    ...primary,
    start: { ...start },
    end: { ...end },
    revision: primary.revision + 1,
    ...(primary.source === 'ifc' ? { geometryEdited: true } : {}),
  });
  if (!candidate) return { document: current, wall: null, error: 'The merged wall is invalid.' };
  const mergedOpeningList = current.openings.filter((opening) => opening.hostWallId === first.id || opening.hostWallId === second.id).map((opening) => {
    const host = opening.hostWallId === first.id ? first : second;
    const originalStart = wallPointAt(host, opening.offset / wallLength(host));
    const newOffset = (originalStart.x - start.x) * ux + (originalStart.z - start.z) * uz;
    return { ...opening, hostWallId: candidate.id, offset: Math.max(0, newOffset), revision: opening.revision + 1 };
  });
  const ordered = [...mergedOpeningList].sort((a, b) => a.offset - b.offset);
  if (ordered.some((opening, index) => opening.offset + opening.width > totalLength + 0.01 || (index > 0 && ordered[index - 1].offset + ordered[index - 1].width > opening.offset + 0.005))) {
    return { document: current, wall: null, error: 'The merged walls would create overlapping or out-of-bounds openings.' };
  }
  const remainingWalls = current.walls.filter((wall) => wall.id !== first.id && wall.id !== second.id);
  const walls = [...remainingWalls, candidate];
  const openings = current.openings.filter((opening) => opening.hostWallId !== first.id && opening.hostWallId !== second.id).concat(mergedOpeningList);
  return { document: withRevision(current, { walls, openings }), wall: candidate, removedWallIds: [first.id, second.id].filter((id) => id !== candidate.id), error: null };
}

/** Align a target straight wall to the reference wall's centreline while
 * preserving the target length. This mirrors CAD-style line alignment: the
 * target is translated onto the reference axis, not merely rotated in place. */
export function alignParametricWallDirection(document, targetWallId, referenceWallId) {
  const current = normalizeSketchDocument(document);
  const target = current.walls.find((wall) => wall.id === targetWallId);
  const reference = current.walls.find((wall) => wall.id === referenceWallId);
  if (!target || !reference || target.id === reference.id) return { document: current, wall: null, error: 'Select a target wall and a different reference wall.' };
  if (target.locked) return { document: current, wall: null, error: 'Unlock the target wall before aligning it.' };
  if (target.kind !== 'line' || reference.kind !== 'line') return { document: current, wall: null, error: 'Direction alignment currently supports straight walls only.' };
  if (target.source === 'ifc' && target.adopted !== true) return { document: current, wall: null, error: 'Adopt the target IFC wall before aligning it.' };
  const targetLength = wallLength(target);
  const refLength = wallLength(reference);
  if (targetLength < 0.05 || refLength < 0.05) return { document: current, wall: null, error: 'Both walls need valid lengths.' };
  let ux = (reference.end.x - reference.start.x) / refLength;
  let uz = (reference.end.z - reference.start.z) / refLength;
  const targetDx = target.end.x - target.start.x;
  const targetDz = target.end.z - target.start.z;
  if (targetDx * ux + targetDz * uz < 0) { ux *= -1; uz *= -1; }
  const targetCenter = { x: (target.start.x + target.end.x) / 2, z: (target.start.z + target.end.z) / 2 };
  const projection = (targetCenter.x - reference.start.x) * ux + (targetCenter.z - reference.start.z) * uz;
  const alignedCenter = { x: reference.start.x + ux * projection, z: reference.start.z + uz * projection };
  const nextStart = { x: alignedCenter.x - ux * targetLength / 2, z: alignedCenter.z - uz * targetLength / 2 };
  const nextEnd = { x: alignedCenter.x + ux * targetLength / 2, z: alignedCenter.z + uz * targetLength / 2 };
  return updateParametricWall(current, target.id, { start: nextStart, end: nextEnd });
}

/** Reflect editable walls and manual room regions around the current level's
 * centreline. Optionally use the complete IFC bounds so sparse authored subsets
 * do not produce an unexpectedly small flip centre. Source IFC bytes stay intact. */
export function flipParametricFloorPlan(document, levelId, axis = 'x', referenceBounds = null) {
  const current = normalizeSketchDocument(document);
  if (!['x', 'z'].includes(axis)) return { document: current, flippedWalls: 0, error: 'Choose the X or Z axis.' };
  const levelWalls = current.walls.filter((wall) => wall.levelId === String(levelId) && wall.deleted !== true && (wall.source !== 'ifc' || wall.adopted));
  const points = levelWalls.flatMap((wall) => wall.kind === 'arc' ? tessellateWall(wall, 0.2) : [wall.start, wall.end]);
  if (!points.length) return { document: current, flippedWalls: 0, error: 'There are no editable walls on this floor.' };
  const refMin = axis === 'x' ? Number(referenceBounds?.minX) : Number(referenceBounds?.minZ);
  const refMax = axis === 'x' ? Number(referenceBounds?.maxX) : Number(referenceBounds?.maxZ);
  const hasReferenceBounds = Number.isFinite(refMin) && Number.isFinite(refMax) && refMax > refMin;
  const center = hasReferenceBounds
    ? (refMin + refMax) / 2
    : axis === 'x'
      ? (Math.min(...points.map((point) => point.x)) + Math.max(...points.map((point) => point.x))) / 2
      : (Math.min(...points.map((point) => point.z)) + Math.max(...points.map((point) => point.z))) / 2;
  const reflect = (point) => axis === 'x' ? ({ x: 2 * center - point.x, z: point.z }) : ({ x: point.x, z: 2 * center - point.z });
  let flippedWalls = 0;
  const walls = current.walls.map((wall) => {
    if (wall.levelId !== String(levelId) || wall.deleted || (wall.source === 'ifc' && !wall.adopted)) return wall;
    if (wall.locked) return wall;
    const next = { ...wall, start: reflect(wall.start), end: reflect(wall.end), revision: wall.revision + 1 };
    if (wall.kind === 'arc') {
      next.center = reflect(wall.center);
      next.startAngle = axis === 'x' ? Math.PI - wall.startAngle : -wall.startAngle;
      next.sweepRadians = -wall.sweepRadians;
    }
    if (wall.source === 'ifc') next.geometryEdited = true;
    flippedWalls += 1;
    return next;
  });
  if (!flippedWalls) return { document: current, flippedWalls: 0, error: 'All walls on this floor are locked or read-only.' };
  const rooms = current.rooms.map((room) => {
    if (room.levelId !== String(levelId) || room.source !== 'manual') return room;
    const reflectRing = (ring) => (Array.isArray(ring) ? ring.map(reflect) : []);
    return { ...room, boundary: { outer: reflectRing(room.boundary.outer), holes: (room.boundary.holes || []).map(reflectRing) }, revision: room.revision + 1 };
  });
  return { document: withRevision(current, { walls, rooms }), flippedWalls, error: null };
}

/** Split a room polygon by an infinite line defined by two user-selected points. */
export function splitRoomRegionByLine(points, lineStart, lineEnd) {
  if (!Array.isArray(points) || points.length < 3 || !lineStart || !lineEnd || distance(lineStart, lineEnd) < 0.01) {
    return { regions: [], error: 'Choose two distinct points to define a room split.' };
  }
  const signed = (point) => ((lineEnd.x - lineStart.x) * (point.z - lineStart.z)) - ((lineEnd.z - lineStart.z) * (point.x - lineStart.x));
  const clip = (sign) => {
    const output = [];
    for (let index = 0; index < points.length; index += 1) {
      const currentPoint = points[index];
      const nextPoint = points[(index + 1) % points.length];
      const currentValue = signed(currentPoint) * sign;
      const nextValue = signed(nextPoint) * sign;
      const currentInside = currentValue >= -1e-8;
      const nextInside = nextValue >= -1e-8;
      if (currentInside) output.push({ ...currentPoint });
      if (currentInside !== nextInside) {
        const ratio = currentValue / (currentValue - nextValue);
        output.push({ x: currentPoint.x + (nextPoint.x - currentPoint.x) * ratio, z: currentPoint.z + (nextPoint.z - currentPoint.z) * ratio });
      }
    }
    const deduped = output.filter((point, index) => index === 0 || distance(point, output[index - 1]) > 1e-5);
    if (deduped.length > 1 && distance(deduped[0], deduped[deduped.length - 1]) < 1e-5) deduped.pop();
    return deduped;
  };
  const first = clip(1);
  const second = clip(-1);
  const firstCheck = validateRoomBoundary(first);
  const secondCheck = validateRoomBoundary(second);
  if (!firstCheck.valid || !secondCheck.valid) return { regions: [], error: 'The split line must pass completely through the room and create two valid regions.' };
  const originalArea = Math.abs(polygonArea(points));
  const splitArea = firstCheck.areaM2 + secondCheck.areaM2;
  if (Math.abs(splitArea - originalArea) > Math.max(0.05, originalArea * 0.01)) return { regions: [], error: 'The split did not preserve the original room area.' };
  return { regions: [first, second], areaM2: [firstCheck.areaM2, secondCheck.areaM2], error: null };
}
