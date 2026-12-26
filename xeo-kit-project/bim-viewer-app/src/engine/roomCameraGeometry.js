const finite = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const normalizeRing = (points) => (Array.isArray(points) ? points : [])
  .map((point) => ({ x: finite(point?.x, NaN), z: finite(point?.z, NaN) }))
  .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));

const distanceToSegment = (point, a, b) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared <= 1e-12) return Math.hypot(point.x - a.x, point.z - a.z);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.z - (a.z + t * dz));
};

const pointInRing = (point, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const crosses = ((a.z > point.z) !== (b.z > point.z))
      && (point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || 1e-12) + a.x);
    if (crosses) inside = !inside;
  }
  return inside;
};

const minDistanceToRing = (point, ring) => {
  let minimum = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    minimum = Math.min(minimum, distanceToSegment(point, ring[i], ring[(i + 1) % ring.length]));
  }
  return minimum;
};

const pointInRoom = (point, outer, holes) => pointInRing(point, outer)
  && !holes.some((hole) => pointInRing(point, hole));

/** True when an X/Z point is inside the detected room and outside its holes. */
export const isPointInsideRoomFootprint = (room, point) => {
  const outer = normalizeRing(room?.boundary?.outer);
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map(normalizeRing)
    .filter((ring) => ring.length >= 3);
  const normalized = { x: finite(point?.x, NaN), z: finite(point?.z, NaN) };
  return Number.isFinite(normalized.x) && Number.isFinite(normalized.z)
    && pointInRoom(normalized, outer, holes);
};

const roomPointClearance = (point, outer, holes) => {
  let clearance = minDistanceToRing(point, outer);
  for (const hole of holes) clearance = Math.min(clearance, minDistanceToRing(point, hole));
  return clearance;
};

/**
 * Keeps an object-focused camera inside the active room footprint. The ray is
 * sampled from the selected object's centre (when safely inside) toward the
 * requested camera position; it stops before crossing a wall boundary or a
 * polygon hole. This is a geometric guard, not a physics collision solver.
 */
export const clampCameraEyeToRoom = (room, target, desiredEye, { margin = 0.22, samples = 48 } = {}) => {
  if (!Array.isArray(desiredEye) || desiredEye.length < 3) return null;
  const outer = normalizeRing(room?.boundary?.outer);
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map(normalizeRing)
    .filter((ring) => ring.length >= 3);
  if (outer.length < 3) return null;

  const desired = { x: finite(desiredEye[0], NaN), z: finite(desiredEye[2], NaN) };
  const requestedTarget = { x: finite(target?.[0], NaN), z: finite(target?.[2], NaN) };
  if (![desired.x, desired.z, requestedTarget.x, requestedTarget.z].every(Number.isFinite)) return null;

  const safeInterior = findRoomInteriorPoint(room, 48, { avoidFurniture: false });
  if (!safeInterior) return null;
  const targetIsSafe = pointInRoom(requestedTarget, outer, holes)
    && roomPointClearance(requestedTarget, outer, holes) >= margin;
  const origin = targetIsSafe ? requestedTarget : safeInterior;

  // Preserve the view vector from the actual object centre to the requested
  // camera eye. When the target is on a wall boundary, translate that vector
  // from a safe interior point instead of aiming the camera in an unrelated
  // direction from the room centroid.
  const offsetX = desired.x - requestedTarget.x;
  const offsetZ = desired.z - requestedTarget.z;
  const destination = { x: origin.x + offsetX, z: origin.z + offsetZ };
  const isSafe = (point) => pointInRoom(point, outer, holes)
    && roomPointClearance(point, outer, holes) >= margin;

  let bestT = 0;
  let low = 0;
  let high = 1;
  const iterations = Math.max(12, Math.min(28, Math.round(Math.log2(Math.max(16, Number(samples) || 48))) + 12));
  for (let index = 0; index < iterations; index += 1) {
    const t = (low + high) / 2;
    const point = {
      x: origin.x + (destination.x - origin.x) * t,
      z: origin.z + (destination.z - origin.z) * t,
    };
    if (isSafe(point)) {
      bestT = t;
      low = t;
    } else {
      high = t;
    }
  }

  const best = {
    x: origin.x + (destination.x - origin.x) * bestT,
    z: origin.z + (destination.z - origin.z) * bestT,
  };
  const floorY = finite(room?.floorY, 0);
  const ceilingY = finite(room?.recommendedCeilingY, floorY + 2.8);
  const minY = floorY + 0.45;
  const maxY = Math.max(minY + 0.25, ceilingY - 0.12);
  const requestedY = finite(desiredEye[1], floorY + 1.55);
  return [best.x, Math.max(minY, Math.min(requestedY, maxY)), best.z];
};

const normalize3 = (vector) => {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
};

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const getRoomCameraBounds = (room, explicitBounds = null) => {
  const outer = normalizeRing(room?.boundary?.outer);
  if (outer.length < 3) return null;
  const xs = outer.map((point) => point.x);
  const zs = outer.map((point) => point.z);
  const supplied = Array.isArray(explicitBounds) && explicitBounds.length >= 6
    ? explicitBounds.map(Number)
    : null;
  const roomBounds = Array.isArray(room?.cameraBounds) && room.cameraBounds.length >= 6
    ? room.cameraBounds.map(Number)
    : (Array.isArray(room?.renderBounds) && room.renderBounds.length >= 6 ? room.renderBounds.map(Number) : null);
  const source = supplied?.every(Number.isFinite) ? supplied : (roomBounds?.every(Number.isFinite) ? roomBounds : null);
  const minX = Math.min(Math.min(...xs), source?.[0] ?? Infinity);
  const maxX = Math.max(Math.max(...xs), source?.[3] ?? -Infinity);
  const minZ = Math.min(Math.min(...zs), source?.[2] ?? Infinity);
  const maxZ = Math.max(Math.max(...zs), source?.[5] ?? -Infinity);
  const requestedFloor = finite(room?.floorY, source?.[1] ?? 0);
  const requestedCeiling = finite(room?.recommendedCeilingY, requestedFloor + 2.8);
  const minY = Math.min(requestedFloor, source?.[1] ?? requestedFloor);
  const maxY = Math.max(requestedCeiling, source?.[4] ?? requestedCeiling);
  return [minX, minY, minZ, maxX, Math.max(minY + 2, maxY), maxZ];
};

/**
 * Fits the complete room volume into the usable editor viewport. The fit is
 * calculated against all eight bounds corners in camera space instead of a
 * bounding sphere, so narrow rooms and tall walls do not waste the viewport.
 */
export const getRoomOverviewCameraPose = (room, {
  fov = 52,
  padding = 1.22,
  direction = [1, 1.12, 1],
  aspectRatio = 1.1,
  bounds = null,
} = {}) => {
  const outer = normalizeRing(room?.boundary?.outer);
  if (outer.length < 3) return null;
  const aabb = getRoomCameraBounds(room, bounds);
  if (!aabb) return null;
  const [minX, minY, minZ, maxX, maxY, maxZ] = aabb;
  const floorY = minY;
  const ceilingY = maxY;
  const height = Math.max(ceilingY - floorY, 2);
  const spanX = Math.max(maxX - minX, 0.5);
  const spanZ = Math.max(maxZ - minZ, 0.5);

  // Polygon centroid is best for convex rooms; the pole-of-inaccessibility is
  // used whenever a concave room or hole would put the centroid outside.
  let twiceArea = 0;
  let centroidX = 0;
  let centroidZ = 0;
  for (let index = 0; index < outer.length; index += 1) {
    const current = outer[index];
    const next = outer[(index + 1) % outer.length];
    const cross = current.x * next.z - next.x * current.z;
    twiceArea += cross;
    centroidX += (current.x + next.x) * cross;
    centroidZ += (current.z + next.z) * cross;
  }
  const polygonCentroid = Math.abs(twiceArea) > 1e-8
    ? { x: centroidX / (3 * twiceArea), z: centroidZ / (3 * twiceArea) }
    : null;
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map(normalizeRing).filter((ring) => ring.length >= 3);
  const centroidValid = polygonCentroid && pointInRoom(polygonCentroid, outer, holes);
  const interior = centroidValid ? polygonCentroid : findRoomInteriorPoint(room, 56, { avoidFurniture: false });
  const centerX = interior?.x ?? ((minX + maxX) / 2);
  const centerZ = interior?.z ?? ((minZ + maxZ) / 2);
  const look = [centerX, floorY + height * 0.38, centerZ];

  const viewDirection = normalize3(direction.map((value) => finite(value, 0)));
  const forward = viewDirection.map((value) => -value);
  const worldUp = [0, 1, 0];
  const right = normalize3([
    forward[1] * worldUp[2] - forward[2] * worldUp[1],
    forward[2] * worldUp[0] - forward[0] * worldUp[2],
    forward[0] * worldUp[1] - forward[1] * worldUp[0],
  ]);
  const cameraUp = normalize3([
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ]);

  const safeFov = Math.max(35, Math.min(75, finite(fov, 52)));
  const halfVerticalFov = safeFov * Math.PI / 360;
  const safeAspect = Math.max(0.32, Math.min(3.5, finite(aspectRatio, 1.1)));
  const tanHalfVertical = Math.tan(halfVerticalFov);
  const tanHalfHorizontal = Math.max(0.04, tanHalfVertical * safeAspect);
  const corners = [];
  for (const x of [minX, maxX]) {
    for (const y of [minY, maxY]) {
      for (const z of [minZ, maxZ]) corners.push([x, y, z]);
    }
  }

  let distance = 0;
  const safePadding = Math.max(1.08, Math.min(1.65, finite(padding, 1.22)));
  for (const corner of corners) {
    const relative = corner.map((value, index) => value - look[index]);
    const towardCamera = dot3(relative, viewDirection);
    const horizontal = Math.abs(dot3(relative, right));
    const vertical = Math.abs(dot3(relative, cameraUp));
    distance = Math.max(
      distance,
      towardCamera + (horizontal / tanHalfHorizontal) * safePadding,
      towardCamera + (vertical / tanHalfVertical) * safePadding,
    );
  }

  // Keep enough elevation to see over the perimeter wall tops without turning
  // the room view into a near-vertical plan. Cutaway removes the nearest wall.
  const minEyeY = ceilingY + Math.max(0.35, Math.min(0.85, height * 0.18));
  distance = Math.max(distance + 0.18, (minEyeY - look[1]) / Math.max(viewDirection[1], 0.18), 1.8);
  const eye = look.map((value, index) => value + viewDirection[index] * distance);
  const radius = Math.max(Math.hypot(spanX, height, spanZ) / 2, 0.5);
  return {
    roomId: room?.id ? String(room.id) : null,
    center: look,
    eye,
    look,
    up: [0, 1, 0],
    aabb,
    radius,
    distance,
    fov: safeFov,
    aspectRatio: safeAspect,
    projection: 'perspective',
  };
};

/**
 * A top-plan camera fitted to the room footprint. It deliberately ignores wall
 * height when calculating orthographic scale; the slab ownership filter keeps
 * whole-floor plates from being mistaken for this room's floor surface.
 */
export const getRoomTopCameraPose = (room, { padding = 1.24, aspectRatio = 1.1, bounds = null } = {}) => {
  const outer = normalizeRing(room?.boundary?.outer);
  if (outer.length < 3) return null;
  const aabb = getRoomCameraBounds(room, bounds);
  if (!aabb) return null;
  const [minX, minY, minZ, maxX, , maxZ] = aabb;
  const spanX = Math.max(maxX - minX, 0.5);
  const spanZ = Math.max(maxZ - minZ, 0.5);
  const interior = findRoomInteriorPoint(room, 56, { avoidFurniture: false });
  const centerX = interior?.x ?? (minX + maxX) / 2;
  const centerZ = interior?.z ?? (minZ + maxZ) / 2;
  const safeAspect = Math.max(0.32, Math.min(3.5, finite(aspectRatio, 1.1)));
  const orthoScale = Math.max(spanZ, spanX / safeAspect, 1) * Math.max(1.12, finite(padding, 1.24));
  const floorY = minY;
  const ceilingY = aabb[4];
  const lift = Math.max(ceilingY - floorY, 2.4) + Math.max(spanX, spanZ) * 0.85 + 2;
  const look = [centerX, floorY + 0.025, centerZ];
  return {
    roomId: room?.id ? String(room.id) : null,
    center: look,
    eye: [centerX, floorY + lift, centerZ],
    look,
    up: [0, 0, -1],
    projection: 'ortho',
    orthoScale,
    radius: Math.max(spanX, spanZ, ceilingY - floorY) / 2,
    aabb,
  };
};

/**
 * Finds a stable camera position inside a room polygon. A coarse pole-of-
 * inaccessibility search keeps the camera away from walls and polygon holes,
 * including for concave rooms where a vertex-average centroid can be outside.
 */
export const findRoomInteriorPoint = (room, divisions = 28, { avoidFurniture = true } = {}) => {
  const outer = normalizeRing(room?.boundary?.outer);
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map(normalizeRing)
    .filter((ring) => ring.length >= 3);
  if (outer.length < 3) return null;

  const xs = outer.map((point) => point.x);
  const zs = outer.map((point) => point.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  if (spanX <= 1e-5 || spanZ <= 1e-5) return null;

  const obstacles = avoidFurniture
    ? (Array.isArray(room?.elements) ? room.elements : []).map((element) => {
      const center = element?.center || {};
      const size = element?.size || {};
      const halfX = Math.max(0, finite(size.x, 0)) / 2;
      const halfZ = Math.max(0, finite(size.z, 0)) / 2;
      if (![center.x, center.z].every((value) => Number.isFinite(Number(value)))) return null;
      if (halfX <= 0 || halfZ <= 0) return null;
      return { x: Number(center.x), z: Number(center.z), halfX, halfZ };
    }).filter(Boolean)
    : [];

  let best = null;
  let bestClearance = -Infinity;
  let bestWithoutObstacleAvoidance = null;
  let bestWithoutObstacleClearance = -Infinity;
  const nx = Math.max(10, Math.min(64, divisions));
  const nz = Math.max(10, Math.min(64, Math.round(divisions * (spanZ / spanX))));

  for (let ix = 0; ix <= nx; ix += 1) {
    for (let iz = 0; iz <= nz; iz += 1) {
      const point = {
        x: minX + (spanX * (ix + 0.5)) / (nx + 1),
        z: minZ + (spanZ * (iz + 0.5)) / (nz + 1),
      };
      if (!pointInRoom(point, outer, holes)) continue;
      let boundaryClearance = minDistanceToRing(point, outer);
      for (const hole of holes) boundaryClearance = Math.min(boundaryClearance, minDistanceToRing(point, hole));
      if (boundaryClearance > bestWithoutObstacleClearance) {
        bestWithoutObstacleClearance = boundaryClearance;
        bestWithoutObstacleAvoidance = point;
      }

      let obstacleClearance = Infinity;
      let blockedByFurniture = false;
      for (const obstacle of obstacles) {
        const dx = Math.max(Math.abs(point.x - obstacle.x) - obstacle.halfX - 0.28, 0);
        const dz = Math.max(Math.abs(point.z - obstacle.z) - obstacle.halfZ - 0.28, 0);
        const distance = Math.hypot(dx, dz);
        obstacleClearance = Math.min(obstacleClearance, distance);
        if (distance <= 1e-6) blockedByFurniture = true;
      }
      if (blockedByFurniture) continue;
      const clearance = Math.min(boundaryClearance, obstacleClearance);
      if (clearance > bestClearance) {
        bestClearance = clearance;
        best = point;
      }
    }
  }

  if (best) return { ...best, clearance: bestClearance, outer, holes, furnitureAvoided: obstacles.length > 0 };
  if (obstacles.length && bestWithoutObstacleAvoidance) {
    return { ...bestWithoutObstacleAvoidance, clearance: bestWithoutObstacleClearance, outer, holes, furnitureAvoided: false };
  }

  // Fallback to the bounds centre only when it is actually inside the room.
  const fallback = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
  if (!pointInRoom(fallback, outer, holes)) return null;
  return { ...fallback, clearance: minDistanceToRing(fallback, outer), outer, holes, furnitureAvoided: obstacles.length === 0 };
};

const rayDistanceToRing = (origin, direction, ring) => {
  let nearest = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const sx = b.x - a.x;
    const sz = b.z - a.z;
    const denominator = direction.x * sz - direction.z * sx;
    if (Math.abs(denominator) < 1e-10) continue;
    const ax = a.x - origin.x;
    const az = a.z - origin.z;
    const t = (ax * sz - az * sx) / denominator;
    const u = (ax * direction.z - az * direction.x) / denominator;
    if (t > 0.08 && u >= -1e-8 && u <= 1 + 1e-8) nearest = Math.min(nearest, t);
  }
  return nearest;
};

/**
 * Resolves a human-eye camera pose for a room. The viewing direction is the
 * longest unobstructed horizontal ray from the interior point, so long/narrow
 * rooms are framed along their usable dimension rather than from outside.
 */
export const getRoomInteriorCameraPose = (room, { eyeHeight = 1.55, raySamples = 48, viewPreset = 'auto' } = {}) => {
  const interior = findRoomInteriorPoint(room);
  if (!interior) return null;

  const floorY = finite(room?.floorY, 0);
  const ceilingY = finite(room?.recommendedCeilingY, floorY + 2.8);
  const clearHeight = Math.max(ceilingY - floorY, 2.0);
  const safeEyeHeight = Math.max(1.2, Math.min(finite(eyeHeight, 1.55), clearHeight - 0.25));
  const bestRing = interior.outer;
  let bestDirection = { x: 1, z: 0 };
  let bestDistance = 0;
  const measureDirection = (direction) => {
    let distance = rayDistanceToRing(interior, direction, bestRing);
    for (const hole of interior.holes) {
      distance = Math.min(distance, rayDistanceToRing(interior, direction, hole));
    }
    return Number.isFinite(distance) ? distance : 0;
  };

  for (let index = 0; index < raySamples; index += 1) {
    const angle = (Math.PI * 2 * index) / raySamples;
    const direction = { x: Math.cos(angle), z: Math.sin(angle) };
    const distance = measureDirection(direction);
    if (distance > bestDistance) {
      bestDistance = distance;
      bestDirection = direction;
    }
  }

  const presetDirections = {
    front: { x: 0, z: 1 },
    back: { x: 0, z: -1 },
    left: { x: -1, z: 0 },
    right: { x: 1, z: 0 },
    'front-left': { x: -Math.SQRT1_2, z: Math.SQRT1_2 },
    'front-right': { x: Math.SQRT1_2, z: Math.SQRT1_2 },
    'back-left': { x: -Math.SQRT1_2, z: -Math.SQRT1_2 },
    'back-right': { x: Math.SQRT1_2, z: -Math.SQRT1_2 },
  };
  const requestedDirection = presetDirections[String(viewPreset || 'auto').toLowerCase()];
  if (requestedDirection) {
    const requestedDistance = measureDirection(requestedDirection);
    // Honour the requested camera angle only when it has useful room depth.
    // Otherwise keep the automatically chosen clear direction; this avoids
    // dropping the camera into a wall on narrow/concave footprints.
    if (requestedDistance >= 0.55) {
      bestDirection = requestedDirection;
      bestDistance = requestedDistance;
    }
  }

  if (bestDistance < 0.4) return null;
  // Keep the look target inside the room even for narrow rooms.
  const lookDistance = Math.max(0.25, bestDistance * 0.72);
  const eye = [interior.x, floorY + safeEyeHeight, interior.z];
  const look = [
    interior.x + bestDirection.x * lookDistance,
    floorY + safeEyeHeight + 0.015,
    interior.z + bestDirection.z * lookDistance,
  ];

  return {
    roomId: room?.id ? String(room.id) : null,
    eye,
    look,
    up: [0, 1, 0],
    projection: 'perspective',
    eyeHeight: safeEyeHeight,
    direction: [bestDirection.x, bestDirection.z],
    requestedViewPreset: String(viewPreset || 'auto'),
    interiorPoint: { x: interior.x, z: interior.z },
    clearance: interior.clearance,
    furnitureAvoided: interior.furnitureAvoided !== false,
  };
};

const cross2D = (ax, az, bx, bz) => ax * bz - az * bx;

const clampNumber = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

const getRoomBoundarySegments = (outer, holes) => {
  const rings = [outer, ...holes];
  const segments = [];
  rings.forEach((ring, ringIndex) => {
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length <= 1e-8) continue;
      segments.push({
        a,
        b,
        dx,
        dz,
        length,
        tangent: { x: dx / length, z: dz / length },
        ringIndex,
        edgeIndex: index,
      });
    }
  });
  return segments;
};

const segmentIntersectionParameters = (start, end, edge) => {
  const rx = end.x - start.x;
  const rz = end.z - start.z;
  const sx = edge.b.x - edge.a.x;
  const sz = edge.b.z - edge.a.z;
  const denominator = cross2D(rx, rz, sx, sz);
  if (Math.abs(denominator) <= 1e-10) return [];

  const qpx = edge.a.x - start.x;
  const qpz = edge.a.z - start.z;
  const t = cross2D(qpx, qpz, sx, sz) / denominator;
  const u = cross2D(qpx, qpz, rx, rz) / denominator;
  if (t < -1e-8 || t > 1 + 1e-8 || u < -1e-8 || u > 1 + 1e-8) return [];
  return [clampNumber(t, 0, 1)];
};

const pointOnSegmentAt = (start, end, t) => ({
  x: start.x + (end.x - start.x) * t,
  z: start.z + (end.z - start.z) * t,
});

/**
 * Finds the furthest point on a movement segment that remains inside the room
 * and at least `margin` metres from every outer wall and polygon hole. Boundary
 * crossing parameters are included explicitly so narrow holes cannot be
 * skipped by a coarse fixed-step sample.
 */
const clipRoomMovementSegment = (room, start, end, outer, holes, segments, margin, iterations = 24) => {
  const isSafe = (point) => pointInRoom(point, outer, holes)
    && roomPointClearance(point, outer, holes) >= margin + 1e-4;

  if (!isSafe(start)) return { point: start, blocked: true, safe: false };
  if (isSafe(end)) {
    // Even when the endpoint is valid, the path may cross a concave notch or
    // a polygon hole and emerge on the other side. Inspect all exact boundary
    // intersections before accepting the endpoint.
    const intersections = segments.flatMap((edge) => segmentIntersectionParameters(start, end, edge));
    const parameters = [...new Set([0, ...intersections, 1].map((value) => Number(value.toFixed(10))))]
      .sort((a, b) => a - b);
    for (let index = 1; index < parameters.length; index += 1) {
      const previousT = parameters[index - 1];
      const currentT = parameters[index];
      const midpoint = pointOnSegmentAt(start, end, (previousT + currentT) / 2);
      const boundaryPoint = pointOnSegmentAt(start, end, currentT);
      if (!isSafe(midpoint) || !isSafe(boundaryPoint)) {
        let low = previousT;
        let high = currentT;
        for (let step = 0; step < iterations; step += 1) {
          const middle = (low + high) / 2;
          if (isSafe(pointOnSegmentAt(start, end, middle))) low = middle;
          else high = middle;
        }
        return { point: pointOnSegmentAt(start, end, low), blocked: true, safe: true };
      }
    }
    return { point: end, blocked: false, safe: true };
  }

  const intersections = segments.flatMap((edge) => segmentIntersectionParameters(start, end, edge));
  const parameters = [...new Set([0, ...intersections, 1].map((value) => Number(value.toFixed(10))))]
    .sort((a, b) => a - b);
  let lastSafeT = 0;
  const distance = Math.hypot(end.x - start.x, end.z - start.z);
  const sampleCount = Math.max(8, Math.min(256, Math.ceil(distance / Math.max(margin * 0.5, 0.025))));
  for (let sample = 1; sample <= sampleCount; sample += 1) {
    parameters.push(sample / sampleCount);
  }
  const ordered = [...new Set(parameters.map((value) => Number(value.toFixed(10))))].sort((a, b) => a - b);

  for (let index = 1; index < ordered.length; index += 1) {
    const currentT = ordered[index];
    const point = pointOnSegmentAt(start, end, currentT);
    if (isSafe(point)) {
      lastSafeT = currentT;
      continue;
    }

    let low = lastSafeT;
    let high = currentT;
    for (let step = 0; step < iterations; step += 1) {
      const middle = (low + high) / 2;
      if (isSafe(pointOnSegmentAt(start, end, middle))) low = middle;
      else high = middle;
    }
    return { point: pointOnSegmentAt(start, end, low), blocked: true, safe: true };
  }

  return { point: end, blocked: false, safe: true };
};

/**
 * Resolves first-person movement against an authored or detected room polygon.
 * The eye is kept inside the room footprint (and outside boundary holes),
 * while tangential movement is projected along the nearest wall so the user
 * can slide naturally instead of becoming stuck at a corner. The view vector
 * is intentionally not handled here; CameraManager applies the eye correction
 * to both eye and look only when this function actually blocks translation.
 *
 * @param {object} room Room with boundary.outer, optional boundary.holes,
 *   floorY and recommendedCeilingY.
 * @param {number[]} previousEye Last accepted camera eye [x, y, z].
 * @param {number[]} desiredEye Camera eye after the requested movement.
 * @param {{margin?:number, samples?:number, allowSlide?:boolean}} options
 * @returns {number[]|null} Resolved eye position, or null for invalid geometry.
 */
export const resolveRoomCameraMovement = (
  room,
  previousEye,
  desiredEye,
  { margin = 0.10, samples = 48, allowSlide = true } = {},
) => {
  if (!Array.isArray(desiredEye) || desiredEye.length < 3) return null;
  const outer = normalizeRing(room?.boundary?.outer);
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map(normalizeRing)
    .filter((ring) => ring.length >= 3);
  if (outer.length < 3) return null;

  const desiredValues = desiredEye.slice(0, 3).map(Number);
  if (!desiredValues.every(Number.isFinite)) return null;
  const previousValues = Array.isArray(previousEye) && previousEye.length >= 3
    ? previousEye.slice(0, 3).map(Number)
    : [];
  const hasPrevious = previousValues.length === 3 && previousValues.every(Number.isFinite);

  const interior = findRoomInteriorPoint(room, Math.max(36, Math.min(64, Number(samples) || 48)), { avoidFurniture: false });
  if (!interior) return null;
  const segments = getRoomBoundarySegments(outer, holes);
  const maxUsableMargin = Math.max(0.015, interior.clearance * 0.45);
  const safeMargin = clampNumber(Number(margin) || 0.10, 0.015, Math.min(0.35, maxUsableMargin));
  const isSafe = (point) => pointInRoom(point, outer, holes)
    && roomPointClearance(point, outer, holes) >= safeMargin + 1e-4;

  let start = hasPrevious
    ? { x: previousValues[0], z: previousValues[2] }
    : { x: interior.x, z: interior.z };

  if (!isSafe(start)) {
    // When re-locking from outside (Free View), enter at a deterministic safe
    // interior point. When the camera is already inside but too close to a
    // wall, move only as far inward as needed along the line to the interior.
    const wasInside = pointInRoom(start, outer, holes);
    if (wasInside) {
      let low = 0;
      let high = 1;
      for (let step = 0; step < 26; step += 1) {
        const middle = (low + high) / 2;
        const candidate = pointOnSegmentAt(start, interior, middle);
        if (isSafe(candidate)) high = middle;
        else low = middle;
      }
      start = pointOnSegmentAt(start, interior, high);
    } else {
      start = { x: interior.x, z: interior.z };
    }
  }

  const desired = { x: desiredValues[0], z: desiredValues[2] };
  let resolved = clipRoomMovementSegment(room, start, desired, outer, holes, segments, safeMargin, 26);
  let bestPoint = resolved.point;

  if (resolved.blocked && allowSlide) {
    const delta = { x: desired.x - bestPoint.x, z: desired.z - bestPoint.z };
    const candidates = segments
      .map((edge) => ({
        edge,
        distance: distanceToSegment(bestPoint, edge.a, edge.b),
      }))
      .filter((entry) => entry.distance <= safeMargin + 0.18)
      .sort((a, b) => a.distance - b.distance);

    // Evaluate both adjacent wall tangents near a corner. This allows movement
    // to slide along the useful face while rejecting the outward component.
    const selected = candidates.length ? candidates.slice(0, 4) : segments
      .map((edge) => ({ edge, distance: distanceToSegment(bestPoint, edge.a, edge.b) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 1);
    let bestProgress = 0;
    for (const { edge } of selected) {
      const tangent = edge.tangent;
      const distanceAlong = delta.x * tangent.x + delta.z * tangent.z;
      if (Math.abs(distanceAlong) < 1e-4) continue;
      const projected = {
        x: bestPoint.x + tangent.x * distanceAlong,
        z: bestPoint.z + tangent.z * distanceAlong,
      };
      const slideResult = clipRoomMovementSegment(
        room,
        bestPoint,
        projected,
        outer,
        holes,
        segments,
        safeMargin,
        26,
      );
      const progress = (slideResult.point.x - bestPoint.x) * delta.x
        + (slideResult.point.z - bestPoint.z) * delta.z;
      if (progress > bestProgress + 1e-7) {
        bestProgress = progress;
        bestPoint = slideResult.point;
      }
    }
  }

  const floorY = finite(room?.floorY, 0);
  const ceilingY = finite(room?.recommendedCeilingY, floorY + 2.8);
  const minY = floorY + 0.45;
  const maxY = Math.max(minY + 0.25, ceilingY - 0.12);
  const requestedY = desiredValues[1];
  const y = clampNumber(requestedY, minY, maxY);
  return [bestPoint.x, y, bestPoint.z];
};
