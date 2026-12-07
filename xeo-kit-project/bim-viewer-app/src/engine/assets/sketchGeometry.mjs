const EPSILON = 1e-8;

const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const cross2D = (a, b, c) => (
  (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
);

function cleanRing(source) {
  if (!Array.isArray(source)) throw new Error('Room boundary is missing.');
  const points = source.map((point) => ({ x: finite(point?.x, NaN), z: finite(point?.z, NaN) }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));
  const ring = [];
  points.forEach((point) => {
    if (!ring.length || distance(ring[ring.length - 1], point) > EPSILON) ring.push(point);
  });
  if (ring.length > 2 && distance(ring[0], ring[ring.length - 1]) <= EPSILON) ring.pop();
  if (ring.length < 3) throw new Error('A generated room needs at least three distinct boundary points.');

  // Collinear intermediate vertices do not change the boundary and can cause
  // an ear-clipping triangulator to stall. Remove them while preserving corners.
  let changed = true;
  let guard = ring.length * 2;
  while (changed && guard > 0 && ring.length > 3) {
    changed = false;
    guard -= 1;
    for (let index = 0; index < ring.length; index += 1) {
      const previous = ring[(index - 1 + ring.length) % ring.length];
      const current = ring[index];
      const next = ring[(index + 1) % ring.length];
      if (Math.abs(cross2D(previous, current, next)) <= EPSILON) {
        ring.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  if (ring.length < 3) throw new Error('Room boundary is degenerate after removing collinear points.');
  return ring;
}

function signedArea(ring) {
  return ring.reduce((sum, point, index) => {
    const next = ring[(index + 1) % ring.length];
    return sum + point.x * next.z - next.x * point.z;
  }, 0) / 2;
}

function pointInTriangleStrict(point, a, b, c, orientation) {
  const ab = cross2D(a, b, point) * orientation;
  const bc = cross2D(b, c, point) * orientation;
  const ca = cross2D(c, a, point) * orientation;
  return ab > EPSILON && bc > EPSILON && ca > EPSILON;
}

/** Ear-clips a simple polygon. Returned indices address the returned clean ring. */
export function triangulateSimplePolygon(points) {
  const ring = cleanRing(points);
  const area = signedArea(ring);
  if (!Number.isFinite(area) || Math.abs(area) < 0.01) {
    throw new Error('Room boundary is too small or degenerate to create a floor.');
  }
  const orientation = area > 0 ? 1 : -1;
  const remaining = ring.map((_, index) => index);
  const triangles = [];
  let guard = ring.length * ring.length;

  while (remaining.length > 3 && guard > 0) {
    guard -= 1;
    let earFound = false;
    for (let index = 0; index < remaining.length; index += 1) {
      const previousIndex = remaining[(index - 1 + remaining.length) % remaining.length];
      const currentIndex = remaining[index];
      const nextIndex = remaining[(index + 1) % remaining.length];
      const a = ring[previousIndex];
      const b = ring[currentIndex];
      const c = ring[nextIndex];
      if (cross2D(a, b, c) * orientation <= EPSILON) continue;

      let containsVertex = false;
      for (const candidateIndex of remaining) {
        if (candidateIndex === previousIndex || candidateIndex === currentIndex || candidateIndex === nextIndex) continue;
        if (pointInTriangleStrict(ring[candidateIndex], a, b, c, orientation)) {
          containsVertex = true;
          break;
        }
      }
      if (containsVertex) continue;
      triangles.push([previousIndex, currentIndex, nextIndex]);
      remaining.splice(index, 1);
      earFound = true;
      break;
    }
    if (!earFound) throw new Error('Could not triangulate this room boundary. Check for touching or overlapping points.');
  }

  if (remaining.length === 3) triangles.push([...remaining]);
  if (triangles.length !== ring.length - 2) {
    throw new Error('Room floor triangulation did not produce a complete surface.');
  }
  return { ring, triangles, signedArea: area };
}

function createBuilder() {
  return { positions: [], normals: [], uv: [], indices: [] };
}

function normalizeNormal(normal) {
  const length = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  return normal.map((value) => value / length);
}

function pushTriangle(builder, a, b, c, normalHint = null, uvForPoint = null) {
  let pa = [...a];
  let pb = [...b];
  let pc = [...c];
  const computeNormal = () => {
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  };
  let normal = computeNormal();
  if (normalHint && normal[0] * normalHint[0] + normal[1] * normalHint[1] + normal[2] * normalHint[2] < 0) {
    [pb, pc] = [pc, pb];
    normal = computeNormal();
  }
  normal = normalizeNormal(normal);
  const base = builder.positions.length / 3;
  [pa, pb, pc].forEach((point) => {
    builder.positions.push(point[0], point[1], point[2]);
    builder.normals.push(normal[0], normal[1], normal[2]);
    const uv = uvForPoint ? uvForPoint(point) : [point[0], point[2]];
    builder.uv.push(uv[0], uv[1]);
  });
  builder.indices.push(base, base + 1, base + 2);
}

function pushQuad(builder, a, b, c, d, normalHint = null, uvForPoint = null) {
  pushTriangle(builder, a, b, c, normalHint, uvForPoint);
  pushTriangle(builder, a, c, d, normalHint, uvForPoint);
}

function buildFloorSlab(ring, triangles, elevationY, thickness) {
  const builder = createBuilder();
  const topY = elevationY;
  const bottomY = elevationY - thickness;
  const topNormal = [0, 1, 0];
  const bottomNormal = [0, -1, 0];
  triangles.forEach(([ia, ib, ic]) => {
    const a = ring[ia], b = ring[ib], c = ring[ic];
    const worldPoint = (point, y) => [point.x, y, point.z];
    // In the X/Z plane a positive 2D winding produces a negative world Y
    // normal, so the triangle order is reversed for the top face.
    const positive = cross2D(a, b, c) > 0;
    const top = positive ? [a, c, b] : [a, b, c];
    const bottom = positive ? [a, b, c] : [a, c, b];
    pushTriangle(builder, ...top.map((point) => worldPoint(point, topY)), topNormal);
    pushTriangle(builder, ...bottom.map((point) => worldPoint(point, bottomY)), bottomNormal);
  });

  ring.forEach((a, index) => {
    const b = ring[(index + 1) % ring.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz) || 1;
    const outward = normalizeNormal([dz / length, 0, -dx / length]);
    pushQuad(
      builder,
      [a.x, bottomY, a.z],
      [b.x, bottomY, b.z],
      [b.x, topY, b.z],
      [a.x, topY, a.z],
      outward,
      (point) => [point[0], point[1]],
    );
  });
  return builder;
}

function buildPerimeterWalls(ring, elevationY, height, thickness) {
  const builder = createBuilder();
  ring.forEach((start, index) => {
    const end = ring[(index + 1) % ring.length];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.01) return;
    const tx = dx / length;
    const tz = dz / length;
    const px = -tz;
    const pz = tx;
    const half = thickness / 2;
    const startExtended = { x: start.x - tx * half, z: start.z - tz * half };
    const endExtended = { x: end.x + tx * half, z: end.z + tz * half };
    const a = { x: startExtended.x + px * half, z: startExtended.z + pz * half };
    const b = { x: endExtended.x + px * half, z: endExtended.z + pz * half };
    const c = { x: endExtended.x - px * half, z: endExtended.z - pz * half };
    const d = { x: startExtended.x - px * half, z: startExtended.z - pz * half };
    const bottom = elevationY;
    const top = elevationY + height;
    const point = (item, y) => [item.x, y, item.z];
    const leftNormal = [px, 0, pz];
    const rightNormal = [-px, 0, -pz];
    const startNormal = [-tx, 0, -tz];
    const endNormal = [tx, 0, tz];
    const wallUv = (item) => [item[0], item[1]];

    pushQuad(builder, point(a, top), point(b, top), point(c, top), point(d, top), [0, 1, 0], wallUv);
    pushQuad(builder, point(d, bottom), point(c, bottom), point(b, bottom), point(a, bottom), [0, -1, 0], wallUv);
    pushQuad(builder, point(a, bottom), point(b, bottom), point(b, top), point(a, top), leftNormal, wallUv);
    pushQuad(builder, point(c, bottom), point(d, bottom), point(d, top), point(c, top), rightNormal, wallUv);
    pushQuad(builder, point(d, bottom), point(a, bottom), point(a, top), point(d, top), startNormal, wallUv);
    pushQuad(builder, point(b, bottom), point(c, bottom), point(c, top), point(b, top), endNormal, wallUv);
  });
  return builder;
}

/** Build a room's renderable floor slab and perimeter wall meshes in scene X/Z metres. */
export function buildSketchRoomGeometry(room, levelElevationY = 0) {
  const { ring, triangles, signedArea: area } = triangulateSimplePolygon(room?.boundary?.outer);
  const elevationY = finite(levelElevationY, 0);
  const wallHeight = Math.max(0.5, Math.min(20, finite(room?.wallHeight, 3)));
  const wallThickness = Math.max(0.05, Math.min(1, finite(room?.wallThickness, 0.15)));
  const floorThickness = Math.max(0.02, Math.min(0.5, finite(room?.floorThickness, 0.12)));
  const floor = buildFloorSlab(ring, triangles, elevationY, floorThickness);
  const walls = buildPerimeterWalls(ring, elevationY, wallHeight, wallThickness);

  if (!floor.indices.length || !walls.indices.length) {
    throw new Error('Room geometry is empty after generation.');
  }
  return {
    floor,
    walls,
    areaM2: Math.abs(area),
    wallSegmentCount: ring.length,
    elevationY,
    wallHeight,
    wallThickness,
    floorThickness,
  };
}
