const EPSILON = 1e-8;

export const DEFAULT_SMART_OBJECT_SETTINGS = Object.freeze({
  enabled: true,
  gridSnap: true,
  gridSize: 0.05,
  wallSnap: true,
  wallSnapDistance: 0.18,
  objectSnap: true,
  objectSnapDistance: 0.12,
  objectSnapGap: 0.04,
  floorSnap: false,
  preventOverlap: true,
  keepInsideRoom: false,
  rotationSnap: true,
  rotationStep: 15,
  collisionClearance: 0.015,
});

const finite = (value, fallback = 0) => (
  Number.isFinite(Number(value)) ? Number(value) : fallback
);

const vector3 = (value, fallback = [0, 0, 0]) => (
  (Array.isArray(value) || ArrayBuffer.isView(value)) && value.length >= 3
    ? Array.from(value).slice(0, 3).map((entry, index) => finite(entry, fallback[index]))
    : [...fallback]
);

export const normalizeSmartObjectSettings = (settings = {}) => {
  const source = { ...DEFAULT_SMART_OBJECT_SETTINGS, ...(settings || {}) };
  const gridSize = Math.min(1, Math.max(0.005, finite(source.gridSize, DEFAULT_SMART_OBJECT_SETTINGS.gridSize)));
  const rotationStep = [1, 5, 10, 15, 30, 45, 90].includes(Number(source.rotationStep))
    ? Number(source.rotationStep)
    : DEFAULT_SMART_OBJECT_SETTINGS.rotationStep;
  return {
    enabled: source.enabled !== false,
    gridSnap: source.gridSnap !== false,
    gridSize,
    wallSnap: source.wallSnap !== false,
    wallSnapDistance: Math.min(1, Math.max(0.02, finite(source.wallSnapDistance, DEFAULT_SMART_OBJECT_SETTINGS.wallSnapDistance))),
    objectSnap: source.objectSnap !== false,
    objectSnapDistance: Math.min(0.5, Math.max(0.01, finite(source.objectSnapDistance, DEFAULT_SMART_OBJECT_SETTINGS.objectSnapDistance))),
    objectSnapGap: Math.min(0.5, Math.max(0, finite(source.objectSnapGap, DEFAULT_SMART_OBJECT_SETTINGS.objectSnapGap))),
    floorSnap: source.floorSnap === true,
    preventOverlap: source.preventOverlap !== false,
    keepInsideRoom: source.keepInsideRoom === true,
    rotationSnap: source.rotationSnap !== false,
    rotationStep,
    collisionClearance: Math.min(0.1, Math.max(0, finite(source.collisionClearance, DEFAULT_SMART_OBJECT_SETTINGS.collisionClearance))),
  };
};

/** Manual wall alignment is an explicit user command, so it runs even when
 * continuous Smart Assist is switched off. Collision and room checks remain on. */
export const buildManualWallAlignmentSettings = (settings = {}) => normalizeSmartObjectSettings({
  ...settings,
  enabled: true,
  gridSnap: false,
  wallSnap: true,
  keepInsideRoom: true,
});

export const snapValueToStep = (value, step) => {
  const safeStep = Number(step);
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isFinite(safeStep) || safeStep <= 0) return number;
  const snapped = Math.round(number / safeStep) * safeStep;
  return Math.abs(snapped) < EPSILON ? 0 : Number(snapped.toFixed(8));
};


export const resolveAxisLockedDelta = (delta, currentAxisLock = null, lockRequested = false) => {
  const values = vector3(delta);
  if (!lockRequested) return { delta: values, axisLock: null };
  const axisLock = currentAxisLock === 'x' || currentAxisLock === 'z'
    ? currentAxisLock
    : (Math.abs(values[0]) >= Math.abs(values[2]) ? 'x' : 'z');
  return {
    delta: axisLock === 'x' ? [values[0], 0, 0] : [0, 0, values[2]],
    axisLock,
  };
};

export const snapAngleToStep = (degrees, step = 15) => {
  const angle = Number(degrees);
  const increment = Number(step);
  if (!Number.isFinite(angle) || !Number.isFinite(increment) || increment <= 0) return angle;
  const snapped = snapValueToStep(angle, increment);
  return ((snapped % 360) + 360) % 360;
};

const validAabb = (aabb) => (
  (Array.isArray(aabb) || ArrayBuffer.isView(aabb)) && aabb.length >= 6 &&
  Array.from(aabb).slice(0, 6).every((value) => Number.isFinite(Number(value))) &&
  Number(aabb[3]) >= Number(aabb[0]) &&
  Number(aabb[4]) >= Number(aabb[1]) &&
  Number(aabb[5]) >= Number(aabb[2])
);

const aabbArray = (aabb) => Array.from(aabb).slice(0, 6).map(Number);

export const translateAabb = (aabb, delta) => {
  if (!validAabb(aabb)) return null;
  const offset = vector3(delta);
  return aabbArray(aabb).map((value, index) => value + offset[index % 3]);
};

const aabbCenter = (aabb) => [
  (aabb[0] + aabb[3]) / 2,
  (aabb[1] + aabb[4]) / 2,
  (aabb[2] + aabb[5]) / 2,
];

const aabbHalfExtents = (aabb) => [
  Math.max(0, (aabb[3] - aabb[0]) / 2),
  Math.max(0, (aabb[4] - aabb[1]) / 2),
  Math.max(0, (aabb[5] - aabb[2]) / 2),
];

const pointFromRingEntry = (entry) => {
  if (Array.isArray(entry) || ArrayBuffer.isView(entry)) {
    const x = Number(entry[0]);
    const z = Number(entry.length >= 3 ? entry[2] : entry[1]);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  }
  const x = Number(entry?.x);
  const z = Number(entry?.z ?? entry?.y);
  return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
};

const normalizeRing = (ring) => Array.isArray(ring)
  ? ring.map(pointFromRingEntry).filter(Boolean)
  : [];

const polygonArea = (ring) => {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const current = ring[index];
    const next = ring[(index + 1) % ring.length];
    area += current.x * next.z - next.x * current.z;
  }
  return area / 2;
};

const pointInRing = (point, ring) => {
  if (!point || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    const cross = (point.x - a.x) * (b.z - a.z) - (point.z - a.z) * (b.x - a.x);
    const dot = (point.x - a.x) * (b.x - a.x) + (point.z - a.z) * (b.z - a.z);
    const lengthSq = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
    if (Math.abs(cross) <= 1e-7 && dot >= -1e-7 && dot <= lengthSq + 1e-7) return true;
    const intersects = ((a.z > point.z) !== (b.z > point.z)) &&
      (point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x);
    if (intersects) inside = !inside;
  }
  return inside;
};

const closestPointOnSegment = (point, a, b) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > EPSILON
    ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq))
    : 0;
  return { x: a.x + dx * t, z: a.z + dz * t, t, dx, dz };
};

const nearestOuterWall = (center, room) => {
  const ring = normalizeRing(room?.boundary?.outer);
  if (ring.length < 3) return null;
  const orientation = polygonArea(ring) >= 0 ? 1 : -1;
  let best = null;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const projection = closestPointOnSegment(center, a, b);
    const length = Math.hypot(projection.dx, projection.dz);
    if (length <= EPSILON) continue;
    const tangent = { x: projection.dx / length, z: projection.dz / length };
    // In an x/z polygon, the interior is to the left for positive signed area.
    const inward = orientation > 0
      ? { x: -tangent.z, z: tangent.x }
      : { x: tangent.z, z: -tangent.x };
    const distance = Math.hypot(center.x - projection.x, center.z - projection.z);
    if (!best || distance < best.distance) {
      best = { ...projection, tangent, inward, distance, segmentIndex: index };
    }
  }
  return best;
};

const nearestEquivalentYaw = (baseYaw, currentYaw) => {
  const candidates = [baseYaw, baseYaw + 180, baseYaw - 180];
  return candidates.reduce((best, candidate) => {
    const delta = Math.abs((((candidate - currentYaw) + 540) % 360) - 180);
    return !best || delta < best.delta ? { yaw: ((candidate % 360) + 360) % 360, delta } : best;
  }, null)?.yaw ?? currentYaw;
};

const rotateFootprintHalfExtents = (localHalfExtents, yawDegrees) => {
  const [halfX, halfY, halfZ] = localHalfExtents;
  const radians = yawDegrees * Math.PI / 180;
  const cosine = Math.abs(Math.cos(radians));
  const sine = Math.abs(Math.sin(radians));
  return [
    cosine * halfX + sine * halfZ,
    halfY,
    sine * halfX + cosine * halfZ,
  ];
};

const makeAabbFromCenter = (center, halfExtents) => [
  center[0] - halfExtents[0], center[1] - halfExtents[1], center[2] - halfExtents[2],
  center[0] + halfExtents[0], center[1] + halfExtents[1], center[2] + halfExtents[2],
];

const obbAxes = (yawDegrees = 0) => {
  const radians = finite(yawDegrees) * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  // Match the editor's Y-rotation convention: local X=(cos,-sin), local Z=(sin,cos).
  return [
    { x: cosine, z: -sine },
    { x: sine, z: cosine },
  ];
};

export const createOrientedBox = ({ center, halfExtents, yaw = 0 } = {}) => {
  const safeCenter = vector3(center);
  const safeHalf = vector3(halfExtents, [0.001, 0.001, 0.001]).map((value) => Math.max(0.001, Math.abs(value)));
  const axes = obbAxes(yaw);
  return {
    center: safeCenter,
    halfExtents: safeHalf,
    yaw: finite(yaw),
    axes,
  };
};

const normalizeObb = (value, fallbackAabb = null) => {
  if (value?.center && value?.halfExtents) {
    return createOrientedBox(value);
  }
  if (!validAabb(fallbackAabb)) return null;
  const aabb = aabbArray(fallbackAabb);
  return createOrientedBox({ center: aabbCenter(aabb), halfExtents: aabbHalfExtents(aabb), yaw: 0 });
};

const obbProjectedRadius = (obb, axis) => {
  const [axisX, axisZ] = obb.axes || obbAxes(obb.yaw);
  return Math.abs(axis.x * axisX.x + axis.z * axisX.z) * obb.halfExtents[0]
    + Math.abs(axis.x * axisZ.x + axis.z * axisZ.z) * obb.halfExtents[2];
};

export const getOrientedBoxCorners = (value) => {
  const obb = normalizeObb(value);
  if (!obb) return [];
  const [axisX, axisZ] = obb.axes;
  const [halfX, , halfZ] = obb.halfExtents;
  return [
    [-1, -1], [1, -1], [1, 1], [-1, 1],
  ].map(([sx, sz]) => ({
    x: obb.center[0] + axisX.x * halfX * sx + axisZ.x * halfZ * sz,
    z: obb.center[2] + axisX.z * halfX * sx + axisZ.z * halfZ * sz,
  }));
};

export const orientedBoxToAabb = (value) => {
  const obb = normalizeObb(value);
  if (!obb) return null;
  const [axisX, axisZ] = obb.axes;
  const halfX = Math.abs(axisX.x) * obb.halfExtents[0] + Math.abs(axisZ.x) * obb.halfExtents[2];
  const halfZ = Math.abs(axisX.z) * obb.halfExtents[0] + Math.abs(axisZ.z) * obb.halfExtents[2];
  return makeAabbFromCenter(obb.center, [halfX, obb.halfExtents[1], halfZ]);
};

const obbProjection = (obb, axis) => {
  const center = obb.center[0] * axis.x + obb.center[2] * axis.z;
  const radius = obbProjectedRadius(obb, axis);
  return { min: center - radius, max: center + radius, center, radius };
};

const cross2 = (a, b, c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
const segmentsIntersect = (a, b, c, d) => {
  const ab1 = cross2(a, b, c);
  const ab2 = cross2(a, b, d);
  const cd1 = cross2(c, d, a);
  const cd2 = cross2(c, d, b);
  return ab1 * ab2 < -1e-9 && cd1 * cd2 < -1e-9;
};

const pointInConvexPolygon = (point, polygon) => {
  if (!point || polygon.length < 3) return false;
  let sign = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const value = cross2(polygon[index], polygon[(index + 1) % polygon.length], point);
    if (Math.abs(value) <= 1e-8) continue;
    const nextSign = Math.sign(value);
    if (sign && nextSign !== sign) return false;
    sign = nextSign;
  }
  return true;
};

const polygonIntersectionArea = (subjectPolygon, clipPolygon) => {
  let output = subjectPolygon.map((point) => ({ x: point.x, z: point.z }));
  if (output.length < 3 || clipPolygon.length < 3) return 0;
  const clipArea = polygonArea(clipPolygon);
  const orientation = clipArea >= 0 ? 1 : -1;
  for (let edgeIndex = 0; edgeIndex < clipPolygon.length; edgeIndex += 1) {
    const edgeStart = clipPolygon[edgeIndex];
    const edgeEnd = clipPolygon[(edgeIndex + 1) % clipPolygon.length];
    const input = output;
    output = [];
    if (!input.length) break;
    const inside = (point) => orientation * cross2(edgeStart, edgeEnd, point) >= -1e-8;
    const intersection = (start, end) => {
      const dx1 = end.x - start.x;
      const dz1 = end.z - start.z;
      const dx2 = edgeEnd.x - edgeStart.x;
      const dz2 = edgeEnd.z - edgeStart.z;
      const denominator = dx1 * dz2 - dz1 * dx2;
      if (Math.abs(denominator) <= EPSILON) return { x: end.x, z: end.z };
      const t = ((edgeStart.x - start.x) * dz2 - (edgeStart.z - start.z) * dx2) / denominator;
      return { x: start.x + t * dx1, z: start.z + t * dz1 };
    };
    let previous = input[input.length - 1];
    for (const current of input) {
      const currentInside = inside(current);
      const previousInside = inside(previous);
      if (currentInside) {
        if (!previousInside) output.push(intersection(previous, current));
        output.push(current);
      } else if (previousInside) {
        output.push(intersection(previous, current));
      }
      previous = current;
    }
  }
  return output.length >= 3 ? Math.abs(polygonArea(output)) : 0;
};

/** Exact 2D footprint intersection (convex rectangle clipping) × vertical overlap. */
export const orientedBoxIntersectionVolume = (firstValue, secondValue, clearance = 0) => {
  const first = normalizeObb(firstValue);
  const second = normalizeObb(secondValue);
  if (!first || !second) return 0;
  const verticalOverlap = Math.min(
    first.center[1] + first.halfExtents[1],
    second.center[1] + second.halfExtents[1],
  ) - Math.max(
    first.center[1] - first.halfExtents[1],
    second.center[1] - second.halfExtents[1],
  );
  if (verticalOverlap <= 0.04) return 0;
  const inflate = Math.max(0, finite(clearance));
  const firstInflated = createOrientedBox({ ...first, halfExtents: [first.halfExtents[0] + inflate, first.halfExtents[1], first.halfExtents[2] + inflate] });
  const firstCorners = getOrientedBoxCorners(firstInflated);
  const secondCorners = getOrientedBoxCorners(second);
  // SAT first: cheaply reject separated oriented footprints before clipping.
  const axes = [...first.axes, ...second.axes];
  for (const axis of axes) {
    const a = obbProjection(firstInflated, axis);
    const b = obbProjection(second, axis);
    if (Math.min(a.max, b.max) - Math.max(a.min, b.min) <= 0.005) return 0;
  }
  const area = polygonIntersectionArea(firstCorners, secondCorners);
  return area > 1e-8 ? area * verticalOverlap : 0;
};

const guideLine = (start, end, type, label = '') => ({
  type,
  label,
  start: Array.from(start, Number),
  end: Array.from(end, Number),
});

const buildWorldAabbFromObb = orientedBoxToAabb;

const intersectionVolume = (first, second, clearance = 0) => {
  const firstObb = first?.center && first?.halfExtents ? first : normalizeObb(null, first);
  const secondObb = second?.center && second?.halfExtents ? second : normalizeObb(null, second);
  return firstObb && secondObb
    ? orientedBoxIntersectionVolume(firstObb, secondObb, clearance)
    : 0;
};

const isOrientedFootprintInsideRoom = (obb, room) => {
  if (!obb) return false;
  const outer = normalizeRing(room?.boundary?.outer);
  if (outer.length < 3) return false;
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map(normalizeRing).filter((ring) => ring.length >= 3);
  const corners = getOrientedBoxCorners(obb);
  if (!corners.every((corner) => pointInRing(corner, outer) && !holes.some((hole) => pointInRing(corner, hole)))) return false;
  const footprintEdges = corners.map((point, index) => [point, corners[(index + 1) % corners.length]]);
  const ringEdges = (ring) => ring.map((point, index) => [point, ring[(index + 1) % ring.length]]);
  // A concave room boundary can cross a footprint even when all four corners
  // happen to be inside. Reject those edge crossings explicitly.
  for (const [a, b] of footprintEdges) {
    for (const [c, d] of ringEdges(outer)) if (segmentsIntersect(a, b, c, d)) return false;
    for (const hole of holes) {
      for (const [c, d] of ringEdges(hole)) if (segmentsIntersect(a, b, c, d)) return false;
    }
  }
  // A small hole can sit wholly underneath the furniture without touching its
  // four corners, so test the hole vertices against the oriented footprint.
  if (holes.some((hole) => hole.some((point) => pointInConvexPolygon(point, corners)))) return false;
  return true;
};

const obbVerticalOverlap = (first, second) => Math.min(
  first.center[1] + first.halfExtents[1],
  second.center[1] + second.halfExtents[1],
) - Math.max(
  first.center[1] - first.halfExtents[1],
  second.center[1] - second.halfExtents[1],
);

const objectSnapCandidate = ({ candidateObb, obstacles, threshold, gap }) => {
  if (!candidateObb || !Array.isArray(obstacles) || !obstacles.length) return null;
  const proposals = [];
  for (const obstacle of obstacles) {
    if (!obstacle?.id || !validAabb(obstacle.aabb)) continue;
    const obstacleObb = normalizeObb(obstacle.obb, obstacle.aabb);
    if (!obstacleObb || obbVerticalOverlap(candidateObb, obstacleObb) < 0.25) continue;
    for (let axisIndex = 0; axisIndex < 2; axisIndex += 1) {
      const primaryAxis = obstacleObb.axes[axisIndex];
      const crossAxis = obstacleObb.axes[1 - axisIndex];
      const candidatePrimary = obbProjection(candidateObb, primaryAxis);
      const obstaclePrimary = obbProjection(obstacleObb, primaryAxis);
      const candidateCross = obbProjection(candidateObb, crossAxis);
      const obstacleCross = obbProjection(obstacleObb, crossAxis);
      const signedSide = candidatePrimary.center >= obstaclePrimary.center ? 1 : -1;
      const currentGap = (candidatePrimary.center - obstaclePrimary.center) * signedSide
        - candidatePrimary.radius - obstaclePrimary.radius;
      const alongCorrection = signedSide * (gap - currentGap);
      const crossCorrection = obstacleCross.center - candidateCross.center;
      if (Math.abs(currentGap - gap) > threshold || Math.abs(crossCorrection) > threshold) continue;
      const correctionLength = Math.hypot(alongCorrection, crossCorrection);
      if (correctionLength <= 1e-5 || correctionLength > threshold * 1.45) continue;
      const nextCenter = [
        candidateObb.center[0] + primaryAxis.x * alongCorrection + crossAxis.x * crossCorrection,
        candidateObb.center[1],
        candidateObb.center[2] + primaryAxis.z * alongCorrection + crossAxis.z * crossCorrection,
      ];
      const nextObb = createOrientedBox({ center: nextCenter, halfExtents: candidateObb.halfExtents, yaw: candidateObb.yaw });
      if (orientedBoxIntersectionVolume(nextObb, obstacleObb, 0.002) > 1e-5) continue;
      proposals.push({
        obb: nextObb,
        distance: correctionLength,
        obstacle,
        guides: [
          guideLine(
            [obstacleObb.center[0] - primaryAxis.x * (obstaclePrimary.radius + 0.45), candidateObb.center[1], obstacleObb.center[2] - primaryAxis.z * (obstaclePrimary.radius + 0.45)],
            [obstacleObb.center[0] + primaryAxis.x * (obstaclePrimary.radius + 0.45), candidateObb.center[1], obstacleObb.center[2] + primaryAxis.z * (obstaclePrimary.radius + 0.45)],
            'object-align',
            'Aligned with nearby furniture',
          ),
          guideLine(
            [obstacleObb.center[0] + primaryAxis.x * obstaclePrimary.radius, candidateObb.center[1] + 0.025, obstacleObb.center[2] + primaryAxis.z * obstaclePrimary.radius],
            [nextObb.center[0] - primaryAxis.x * candidatePrimary.radius, nextObb.center[1] + 0.025, nextObb.center[2] - primaryAxis.z * candidatePrimary.radius],
            'object-gap',
            `${Math.round(gap * 100)} cm spacing`,
          ),
        ],
      });
    }
  }
  proposals.sort((a, b) => a.distance - b.distance);
  return proposals[0] || null;
};

export const resolveSmartObjectPlacement = ({
  position,
  startPosition,
  startAabb,
  startRotationY = 0,
  candidateRotationY = startRotationY,
  localHalfExtents = null,
  candidateLocalHalfExtents = null,
  room = null,
  obstacles = [],
  settings = DEFAULT_SMART_OBJECT_SETTINGS,
  disableSnap = false,
  allowWallRotation = true,
  forceWallSnap = false,
}) => {
  const safeSettings = normalizeSmartObjectSettings(settings);
  const originalPosition = vector3(startPosition);
  let nextPosition = vector3(position, originalPosition);
  const startBounds = validAabb(startAabb) ? aabbArray(startAabb) : null;
  if (!startBounds || !safeSettings.enabled) {
    return { position: nextPosition, rotationY: finite(candidateRotationY, finite(startRotationY)), blocked: false, snapped: false, snapTypes: [], guides: [], aabb: startBounds };
  }

  const snapTypes = [];
  let guides = [];
  let nextYaw = finite(candidateRotationY, finite(startRotationY));
  const snappingActive = !disableSnap;
  if (snappingActive && safeSettings.gridSnap) {
    const x = snapValueToStep(nextPosition[0], safeSettings.gridSize);
    const z = snapValueToStep(nextPosition[2], safeSettings.gridSize);
    if (Math.abs(x - nextPosition[0]) > EPSILON || Math.abs(z - nextPosition[2]) > EPSILON) snapTypes.push('grid');
    nextPosition = [x, nextPosition[1], z];
  }

  const pivotOffset = aabbCenter(startBounds).map((value, axis) => value - originalPosition[axis]);
  const localHalf = Array.isArray(localHalfExtents) && localHalfExtents.length >= 3 && localHalfExtents.slice(0, 3).every((value) => Number.isFinite(Number(value)) && Number(value) > 0)
    ? vector3(localHalfExtents)
    : aabbHalfExtents(startBounds);
  const candidateLocalHalf = Array.isArray(candidateLocalHalfExtents) && candidateLocalHalfExtents.length >= 3 && candidateLocalHalfExtents.slice(0, 3).every((value) => Number.isFinite(Number(value)) && Number(value) > 0)
    ? vector3(candidateLocalHalfExtents)
    : localHalf;

  const buildCandidateObb = (candidatePosition, yaw) => createOrientedBox({
    center: candidatePosition.map((value, axis) => value + pivotOffset[axis]),
    halfExtents: candidateLocalHalf,
    yaw,
  });
  let candidateObb = buildCandidateObb(nextPosition, nextYaw);
  let candidateAabb = buildWorldAabbFromObb(candidateObb);
  let wallSnap = null;

  if (snappingActive && safeSettings.floorSnap && Number.isFinite(Number(room?.floorY))) {
    const floorCorrection = Number(room.floorY) - candidateAabb[1];
    if (Math.abs(floorCorrection) > EPSILON) {
      nextPosition = [nextPosition[0], nextPosition[1] + floorCorrection, nextPosition[2]];
      candidateObb = buildCandidateObb(nextPosition, nextYaw);
      candidateAabb = buildWorldAabbFromObb(candidateObb);
      snapTypes.push('floor');
    }
  }

  if (room?.boundary?.outer && ((snappingActive && safeSettings.wallSnap) || forceWallSnap)) {
    const center = candidateObb.center;
    let nearest = nearestOuterWall({ x: center[0], z: center[2] }, room);
    if (nearest) {
      const initialSignedDistance = (center[0] - nearest.x) * nearest.inward.x + (center[2] - nearest.z) * nearest.inward.z;
      const initialRadius = obbProjectedRadius(candidateObb, nearest.inward);
      const initialGap = initialSignedDistance - initialRadius;
      const withinSnapRange = forceWallSnap || (initialGap >= -0.08 && initialGap <= safeSettings.wallSnapDistance);
      if (withinSnapRange) {
        if (allowWallRotation) {
          const localLongAxis = localHalf[0] >= localHalf[2] ? 'x' : 'z';
          const tangentYaw = localLongAxis === 'x'
            ? Math.atan2(-nearest.tangent.z, nearest.tangent.x) * 180 / Math.PI
            : Math.atan2(nearest.tangent.x, nearest.tangent.z) * 180 / Math.PI;
          const alignedYaw = nearestEquivalentYaw(tangentYaw, nextYaw);
          if (Math.abs((((alignedYaw - nextYaw) + 540) % 360) - 180) > 0.5) {
            nextYaw = alignedYaw;
            snapTypes.push('wall-angle');
          }
        }
        candidateObb = buildCandidateObb(nextPosition, nextYaw);
        candidateAabb = buildWorldAabbFromObb(candidateObb);
        nearest = nearestOuterWall({ x: candidateObb.center[0], z: candidateObb.center[2] }, room) || nearest;
        const signedDistance = (candidateObb.center[0] - nearest.x) * nearest.inward.x + (candidateObb.center[2] - nearest.z) * nearest.inward.z;
        const radius = obbProjectedRadius(candidateObb, nearest.inward);
        const gap = signedDistance - radius;
        const correction = 0.012 - gap;
        const correctedCenter = [
          candidateObb.center[0] + nearest.inward.x * correction,
          candidateObb.center[1],
          candidateObb.center[2] + nearest.inward.z * correction,
        ];
        nextPosition = correctedCenter.map((value, axis) => value - pivotOffset[axis]);
        candidateObb = buildCandidateObb(nextPosition, nextYaw);
        candidateAabb = buildWorldAabbFromObb(candidateObb);
        wallSnap = { segmentIndex: nearest.segmentIndex, gapBefore: initialGap, distance: nearest.distance };
        snapTypes.push('wall');
        const ring = normalizeRing(room.boundary.outer);
        const wallStart = ring[nearest.segmentIndex];
        const wallEnd = ring[(nearest.segmentIndex + 1) % ring.length];
        guides.push(guideLine([wallStart.x, candidateObb.center[1] + 0.04, wallStart.z], [wallEnd.x, candidateObb.center[1] + 0.04, wallEnd.z], 'wall', 'Wall alignment'));
      }
    }
  }

  let objectSnap = null;
  if (snappingActive && safeSettings.objectSnap && !wallSnap) {
    objectSnap = objectSnapCandidate({
      candidateObb,
      obstacles,
      threshold: safeSettings.objectSnapDistance,
      gap: safeSettings.objectSnapGap,
    });
    if (objectSnap) {
      candidateObb = objectSnap.obb;
      candidateAabb = buildWorldAabbFromObb(candidateObb);
      nextPosition = candidateObb.center.map((value, axis) => value - pivotOffset[axis]);
      guides = [...guides, ...objectSnap.guides];
      snapTypes.push('object-align', 'object-gap');
    }
  }

  const hasRoomBoundary = Array.isArray(room?.boundary?.outer) && room.boundary.outer.length >= 3;
  if (safeSettings.keepInsideRoom && hasRoomBoundary && !isOrientedFootprintInsideRoom(candidateObb, room)) {
    return {
      position: nextPosition, rotationY: nextYaw, aabb: candidateAabb, obb: candidateObb,
      snapped: false, snapTypes: [], guides: [], wallSnap: null, objectSnap: null,
      blocked: true, reason: 'This item would extend outside the active room.', blockingAssetId: null,
    };
  }

  if (safeSettings.preventOverlap) {
    const clearance = safeSettings.collisionClearance;
    const startCenter = originalPosition.map((value, axis) => value + pivotOffset[axis]);
    const startObb = createOrientedBox({ center: startCenter, halfExtents: localHalf, yaw: startRotationY });
    const baselineCollisions = new Map();
    for (const obstacle of obstacles || []) {
      if (!obstacle?.id || !validAabb(obstacle.aabb)) continue;
      const obstacleObb = normalizeObb(obstacle.obb, obstacle.aabb);
      baselineCollisions.set(String(obstacle.id), intersectionVolume(startObb, obstacleObb, clearance));
    }
    for (const obstacle of obstacles || []) {
      if (!obstacle?.id || !validAabb(obstacle.aabb)) continue;
      const obstacleObb = normalizeObb(obstacle.obb, obstacle.aabb);
      const nextOverlap = intersectionVolume(candidateObb, obstacleObb, clearance);
      const baselineOverlap = baselineCollisions.get(String(obstacle.id)) || 0;
      if (nextOverlap > Math.max(1e-5, baselineOverlap + 1e-4)) {
        return {
          position: nextPosition, rotationY: nextYaw, aabb: candidateAabb, obb: candidateObb,
          snapped: false, snapTypes: [], guides: [], wallSnap: null, objectSnap: null,
          blocked: true, reason: `This position overlaps ${obstacle.name || 'another placed item'}.`,
          blockingAssetId: String(obstacle.id),
        };
      }
    }
  }

  return {
    position: nextPosition, rotationY: nextYaw, aabb: candidateAabb, obb: candidateObb,
    snapped: snapTypes.length > 0, snapTypes, guides, wallSnap, objectSnap,
    blocked: false, reason: '', blockingAssetId: null,
  };
};

/**
 * Aligns a selected catalogue item beside its nearest placed neighbour. Both
 * boxes are oriented; the result keeps their long axes parallel and applies a
 * configurable clear gap while centring the cross-axis alignment.
 */
export const resolveFurnitureAlignment = ({
  position,
  startAabb = null,
  rotationY = 0,
  localHalfExtents,
  obstacles = [],
  gap = 0.08,
  maxDistance = 2.5,
  room = null,
  settings = DEFAULT_SMART_OBJECT_SETTINGS,
}) => {
  const half = vector3(localHalfExtents, [0.001, 0.001, 0.001]);
  if (!Array.isArray(position) || position.length < 3 || !obstacles.length) return null;
  const startPosition = vector3(position);
  const pivotOffset = validAabb(startAabb) ? aabbCenter(aabbArray(startAabb)).map((value, axis) => value - startPosition[axis]) : [0, 0, 0];
  const currentWorldCenter = startPosition.map((value, axis) => value + pivotOffset[axis]);
  const candidates = [];
  for (const obstacle of obstacles) {
    if (!obstacle?.id || !validAabb(obstacle.aabb)) continue;
    const target = normalizeObb(obstacle.obb, obstacle.aabb);
    if (!target) continue;
    const yaw = target.yaw;
    const candidateAtOrigin = createOrientedBox({ center: currentWorldCenter, halfExtents: half, yaw });
    if (obbVerticalOverlap(candidateAtOrigin, target) < 0.25) continue;
    const dx = currentWorldCenter[0] - target.center[0];
    const dz = currentWorldCenter[2] - target.center[2];
    const localX = dx * target.axes[0].x + dz * target.axes[0].z;
    const localZ = dx * target.axes[1].x + dz * target.axes[1].z;
    const axisIndex = Math.abs(localX) >= Math.abs(localZ) ? 0 : 1;
    const primaryAxis = target.axes[axisIndex];
    const crossAxis = target.axes[1 - axisIndex];
    const candidateRadiusPrimary = obbProjectedRadius(candidateAtOrigin, primaryAxis);
    const targetRadiusPrimary = obbProjectedRadius(target, primaryAxis);
    const side = (dx * primaryAxis.x + dz * primaryAxis.z) >= 0 ? 1 : -1;
    const nextCenter = [
      target.center[0] + primaryAxis.x * side * (targetRadiusPrimary + candidateRadiusPrimary + Math.max(0, finite(gap, 0.08))) + crossAxis.x * 0,
      currentWorldCenter[1],
      target.center[2] + primaryAxis.z * side * (targetRadiusPrimary + candidateRadiusPrimary + Math.max(0, finite(gap, 0.08))) + crossAxis.z * 0,
    ];
    const candidate = createOrientedBox({ center: nextCenter, halfExtents: half, yaw });
    // Project the selected and target centres onto the cross axis and remove
    // that offset so the two objects form a clean, parallel furniture row.
    const crossDelta = (target.center[0] - candidate.center[0]) * crossAxis.x + (target.center[2] - candidate.center[2]) * crossAxis.z;
    candidate.center[0] += crossAxis.x * crossDelta;
    candidate.center[2] += crossAxis.z * crossDelta;
    const candidatePosition = candidate.center.map((value, axis) => value - pivotOffset[axis]);
    const placement = resolveSmartObjectPlacement({
      position: candidatePosition,
      startPosition,
      startAabb: validAabb(startAabb) ? startAabb : makeAabbFromCenter(startPosition, rotateFootprintHalfExtents(half, rotationY)),
      startRotationY: rotationY,
      candidateRotationY: yaw,
      localHalfExtents: half,
      room,
      obstacles,
      settings: {
        ...settings,
        gridSnap: false,
        wallSnap: false,
        objectSnap: false,
        keepInsideRoom: Boolean(room?.boundary?.outer?.length >= 3),
      },
      disableSnap: true,
      allowWallRotation: false,
    });
    if (placement.blocked) continue;
    const nextCenter2D = placement.position;
    const distance = Math.hypot(nextCenter2D[0] - startPosition[0], nextCenter2D[2] - startPosition[2]);
    if (distance > Math.max(0, finite(maxDistance, 2.5))) continue;
    candidates.push({
      ...placement,
      position: nextCenter2D,
      rotationY: yaw,
      targetId: String(obstacle.id),
      targetName: obstacle.name || 'nearby furniture',
      distance,
      guides: [
        guideLine(
          [target.center[0] - primaryAxis.x * (targetRadiusPrimary + 0.45), target.center[1], target.center[2] - primaryAxis.z * (targetRadiusPrimary + 0.45)],
          [target.center[0] + primaryAxis.x * (targetRadiusPrimary + 0.45), target.center[1], target.center[2] + primaryAxis.z * (targetRadiusPrimary + 0.45)],
          'object-align',
          'Furniture centreline',
        ),
        guideLine(
          [target.center[0] + primaryAxis.x * targetRadiusPrimary, target.center[1] + 0.03, target.center[2] + primaryAxis.z * targetRadiusPrimary],
          [candidate.center[0] - primaryAxis.x * candidateRadiusPrimary, candidate.center[1] + 0.03, candidate.center[2] - primaryAxis.z * candidateRadiusPrimary],
          'object-gap',
          `${Math.round(Math.max(0, finite(gap, 0.08)) * 100)} cm gap`,
        ),
      ],
    });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0] || null;
};

export const formatSmartPlacementFeedback = (placement, settings = DEFAULT_SMART_OBJECT_SETTINGS) => {
  if (placement?.blocked) return { status: 'blocked', message: placement.reason || 'Placement blocked.' };
  const types = Array.isArray(placement?.snapTypes) ? placement.snapTypes : [];
  if (!types.length) return { status: 'free', message: 'Free placement' };
  const labels = [];
  if (types.includes('grid')) labels.push(`${Math.round(normalizeSmartObjectSettings(settings).gridSize * 100)} cm grid`);
  if (types.includes('wall')) labels.push('Wall aligned');
  if (types.includes('floor')) labels.push('Floor aligned');
  if (types.includes('wall-angle')) labels.push('Angle aligned');
  if (types.includes('object-align')) labels.push('Aligned with nearby furniture');
  if (types.includes('object-gap')) labels.push('Spacing matched');
  return { status: 'snapped', message: labels.join(' · ') || 'Smart snap applied' };
};
