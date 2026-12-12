import { validateRoomBoundary } from './sketchDocument.mjs';

const finite = (value) => Number.isFinite(Number(value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const cross2 = (a, b) => (a.x * b.z) - (a.z * b.x);
const dot2 = (a, b) => (a.x * b.x) + (a.z * b.z);
const subtract = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const addScaled = (point, direction, scale) => ({ x: point.x + direction.x * scale, z: point.z + direction.z * scale });
const length2 = (point) => Math.hypot(point.x, point.z);

function uniquePoints(points, tolerance = 1e-5) {
  const result = [];
  for (const point of points) {
    if (!finite(point?.x) || !finite(point?.z)) continue;
    const normalized = { x: Number(point.x), z: Number(point.z) };
    if (!result.some((candidate) => distance(candidate, normalized) <= tolerance)) result.push(normalized);
  }
  return result;
}

function canonicalDirection(direction) {
  const length = length2(direction);
  if (length < 1e-9) return null;
  let result = { x: direction.x / length, z: direction.z / length };
  if (result.x < -1e-8 || (Math.abs(result.x) <= 1e-8 && result.z < 0)) {
    result = { x: -result.x, z: -result.z };
  }
  return result;
}

/**
 * Estimate a wall centreline and thickness from the actual IFC horizontal
 * section. Short wall fragments are intentionally accepted here: they are
 * grouped with adjoining collinear fragments before room-loop validation.
 */
export function estimateIfcWallAxis(section, {
  minLength = 0.12,
  minAspectRatio = 1.12,
} = {}) {
  const points = uniquePoints((section?.paths || []).flatMap((path) => path?.points || []));
  if (points.length < 4) return { wall: null, error: 'This IFC section has insufficient wall geometry.' };

  const center = points.reduce((sum, point) => ({
    x: sum.x + point.x / points.length,
    z: sum.z + point.z / points.length,
  }), { x: 0, z: 0 });
  let xx = 0;
  let zz = 0;
  let xz = 0;
  for (const point of points) {
    const dx = point.x - center.x;
    const dz = point.z - center.z;
    xx += dx * dx;
    zz += dz * dz;
    xz += dx * dz;
  }

  const angle = 0.5 * Math.atan2(2 * xz, xx - zz);
  let axis = { x: Math.cos(angle), z: Math.sin(angle) };
  let normal = { x: -axis.z, z: axis.x };
  const project = (point, vector) => (point.x - center.x) * vector.x + (point.z - center.z) * vector.z;
  let along = points.map((point) => project(point, axis));
  let across = points.map((point) => project(point, normal));
  let length = Math.max(...along) - Math.min(...along);
  let thickness = Math.max(...across) - Math.min(...across);

  if (thickness > length) {
    [axis, normal] = [normal, { x: -axis.x, z: -axis.z }];
    along = points.map((point) => project(point, axis));
    across = points.map((point) => project(point, normal));
    length = Math.max(...along) - Math.min(...along);
    thickness = Math.max(...across) - Math.min(...across);
  }

  if (!Number.isFinite(length) || !Number.isFinite(thickness)
    || length < minLength || thickness < 0.025 || thickness > 1.5
    || length / Math.max(thickness, 1e-6) < minAspectRatio) {
    return { wall: null, error: 'This selected element is too small or does not look like a wall fragment.' };
  }

  const minAlong = Math.min(...along);
  const maxAlong = Math.max(...along);
  const minAcross = Math.min(...across);
  const maxAcross = Math.max(...across);
  const acrossCenter = (minAcross + maxAcross) / 2;
  const centerlinePoint = (alongValue) => addScaled(addScaled(center, axis, alongValue), normal, acrossCenter);
  const start = centerlinePoint(minAlong);
  const end = centerlinePoint(maxAlong);
  const direction = canonicalDirection(subtract(end, start));

  return {
    wall: {
      globalId: String(section.globalId || ''),
      name: section.name || section.ifcType || 'IFC wall',
      start,
      end,
      direction,
      thickness,
      length,
      source: section.source || 'ifc',
    },
    error: null,
  };
}

function fragmentRelationship(first, second, {
  angleToleranceRadians,
  lateralTolerance,
  maxFragmentGap,
}) {
  const dot = Math.abs(dot2(first.direction, second.direction));
  if (dot < Math.cos(angleToleranceRadians)) return null;

  const axis = first.direction;
  const normal = { x: -axis.z, z: axis.x };
  const firstCenter = midpoint(first.start, first.end);
  const secondCenter = midpoint(second.start, second.end);
  const lateralOffset = Math.abs(dot2(subtract(secondCenter, firstCenter), normal));
  const allowedOffset = Math.max(lateralTolerance, (first.thickness + second.thickness) * 0.75);
  if (lateralOffset > allowedOffset) return null;

  const project = (point) => dot2(subtract(point, firstCenter), axis);
  const firstInterval = [project(first.start), project(first.end)].sort((a, b) => a - b);
  const secondInterval = [project(second.start), project(second.end)].sort((a, b) => a - b);
  const gap = Math.max(0, Math.max(firstInterval[0], secondInterval[0]) - Math.min(firstInterval[1], secondInterval[1]));
  if (gap > maxFragmentGap) return null;
  return { gap, lateralOffset, angleRadians: Math.acos(Math.min(1, dot)) };
}

function mergeCollinearWallFragments(walls, {
  maxFragmentGap = 2.2,
  collinearOffsetTolerance = 0.24,
  collinearAngleToleranceDegrees = 8,
} = {}) {
  const parent = walls.map((_, index) => index);
  const find = (index) => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  const unite = (first, second) => {
    const rootA = find(first);
    const rootB = find(second);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  const angleToleranceRadians = (collinearAngleToleranceDegrees * Math.PI) / 180;
  const links = [];

  for (let first = 0; first < walls.length; first += 1) {
    for (let second = first + 1; second < walls.length; second += 1) {
      const relation = fragmentRelationship(walls[first], walls[second], {
        angleToleranceRadians,
        lateralTolerance: collinearOffsetTolerance,
        maxFragmentGap,
      });
      if (relation) links.push({ first, second, ...relation });
    }
  }

  // Prefer the closest fragments first. This reduces accidental transitive
  // joins where a selected parallel wall is near, but not part of, a wall run.
  links.sort((a, b) => (a.gap + a.lateralOffset) - (b.gap + b.lateralOffset));
  for (const link of links) unite(link.first, link.second);

  const clusters = new Map();
  walls.forEach((wall, index) => {
    const root = find(index);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(wall);
  });

  const runs = [...clusters.values()].map((members, index) => {
    const referenceDirection = members[0].direction;
    let directionSum = { x: 0, z: 0 };
    let centerSum = { x: 0, z: 0 };
    let totalWeight = 0;
    const wallIds = [];
    for (const member of members) {
      let direction = member.direction;
      if (dot2(direction, referenceDirection) < 0) direction = { x: -direction.x, z: -direction.z };
      const weight = Math.max(member.length, 0.1);
      directionSum = { x: directionSum.x + direction.x * weight, z: directionSum.z + direction.z * weight };
      const center = midpoint(member.start, member.end);
      centerSum = { x: centerSum.x + center.x * weight, z: centerSum.z + center.z * weight };
      totalWeight += weight;
      if (member.globalId) wallIds.push(member.globalId);
    }

    const direction = canonicalDirection(directionSum) || referenceDirection;
    const normal = { x: -direction.z, z: direction.x };
    const center = { x: centerSum.x / totalWeight, z: centerSum.z / totalWeight };
    const projections = members.flatMap((member) => [
      dot2(subtract(member.start, center), direction),
      dot2(subtract(member.end, center), direction),
    ]);
    const minAlong = Math.min(...projections);
    const maxAlong = Math.max(...projections);
    const thicknesses = members.map((member) => member.thickness).sort((a, b) => a - b);
    const thickness = thicknesses[Math.floor(thicknesses.length / 2)];
    return {
      id: `wall-run-${index + 1}`,
      name: members.map((member) => member.name).filter(Boolean).slice(0, 3).join(' / ') || 'Wall run',
      start: addScaled(center, direction, minAlong),
      end: addScaled(center, direction, maxAlong),
      direction,
      normal,
      thickness,
      length: maxAlong - minAlong,
      wallGlobalIds: [...new Set(wallIds)],
      fragmentCount: members.length,
      sourceWalls: members,
    };
  });

  return runs.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

function orientWall(wall, reverse) {
  return reverse
    ? { ...wall, start: wall.end, end: wall.start, direction: { x: -wall.direction.x, z: -wall.direction.z } }
    : wall;
}

function runProjectionOverflow(wall, point) {
  const runLength = distance(wall.start, wall.end);
  const projected = dot2(subtract(point, wall.start), wall.direction);
  return {
    before: Math.max(0, -projected),
    after: Math.max(0, projected - runLength),
    total: Math.max(0, -projected) + Math.max(0, projected - runLength),
  };
}

function findWallCorner(first, second) {
  const cross = Math.abs(cross2(first.direction, second.direction));
  if (cross < Math.sin((12 * Math.PI) / 180)) return null;
  return lineIntersection(
    { point: first.start, direction: first.direction },
    { point: second.start, direction: second.direction },
  );
}

function evaluateWallRunBetweenCorners(previous, current, next, maxCornerExtension) {
  const beforeCorner = findWallCorner(previous, current);
  const afterCorner = findWallCorner(current, next);
  if (!beforeCorner || !afterCorner) return null;

  const beforeOverflow = runProjectionOverflow(current, beforeCorner);
  const afterOverflow = runProjectionOverflow(current, afterCorner);
  if (beforeOverflow.total > maxCornerExtension || afterOverflow.total > maxCornerExtension) return null;

  const span = Math.abs(dot2(subtract(afterCorner, beforeCorner), current.direction));
  if (!Number.isFinite(span) || span < 0.35) return null;

  const direction = dot2(subtract(afterCorner, beforeCorner), current.direction) >= 0
    ? current.direction
    : { x: -current.direction.x, z: -current.direction.z };
  return {
    beforeCorner,
    afterCorner,
    direction,
    span,
    beforeExtension: beforeOverflow.total,
    afterExtension: afterOverflow.total,
    score: beforeOverflow.total ** 2 + afterOverflow.total ** 2,
  };
}

/**
 * Find a closed polygon from selected wall *lines*, rather than demanding that
 * every IFC mesh endpoint coincide with the next wall. This supports:
 * - a continuous exterior wall that passes through a room corner (T-junction),
 * - doorway openings located close to a corner,
 * - one physical wall split into several IFC sections,
 * - unequal wall runs and non-rectangular rooms.
 *
 * A selected run must cover the interval between its two adjoining line
 * intersections, allowing only maxCornerExtension beyond either run end.
 */
function findBestClosedOrder(walls, maxCornerExtension) {
  if (walls.length < 3) return null;
  if (walls.length > 12) return { tooManyRuns: true };

  const MAX_SEARCH_STATES = 60000;
  let exploredStates = 0;
  let best = null;
  const used = new Set([0]);

  const inspectCycle = (ordered) => {
    const segments = ordered.map((wall, index) => evaluateWallRunBetweenCorners(
      ordered[(index + ordered.length - 1) % ordered.length],
      wall,
      ordered[(index + 1) % ordered.length],
      maxCornerExtension,
    ));
    if (segments.some((segment) => !segment)) return;

    const corners = segments.map((segment) => segment.beforeCorner);
    const centrelineValidation = validateRoomBoundary(corners);
    if (!centrelineValidation.valid) return;

    const score = segments.reduce((sum, segment) => sum + segment.score, 0);
    const maxExtension = Math.max(...segments.flatMap((segment) => [segment.beforeExtension, segment.afterExtension]));
    if (best && score >= best.score - 1e-9) return;

    const orderedWalls = ordered.map((wall, index) => ({
      ...wall,
      start: segments[index].beforeCorner,
      end: segments[index].afterCorner,
      direction: segments[index].direction,
      length: segments[index].span,
    }));
    best = {
      walls: orderedWalls,
      corners,
      junctions: segments.map((segment, index) => ({
        point: segment.afterCorner,
        firstExtension: segment.afterExtension,
        secondExtension: segments[(index + 1) % segments.length].beforeExtension,
      })),
      score,
      maxExtension,
    };
  };

  const search = (ordered) => {
    exploredStates += 1;
    if (exploredStates > MAX_SEARCH_STATES) return;
    if (ordered.length === walls.length) {
      inspectCycle(ordered);
      return;
    }

    const previous = ordered[ordered.length - 1];
    const candidates = [];
    for (let index = 1; index < walls.length; index += 1) {
      if (used.has(index)) continue;
      const candidate = walls[index];
      // As soon as three runs are present, validate that the middle run can
      // physically span the two corners formed by its neighbouring lines.
      let localScore = 0;
      if (ordered.length >= 2) {
        const middle = ordered[ordered.length - 1];
        const segment = evaluateWallRunBetweenCorners(ordered[ordered.length - 2], middle, candidate, maxCornerExtension);
        if (!segment) continue;
        localScore = segment.score;
      } else if (!findWallCorner(previous, candidate)) {
        continue;
      }
      candidates.push({ index, candidate, localScore });
    }
    candidates.sort((a, b) => a.localScore - b.localScore);
    for (const option of candidates) {
      if (exploredStates > MAX_SEARCH_STATES) break;
      if (best && option.localScore > best.score) continue;
      used.add(option.index);
      search([...ordered, option.candidate]);
      used.delete(option.index);
    }
  };

  // Anchoring the first run removes rotational duplicates. The geometric
  // polygon validation rejects reverse/inside-out or self-crossing candidates.
  search([walls[0]]);
  if (exploredStates > MAX_SEARCH_STATES && !best) return { searchLimitReached: true };
  return best;
}

function lineIntersection(first, second) {
  const denominator = cross2(first.direction, second.direction);
  if (Math.abs(denominator) < 1e-5) return null;
  const delta = subtract(second.point, first.point);
  const amount = cross2(delta, second.direction) / denominator;
  const point = addScaled(first.point, first.direction, amount);
  return finite(point.x) && finite(point.z) ? point : null;
}

function signedArea(points) {
  return points.reduce((sum, point, index) => sum + cross2(point, points[(index + 1) % points.length]), 0) / 2;
}

/**
 * Creates an inward-offset room boundary from any number of selected IFC wall
 * fragments. Collinear fragments are merged into wall runs; small gaps on the
 * same run (for example a door opening or split IFC mesh) are bridged. Three
 * or more non-parallel runs can describe a room, including polygonal rooms.
 */
export function deriveRoomBoundaryFromIfcWalls(
  wallSections,
  selectedGlobalIds,
  {
    endpointTolerance = 0.75,
    maxCornerExtension = 1.8,
    maxFragmentGap = 2.2,
    collinearOffsetTolerance = 0.24,
    collinearAngleToleranceDegrees = 8,
    minAreaM2 = 0.5,
    maxAreaM2 = 1000,
  } = {},
) {
  const ids = [...new Set((Array.isArray(selectedGlobalIds) ? selectedGlobalIds : [])
    .map((id) => String(id || '').trim()).filter(Boolean))];
  const baseDiagnostics = { selectedSegmentCount: ids.length, wallRunCount: 0, mergedFragmentCount: 0, wallRuns: [] };
  if (ids.length < 3) return {
    boundary: null,
    error: 'Select at least three wall segments around the room. Segments along the same straight wall are grouped automatically.',
    diagnostics: baseDiagnostics,
  };
  if (ids.length > 40) return {
    boundary: null,
    error: 'Too many wall segments are selected. Clear the selection and choose only the wall pieces that bound this room.',
    diagnostics: baseDiagnostics,
  };

  const byId = new Map((Array.isArray(wallSections) ? wallSections : []).map((section) => [String(section?.globalId || ''), section]));
  const selected = ids.map((id) => byId.get(id));
  if (selected.some((section) => !section)) return {
    boundary: null,
    error: 'One or more selected IFC wall segments are no longer available on this floor. Clear the selection and try again.',
    diagnostics: baseDiagnostics,
  };

  const estimates = selected.map((section) => estimateIfcWallAxis(section));
  const invalid = estimates.find((result) => !result.wall);
  if (invalid) return { boundary: null, error: invalid.error, diagnostics: baseDiagnostics };

  const runs = mergeCollinearWallFragments(estimates.map((result) => result.wall), {
    maxFragmentGap,
    collinearOffsetTolerance,
    collinearAngleToleranceDegrees,
  });
  const diagnostics = {
    ...baseDiagnostics,
    wallRunCount: runs.length,
    mergedFragmentCount: ids.length - runs.length,
    wallRuns: runs.map((run) => ({
      name: run.name,
      length: run.length,
      thickness: run.thickness,
      fragmentCount: run.fragmentCount,
      wallGlobalIds: run.wallGlobalIds,
    })),
  };

  if (runs.length < 3) return {
    boundary: null,
    error: `The ${ids.length} selected segment(s) currently form ${runs.length} wall run(s). Select the remaining wall runs around the room. Doorway gaps and collinear split sections are grouped automatically.`,
    diagnostics,
  };
  if (runs.length > 12) return {
    boundary: null,
    error: `The selection forms ${runs.length} separate wall runs. Keep one room boundary selected (up to 12 sides) and remove unrelated walls.`,
    diagnostics,
  };

  // Keep the legacy endpointTolerance option as a lower bound for callers
  // that explicitly tune it, while allowing a larger corner intersection
  // extension for real IFC openings and continuous exterior walls.
  const cornerTolerance = Math.max(endpointTolerance, maxCornerExtension);
  const cycle = findBestClosedOrder(runs, cornerTolerance);
  if (!cycle || cycle.tooManyRuns || cycle.searchLimitReached) return {
    boundary: null,
    error: cycle?.searchLimitReached
      ? 'Too many possible wall combinations were found. Remove unrelated wall selections and keep the pieces belonging to one room.'
      : `The ${runs.length} selected wall runs do not form one closed room boundary. Check whether a neighbouring wall was selected or a boundary wall is missing. The algorithm now uses wall-centreline intersections and can bridge up to ${cornerTolerance.toFixed(2)} m beyond a wall-run end.`,
    diagnostics,
  };

  const centrelineVertices = cycle.corners;

  const centrelineArea = signedArea(centrelineVertices);
  if (Math.abs(centrelineArea) < minAreaM2) return { boundary: null, error: 'The selected wall loop is too small or collapsed.', diagnostics };

  const offsetLines = cycle.walls.map((wall, index) => {
    const direction = wall.direction;
    const inward = centrelineArea > 0
      ? { x: -direction.z, z: direction.x }
      : { x: direction.z, z: -direction.x };
    const centre = midpoint(wall.start, wall.end);
    return {
      point: addScaled(centre, inward, wall.thickness / 2),
      direction,
    };
  });
  const boundary = offsetLines.map((line, index) => (
    lineIntersection(offsetLines[(index + offsetLines.length - 1) % offsetLines.length], line)
  ));
  if (boundary.some((point) => !point)) return {
    boundary: null,
    error: 'The selected wall thicknesses do not produce stable inside room corners.',
    diagnostics,
  };

  const validation = validateRoomBoundary(boundary);
  if (!validation.valid) return { boundary: null, error: `The derived room boundary is invalid: ${validation.reason}`, diagnostics };
  if (validation.areaM2 < minAreaM2 || validation.areaM2 > maxAreaM2) {
    return {
      boundary: null,
      error: `The derived room area (${validation.areaM2.toFixed(2)} m²) is outside the allowed range (${minAreaM2}–${maxAreaM2} m²).`,
      diagnostics,
    };
  }

  const wallGlobalIds = [...new Set(cycle.walls.flatMap((wall) => wall.wallGlobalIds || []))];
  return {
    boundary,
    areaM2: validation.areaM2,
    wallGlobalIds,
    diagnostics: {
      ...diagnostics,
      centrelineAreaM2: Math.abs(centrelineArea),
      wallThicknesses: cycle.walls.map((wall) => wall.thickness),
      maxEndpointGap: null,
      maxCornerExtension: cycle.maxExtension,
      cornerJoins: cycle.junctions.map((corner, index) => ({
        afterWallRun: cycle.walls[index].id,
        beforeWallRun: cycle.walls[(index + 1) % cycle.walls.length].id,
        x: corner.point.x,
        z: corner.point.z,
        firstExtensionM: corner.firstExtension,
        secondExtensionM: corner.secondExtension,
      })),
      orderedWallRuns: cycle.walls.map((wall) => wall.id),
    },
    error: null,
  };
}
