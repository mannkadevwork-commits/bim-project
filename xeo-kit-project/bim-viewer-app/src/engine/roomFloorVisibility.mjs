const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;

const pointInRing = (point, ring) => {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index];
    const b = ring[previous];
    const intersects = ((a.z > point.z) !== (b.z > point.z))
      && point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
};

const isInsideRoom = (point, room) => {
  const outer = room?.boundary?.outer || [];
  if (outer.length < 3 || !pointInRing(point, outer)) return false;
  return !(room?.boundary?.holes || []).some((hole) => hole.length >= 3 && pointInRing(point, hole));
};

const identityMatches = (entity, meta, identitySet) => {
  if (!identitySet?.has) return false;
  const ids = [
    entity?.id,
    entity?.globalId,
    entity?.GlobalId,
    entity?._hciGlobalId,
    meta?.id,
    meta?.globalId,
    meta?.GlobalId,
    meta?.externalId,
    meta?.attributes?.GlobalId,
  ].map((value) => String(value ?? '').trim()).filter(Boolean);
  return ids.some((id) => identitySet.has(id));
};

const isFloorLike = (entity, meta) => {
  const type = [meta?.type, meta?.ifcType, meta?.objectType, entity?.type, meta?.predefinedType]
    .map((value) => String(value || '').toLowerCase()).join(' ');
  const category = String(meta?.category || meta?.classification || entity?._hciAssetMeta?.assetCategory || '').toLowerCase();
  const name = `${meta?.name || ''} ${entity?.name || ''}`.toLowerCase();
  return /ifcslab|ifcfloor|ifccovering/.test(type)
    || category === 'floor'
    || category === 'flooring'
    || entity?._hciRoomFloor === true
    || /\b(floor|flooring|slab)\b/.test(name);
};

export function isRoomFloorSurfaceInRoom(entity, room, meta = null, identitySet = null) {
  if (!entity || !room?.id || !isFloorLike(entity, meta)) return false;
  if (identityMatches(entity, meta, identitySet)) return true;

  const aabb = Array.from(entity.aabb || []).slice(0, 6).map(finite);
  const outer = (room.boundary?.outer || [])
    .map((point) => ({ x: finite(point?.x), z: finite(point?.z) }))
    .filter((point) => point.x != null && point.z != null);
  if (aabb.length !== 6 || aabb.some((value) => value == null) || outer.length < 3) return false;

  const [minX, minY, minZ, maxX, maxY, maxZ] = aabb;
  if (maxX <= minX || maxZ <= minZ || maxY < minY) return false;
  const floorY = finite(room.floorY) ?? minY;
  const centerY = (minY + maxY) / 2;
  if (Math.abs(centerY - floorY) > 0.72 || minY > floorY + 0.42 || maxY < floorY - 0.65) return false;

  const roomXs = outer.map((point) => point.x);
  const roomZs = outer.map((point) => point.z);
  const roomMinX = Math.min(...roomXs);
  const roomMaxX = Math.max(...roomXs);
  const roomMinZ = Math.min(...roomZs);
  const roomMaxZ = Math.max(...roomZs);
  const divisions = 9;
  let roomSamples = 0;
  let coveredSamples = 0;
  for (let xIndex = 0; xIndex < divisions; xIndex += 1) {
    for (let zIndex = 0; zIndex < divisions; zIndex += 1) {
      const point = {
        x: roomMinX + ((xIndex + 0.5) / divisions) * (roomMaxX - roomMinX),
        z: roomMinZ + ((zIndex + 0.5) / divisions) * (roomMaxZ - roomMinZ),
      };
      if (!isInsideRoom(point, room)) continue;
      roomSamples += 1;
      if (point.x >= minX - 0.06 && point.x <= maxX + 0.06 && point.z >= minZ - 0.06 && point.z <= maxZ + 0.06) {
        coveredSamples += 1;
      }
    }
  }
  if (!roomSamples) return false;
  return coveredSamples / roomSamples >= 0.72;
}
