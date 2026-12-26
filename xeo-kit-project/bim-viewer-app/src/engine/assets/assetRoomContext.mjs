const finite = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

export function pointInRoomBoundary(position, room) {
  if (!Array.isArray(position) || position.length < 3) return false;
  const x = Number(position[0]);
  const y = Number(position[1]);
  const z = Number(position[2]);
  const ring = room?.boundary?.outer;
  if (![x, y, z].every(Number.isFinite) || !Array.isArray(ring) || ring.length < 3) return false;

  const contains = (points) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
      const xi = Number(points[i]?.x);
      const zi = Number(points[i]?.z);
      const xj = Number(points[j]?.x);
      const zj = Number(points[j]?.z);
      if (![xi, zi, xj, zj].every(Number.isFinite)) continue;
      const cross = (x - xi) * (zj - zi) - (z - zi) * (xj - xi);
      const dot = (x - xi) * (xj - xi) + (z - zi) * (zj - zi);
      const lengthSq = (xj - xi) ** 2 + (zj - zi) ** 2;
      if (Math.abs(cross) <= 1e-7 && dot >= -1e-7 && dot <= lengthSq + 1e-7) return true;
      if (((zi > z) !== (zj > z)) && x < ((xj - xi) * (z - zi)) / ((zj - zi) || Number.EPSILON) + xi) inside = !inside;
    }
    return inside;
  };

  if (!contains(ring)) return false;
  if ((room?.boundary?.holes || []).some((hole) => Array.isArray(hole) && contains(hole))) return false;
  const floorY = Number(room?.floorY);
  const ceilingY = Number(room?.recommendedCeilingY);
  if (finite(room?.floorY) && y < floorY - 1.25) return false;
  if (finite(room?.recommendedCeilingY) && y > ceilingY + 1.25) return false;
  return true;
}

function roomArea(room) {
  const explicit = Number(room?.areaM2);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const ring = room?.boundary?.outer || [];
  if (ring.length < 3) return Infinity;
  let twiceArea = 0;
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length];
    twiceArea += Number(point.x) * Number(next.z) - Number(next.x) * Number(point.z);
  });
  return Math.abs(twiceArea) / 2;
}

/** Resolve a placed asset's spatial room without depending on Room Focus being active. */
export function resolveAssetRoomContext({ position, aabb = null, furnitureItem = null, rooms = [], activeRoom = null, selectedRoom = null } = {}) {
  const candidates = [...new Map([activeRoom, selectedRoom, ...(Array.isArray(rooms) ? rooms : [])]
    .filter((room) => room?.id)
    .map((room) => [String(room.id), room])).values()];
  const assignmentIds = [furnitureItem?.roomId, furnitureItem?.ceilingRoomId].filter(Boolean).map(String);
  const probes = [];
  if ((Array.isArray(aabb) || ArrayBuffer.isView(aabb)) && aabb.length >= 6) {
    const bounds = Array.from(aabb, Number).slice(0, 6);
    if (bounds.every(Number.isFinite)) probes.push([
      (bounds[0] + bounds[3]) / 2,
      (bounds[1] + bounds[4]) / 2,
      (bounds[2] + bounds[5]) / 2,
    ]);
  }
  if (Array.isArray(position) && position.length >= 3) probes.push(position);
  if (Array.isArray(furnitureItem?.position) && furnitureItem.position.length >= 3) probes.push(furnitureItem.position);
  const valid = candidates.filter((room) => probes.some((probe) => pointInRoomBoundary(probe, room)));
  if (!valid.length) {
    if (!probes.length) {
      return candidates.find((room) => [room.id, room.navigationRoomId].filter(Boolean).some((id) => assignmentIds.includes(String(id)))) || null;
    }
    return null;
  }
  valid.sort((a, b) => {
    const aAssigned = [a.id, a.navigationRoomId].filter(Boolean).some((id) => assignmentIds.includes(String(id)));
    const bAssigned = [b.id, b.navigationRoomId].filter(Boolean).some((id) => assignmentIds.includes(String(id)));
    if (aAssigned !== bAssigned) return aAssigned ? -1 : 1;
    if (String(a.levelId || '') !== String(b.levelId || '')) return 0;
    return roomArea(a) - roomArea(b);
  });
  return valid[0] || null;
}

export function supportsWallAlignment(furnitureItem = {}, model = {}) {
  const source = [
    furnitureItem?.name,
    furnitureItem?.assetName,
    furnitureItem?.assetCategory,
    furnitureItem?.catalogCategory,
    furnitureItem?.category,
    model?.name,
    model?._assetMeta?.assetType,
    model?._assetMeta?.category,
  ].filter(Boolean).join(' ').toLowerCase();
  if (!source) return false;
  if (/\b(plant|lamp|light|stool|chair|rug|carpet|vase|decor|ornament|curtain|pillow|cushion)\b/.test(source)) return false;
  return /wardrobe|robe|closet|cabinet|cupboard|storage|bookcase|bookshelf|sideboard|dresser|tv.?unit|media.?unit|console|bed|headboard|sofa|couch|desk|vanity|kitchen.?unit|counter|shelf|shelving/.test(source);
}

export function getWallAlignmentLabel(furnitureItem = {}, model = {}) {
  const source = [furnitureItem?.name, furnitureItem?.assetName, furnitureItem?.assetCategory, model?.name].filter(Boolean).join(' ').toLowerCase();
  if (/wardrobe|robe|closet/.test(source)) return 'Align wardrobe to wall';
  if (/cabinet|cupboard|storage|sideboard|dresser|tv.?unit|media.?unit/.test(source)) return 'Align cabinet to wall';
  if (/bed|headboard/.test(source)) return 'Align bed to wall';
  if (/sofa|couch/.test(source)) return 'Align sofa to wall';
  return 'Align to wall';
}
