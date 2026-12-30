const finite = (value, fallback = NaN) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const normalizeRing = (ring) => (Array.isArray(ring) ? ring : [])
  .map((point) => ({ x: finite(point?.x), z: finite(point?.z) }))
  .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));

const pointInRing = (point, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const cross = (point.x - a.x) * (b.z - a.z) - (point.z - a.z) * (b.x - a.x);
    const dot = (point.x - a.x) * (b.x - a.x) + (point.z - a.z) * (b.z - a.z);
    const lengthSquared = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
    if (Math.abs(cross) <= 1e-7 && dot >= -1e-7 && dot <= lengthSquared + 1e-7) return true;
    if (((a.z > point.z) !== (b.z > point.z))
      && point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x) inside = !inside;
  }
  return inside;
};

const pointInRoom = (point, outer, holes) => outer.length >= 3
  && pointInRing(point, outer)
  && !holes.some((hole) => pointInRing(point, hole));

const distanceToSegment = (point, a, b) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared <= 1e-12) return Math.hypot(point.x - a.x, point.z - a.z);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
  return Math.hypot(point.x - a.x - dx * t, point.z - a.z - dz * t);
};

const clearanceToRings = (point, rings) => {
  let clearance = Infinity;
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 1) {
      clearance = Math.min(clearance, distanceToSegment(point, ring[index], ring[(index + 1) % ring.length]));
    }
  }
  return clearance;
};

const ringCentroid = (ring) => {
  let twiceArea = 0;
  let x = 0;
  let z = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const current = ring[index];
    const next = ring[(index + 1) % ring.length];
    const cross = current.x * next.z - next.x * current.z;
    twiceArea += cross;
    x += (current.x + next.x) * cross;
    z += (current.z + next.z) * cross;
  }
  if (Math.abs(twiceArea) <= 1e-9) return null;
  return { x: x / (3 * twiceArea), z: z / (3 * twiceArea) };
};

const findSafeInteriorCenter = (outer, holes) => {
  const centroid = ringCentroid(outer);
  if (centroid && pointInRoom(centroid, outer, holes)) {
    return { ...centroid, clearance: clearanceToRings(centroid, [outer, ...holes]), source: 'centroid' };
  }
  const minX = Math.min(...outer.map((point) => point.x));
  const maxX = Math.max(...outer.map((point) => point.x));
  const minZ = Math.min(...outer.map((point) => point.z));
  const maxZ = Math.max(...outer.map((point) => point.z));
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  if (!(spanX > 1e-5 && spanZ > 1e-5)) return null;
  let best = null;
  let bestClearance = -Infinity;
  const divisionsX = 48;
  const divisionsZ = Math.max(24, Math.min(64, Math.round(divisionsX * spanZ / spanX)));
  for (let xIndex = 0; xIndex < divisionsX; xIndex += 1) {
    for (let zIndex = 0; zIndex < divisionsZ; zIndex += 1) {
      const point = {
        x: minX + ((xIndex + 0.5) / divisionsX) * spanX,
        z: minZ + ((zIndex + 0.5) / divisionsZ) * spanZ,
      };
      if (!pointInRoom(point, outer, holes)) continue;
      const clearance = clearanceToRings(point, [outer, ...holes]);
      if (clearance > bestClearance) {
        best = point;
        bestClearance = clearance;
      }
    }
  }
  return best ? { ...best, clearance: bestClearance, source: 'interior' } : null;
};

export const getRoomFloorCenter = (room) => {
  const outer = normalizeRing(room?.boundary?.outer);
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map(normalizeRing)
    .filter((ring) => ring.length >= 3);
  if (outer.length < 3) return null;
  const center = findSafeInteriorCenter(outer, holes);
  if (!center) return null;
  const floorY = finite(room?.floorY, 0);
  const ceilingY = Math.max(floorY + 2, finite(room?.recommendedCeilingY, floorY + 2.8));
  return {
    x: center.x,
    z: center.z,
    floorY,
    ceilingY,
    clearance: center.clearance,
    source: center.source,
  };
};
