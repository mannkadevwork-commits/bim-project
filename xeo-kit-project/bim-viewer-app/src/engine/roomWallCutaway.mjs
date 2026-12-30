const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;

const getAABBCenter = (aabb) => {
  if (!aabb || aabb.length < 6) return null;
  const values = Array.from(aabb).slice(0, 6).map(Number);
  if (!values.every(Number.isFinite)) return null;
  return { x: (values[0] + values[3]) / 2, z: (values[2] + values[5]) / 2 };
};

const pointSegmentDistance = (point, a, b) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-8) return Math.hypot(point.x - a.x, point.z - a.z);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
  return Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t));
};

const getRingWinding = (points) => {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    area += current.x * next.z - next.x * current.z;
  }
  return area >= 0 ? 1 : -1;
};

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

export const getCameraFacingRoomEdges = (room, cameraEye, {
  previousEdgeIndices = [],
  distanceHysteresis = 0.48,
  scoreHysteresis = 0.14,
} = {}) => {
  const outer = (Array.isArray(room?.boundary?.outer) ? room.boundary.outer : [])
    .map((point) => ({ x: finite(point?.x), z: finite(point?.z) }))
    .filter((point) => point.x != null && point.z != null);
  const eyeX = finite(cameraEye?.[0]);
  const eyeY = finite(cameraEye?.[1]);
  const eyeZ = finite(cameraEye?.[2]);
  if (outer.length < 3 || eyeX == null || eyeY == null || eyeZ == null) return [];

  const xs = outer.map((point) => point.x);
  const zs = outer.map((point) => point.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const roomSpan = Math.max(maxX - minX, maxZ - minZ, 0.5);
  const center = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
  const cameraX = eyeX - center.x;
  const cameraZ = eyeZ - center.z;
  const cameraDistance = Math.hypot(cameraX, cameraZ);
  if (cameraDistance < 0.35) return [];

  const floorY = finite(room?.floorY) ?? 0;
  const ceilingY = finite(room?.recommendedCeilingY) ?? floorY + 2.8;
  const roomHeight = Math.max(2, ceilingY - floorY);
  const cameraHeight = Math.max(0, eyeY - (floorY + roomHeight / 2));
  if (cameraHeight / cameraDistance > 1.85) return [];

  const nearWallDistance = clamp(roomSpan * 0.82, 1.55, 3.8);
  const exitDistance = nearWallDistance + clamp(Number(distanceHysteresis) || 0.48, 0.2, 0.8);
  const cameraPoint = { x: eyeX, z: eyeZ };
  const direction = { x: cameraX / cameraDistance, z: cameraZ / cameraDistance };
  const winding = getRingWinding(outer);
  const previous = new Set((Array.isArray(previousEdgeIndices) ? previousEdgeIndices : []).map(Number));
  const edges = outer.map((a, index) => {
    const b = outer[(index + 1) % outer.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) return null;
    const outward = { x: (dz / length) * winding, z: (-dx / length) * winding };
    return {
      index,
      a,
      b,
      score: outward.x * direction.x + outward.z * direction.z,
      distance: pointSegmentDistance(cameraPoint, a, b),
      wallId: room?.boundaryWallGlobalIds?.[index] || room?.boundaryWallIds?.[index] || null,
    };
  }).filter(Boolean).sort((left, right) => right.score - left.score);

  if (!edges.length || edges[0].score < 0.42) return [];
  const retained = edges.filter((edge) => previous.has(edge.index)
    && edge.distance <= exitDistance
    && edge.score >= Math.max(0.16, edges[0].score - 0.48));
  const bestScore = edges[0].score;
  const threshold = Math.max(0.48, bestScore - 0.22);
  const selected = edges.filter((edge) => edge.distance <= nearWallDistance
    && edge.score >= threshold - (previous.has(edge.index) ? scoreHysteresis : 0));
  const merged = new Map(selected.map((edge) => [edge.index, edge]));
  retained.forEach((edge) => merged.set(edge.index, edge));
  return [...merged.values()].sort((left, right) => right.score - left.score).slice(0, 2);
};

export const selectCameraFacingRoomWalls = (room, cameraEye, candidates = [], selectedEdges = null) => {
  const edges = Array.isArray(selectedEdges)
    ? selectedEdges
    : getCameraFacingRoomEdges(room, cameraEye);
  if (!edges.length || !Array.isArray(candidates) || !candidates.length) return [];

  const outer = room?.boundary?.outer || [];
  const points = outer.map((point) => ({ x: finite(point?.x), z: finite(point?.z) }))
    .filter((point) => point.x != null && point.z != null);
  if (points.length < 3) return [];
  const spanX = Math.max(...points.map((point) => point.x)) - Math.min(...points.map((point) => point.x));
  const spanZ = Math.max(...points.map((point) => point.z)) - Math.min(...points.map((point) => point.z));
  const tolerance = clamp(Math.max(spanX, spanZ) * 0.24, 0.72, 1.45);
  const selectedIds = new Set(edges.map((edge) => String(edge.wallId || '').trim()).filter(Boolean));
  const matches = [];

  for (const candidate of candidates) {
    const target = candidate?.target;
    const targetIds = [target?.id, target?.globalId, target?.GlobalId, target?._hciGlobalId]
      .map((value) => String(value ?? '').trim()).filter(Boolean);
    if (targetIds.some((id) => selectedIds.has(id))) {
      if (candidate?.base?.visible !== false) matches.push(candidate);
      continue;
    }
    const center = getAABBCenter(target?.aabb);
    if (!center || candidate?.base?.visible === false) continue;
    let nearest = null;
    for (const edge of edges) {
      const distance = pointSegmentDistance(center, edge.a, edge.b);
      if (!nearest || distance < nearest.distance) nearest = { edge, distance };
    }
    if (nearest && nearest.distance <= tolerance) matches.push(candidate);
  }

  return matches;
};
