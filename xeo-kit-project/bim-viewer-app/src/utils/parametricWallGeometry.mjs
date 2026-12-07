import { tessellateWall, wallLength, wallOutlinePolygon } from './parametricFloorPlan.mjs';

const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const normalize = (v) => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return v.map((value) => value / length);
};

function createBuilder() {
  return { positions: [], normals: [], uv: [], indices: [] };
}

function pushTriangle(builder, points, normalHint) {
  let [a, b, c] = points;
  const cross = (p, q, r) => {
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  };
  let rawNormal = cross(a, b, c);
  if (normalHint && rawNormal[0] * normalHint[0] + rawNormal[1] * normalHint[1] + rawNormal[2] * normalHint[2] < 0) {
    [b, c] = [c, b];
    rawNormal = cross(a, b, c);
  }
  const normal = normalize(rawNormal);
  const base = builder.positions.length / 3;
  [a, b, c].forEach((point) => {
    builder.positions.push(point[0], point[1], point[2]);
    builder.normals.push(...normal);
    builder.uv.push(point[0], point[1]);
  });
  builder.indices.push(base, base + 1, base + 2);
}

function pushQuad(builder, a, b, c, d, normalHint) {
  pushTriangle(builder, [a, b, c], normalHint);
  pushTriangle(builder, [a, c, d], normalHint);
}

function appendPrism(builder, start, end, bottomY, topY, thickness) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.01 || topY - bottomY < 0.01) return;
  const tx = dx / length;
  const tz = dz / length;
  const px = -tz;
  const pz = tx;
  const half = thickness / 2;
  const point = (along, normal, y) => [
    start.x + (tx * along) + (px * normal),
    y,
    start.z + (tz * along) + (pz * normal),
  ];
  const a0 = point(0, -half, bottomY);
  const b0 = point(length, -half, bottomY);
  const c0 = point(length, half, bottomY);
  const d0 = point(0, half, bottomY);
  const a1 = point(0, -half, topY);
  const b1 = point(length, -half, topY);
  const c1 = point(length, half, topY);
  const d1 = point(0, half, topY);

  pushQuad(builder, a1, b1, c1, d1, [0, 1, 0]);
  pushQuad(builder, d0, c0, b0, a0, [0, -1, 0]);
  pushQuad(builder, a0, b0, b1, a1, [px, 0, pz]);
  pushQuad(builder, c0, d0, d1, c1, [-px, 0, -pz]);
  pushQuad(builder, d0, a0, a1, d1, [-tx, 0, -tz]);
  pushQuad(builder, b0, c0, c1, b1, [tx, 0, tz]);
}

function mergeIntervals(intervals, length) {
  const sorted = intervals.map((item) => ({
    start: Math.max(0, finite(item.offset)),
    end: Math.min(length, finite(item.offset) + finite(item.width)),
    sill: Math.max(0, finite(item.sillHeight)),
    top: Math.max(0, finite(item.sillHeight) + finite(item.height)),
  })).filter((item) => item.end - item.start > 0.01).sort((a, b) => a.start - b.start);
  const result = [];
  for (const interval of sorted) {
    const previous = result[result.length - 1];
    if (previous && interval.start < previous.end - 1e-4) {
      // Overlapping opening spans cannot be represented independently; merge
      // them into the larger opening envelope to avoid a thin wall sliver.
      previous.end = Math.max(previous.end, interval.end);
      previous.sill = Math.min(previous.sill, interval.sill);
      previous.top = Math.max(previous.top, interval.top);
    } else result.push({ ...interval });
  }
  return result;
}


function signedArea2D(points) {
  return points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.z - next.x * point.z;
  }, 0) / 2;
}

function cross2D(a, b, c) {
  return ((b.x - a.x) * (c.z - a.z)) - ((b.z - a.z) * (c.x - a.x));
}

function pointInTriangle2D(point, a, b, c, orientation) {
  const ab = cross2D(a, b, point) * orientation;
  const bc = cross2D(b, c, point) * orientation;
  const ca = cross2D(c, a, point) * orientation;
  return ab >= -1e-8 && bc >= -1e-8 && ca >= -1e-8;
}

/** Ear-clipping triangulation for the simple outline of a swept curved wall. */
function triangulateSimplePolygon(points) {
  if (!Array.isArray(points) || points.length < 3) return [];
  const orientation = signedArea2D(points) >= 0 ? 1 : -1;
  const remaining = points.map((_, index) => index);
  const triangles = [];
  let guard = points.length * points.length;
  while (remaining.length > 3 && guard > 0) {
    guard -= 1;
    let clipped = false;
    for (let index = 0; index < remaining.length; index += 1) {
      const previous = remaining[(index - 1 + remaining.length) % remaining.length];
      const current = remaining[index];
      const next = remaining[(index + 1) % remaining.length];
      const a = points[previous], b = points[current], c = points[next];
      if (cross2D(a, b, c) * orientation <= 1e-9) continue;
      const containsVertex = remaining.some((candidate) => (
        candidate !== previous && candidate !== current && candidate !== next &&
        pointInTriangle2D(points[candidate], a, b, c, orientation)
      ));
      if (containsVertex) continue;
      triangles.push([previous, current, next]);
      remaining.splice(index, 1);
      clipped = true;
      break;
    }
    if (!clipped) return [];
  }
  if (remaining.length === 3) triangles.push([...remaining]);
  return triangles;
}

function appendExtrudedPolygon(builder, outline, bottomY, topY) {
  const triangles = triangulateSimplePolygon(outline);
  if (!triangles.length) return false;
  const bottom = (point) => [point.x, bottomY, point.z];
  const top = (point) => [point.x, topY, point.z];
  triangles.forEach(([ia, ib, ic]) => {
    const a = outline[ia], b = outline[ib], c = outline[ic];
    pushTriangle(builder, [top(a), top(b), top(c)], [0, 1, 0]);
    pushTriangle(builder, [bottom(a), bottom(b), bottom(c)], [0, -1, 0]);
  });
  for (let index = 0; index < outline.length; index += 1) {
    const a = outline[index];
    const b = outline[(index + 1) % outline.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const hint = signedArea2D(outline) >= 0 ? [dz, 0, -dx] : [-dz, 0, dx];
    pushQuad(builder, top(a), top(b), bottom(b), bottom(a), hint);
  }
  return true;
}

function buildArcWall(builder, wall, baseY) {
  const outline = wallOutlinePolygon(wall);
  if (appendExtrudedPolygon(builder, outline, baseY, baseY + wall.height)) return;
  // Defensive fallback for near-self-intersecting outlines. This remains
  // watertight per segment, though the preferred path is the single swept mesh.
  const points = tessellateWall(wall, 0.18);
  for (let index = 1; index < points.length; index += 1) {
    appendPrism(builder, points[index - 1], points[index], baseY, baseY + wall.height, wall.thickness);
  }
}

function buildStraightWall(builder, wall, baseY, openings) {
  const start = { x: wall.start.x, z: wall.start.z };
  const end = { x: wall.end.x, z: wall.end.z };
  const length = wallLength(wall);
  const thickness = wall.thickness;
  const topY = baseY + wall.height;
  const intervals = mergeIntervals(openings, length);
  let cursor = 0;
  const pointAt = (offset) => ({
    x: start.x + ((end.x - start.x) * (offset / length)),
    z: start.z + ((end.z - start.z) * (offset / length)),
  });
  for (const opening of intervals) {
    if (opening.start > cursor + 0.005) {
      appendPrism(builder, pointAt(cursor), pointAt(opening.start), baseY, topY, thickness);
    }
    const openingBottom = baseY + Math.min(wall.height, opening.sill);
    const openingTop = baseY + Math.min(wall.height, opening.top);
    if (openingBottom > baseY + 0.005) appendPrism(builder, pointAt(opening.start), pointAt(opening.end), baseY, openingBottom, thickness);
    if (openingTop < topY - 0.005) appendPrism(builder, pointAt(opening.start), pointAt(opening.end), openingTop, topY, thickness);
    cursor = Math.max(cursor, opening.end);
  }
  if (cursor < length - 0.005) appendPrism(builder, pointAt(cursor), pointAt(length), baseY, topY, thickness);
}

/** Build a wall solid as triangle meshes in the shared HCI world X/Y/Z frame. */
export function buildParametricWallGeometry(wall, levelElevationY = 0, openings = []) {
  if (!wall?.start || !wall?.end) throw new Error('Parametric wall endpoints are required.');
  const builder = createBuilder();
  const baseY = finite(levelElevationY) + finite(wall.baseY);
  const wallOpenings = (Array.isArray(openings) ? openings : []).filter((opening) => opening.hostWallId === wall.id);
  if (wall.kind === 'arc') {
    // Sweep one continuous wall outline along the arc to avoid the visible
    // seams and overlapping end caps produced by a chain of box segments.
    buildArcWall(builder, wall, baseY);
  } else buildStraightWall(builder, wall, baseY, wallOpenings);

  if (!builder.indices.length) throw new Error(`Wall ${wall.id} produced empty geometry.`);
  const xs = [], ys = [], zs = [];
  for (let index = 0; index < builder.positions.length; index += 3) {
    xs.push(builder.positions[index]); ys.push(builder.positions[index + 1]); zs.push(builder.positions[index + 2]);
  }
  return {
    ...builder,
    triangleCount: builder.indices.length / 3,
    length: wallLength(wall),
    bounds: { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys), minZ: Math.min(...zs), maxZ: Math.max(...zs) },
    openingCount: wallOpenings.length,
  };
}


/** Build crisp top, bottom and vertical silhouette edges for generated wall solids.
 * IFC-imported entities are rendered with edge overlays; this gives authored walls
 * the same technical outline treatment in the Xeokit scene. */
export function buildParametricWallEdgeGeometry(wall, levelElevationY = 0) {
  const outline = wallOutlinePolygon(wall);
  if (!Array.isArray(outline) || outline.length < 4) throw new Error('Wall outline is unavailable for edge generation.');
  const bottomY = finite(levelElevationY) + finite(wall.baseY);
  const topY = bottomY + finite(wall.height, 3);
  const positions = [];
  const addLine = (a, b) => positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
  // Always draw the tessellated top/bottom perimeter so curved outlines stay
  // smooth. Vertical edges are only needed at the four ends of the two wall
  // faces; drawing one at every arc sample creates a bright striped wall.
  for (let index = 0; index < outline.length; index += 1) {
    const current = outline[index];
    const next = outline[(index + 1) % outline.length];
    addLine({ ...current, y: bottomY }, { ...next, y: bottomY });
    addLine({ ...current, y: topY }, { ...next, y: topY });
  }
  const half = Math.floor(outline.length / 2);
  const verticalIndices = [...new Set([0, Math.max(0, half - 1), half, outline.length - 1])];
  for (const index of verticalIndices) {
    const current = outline[index];
    addLine({ ...current, y: bottomY }, { ...current, y: topY });
  }
  return { positions, segmentCount: positions.length / 6, verticalSegmentCount: verticalIndices.length, bounds: { minY: bottomY, maxY: topY } };
}
