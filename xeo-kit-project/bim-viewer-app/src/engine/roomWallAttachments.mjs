import { getCameraFacingRoomEdges, selectCameraFacingRoomWalls } from './roomWallCutaway.mjs';

const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;
const normalizeId = (value) => String(value ?? '').trim();
const OPENING_TYPE = /ifc(?:window|door|openingelement|curtainwall)/i;
const OPENING_NAME = /window|door|opening|glazing|glazed|frame|mullion|transom|jamb|sill|lintel/i;
const OPENING_CHILD_NAME = /glass|panel|glazing|glazed|frame|mullion|transom|jamb|sill|lintel/i;
const RELATED_KEYS = /^(?:host|hostwall|hostwallid|hostwallglobalid|hostid|hostglobalid|hostelement|hostelementid|hostelementglobalid|wallhost|wallid|wallglobalid|relatingbuildingelement|relatingelement|voidselement|fillselement|relatedbuildingelement|parentwall|parentwallid|openinghost)$/i;
const ID_KEYS = /^(?:id|globalid|expressid|entityid|wallid|wallglobalid|hostid|hostglobalid|hostwallid|hostwallglobalid|hostelementid|hostelementglobalid)$/i;
const OPENING_CHILD_TYPE = /ifc(?:plate|member|buildingelementproxy|covering|fastener|mechanicalfastener)/i;

const getAABB = (target) => {
  const values = Array.from(target?.aabb || []).slice(0, 6).map(finite);
  return values.length === 6 && values.every((value) => value != null) ? values : null;
};

const getCenter = (aabb) => {
  const values = getAABB({ aabb });
  if (!values) return null;
  return {
    x: (values[0] + values[3]) / 2,
    y: (values[1] + values[4]) / 2,
    z: (values[2] + values[5]) / 2,
  };
};

const distanceToSegment = (point, a, b) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-8) return Math.hypot(point.x - a.x, point.z - a.z);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared));
  return Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t));
};

const getTargetIds = (target, meta) => new Set([
  target?.id,
  target?.globalId,
  target?.GlobalId,
  target?._hciGlobalId,
  meta?.id,
  meta?.globalId,
  meta?.GlobalId,
  meta?.externalId,
  meta?.attributes?.GlobalId,
].map(normalizeId).filter(Boolean));

const toText = (value) => {
  if (value == null) return '';
  if (typeof value === 'object') return String(value.value ?? value.nominalValue ?? value.name ?? '');
  return String(value);
};

const getTypeAndName = (target, meta) => ({
  type: [meta?.type, meta?.ifcType, meta?.objectType, target?.type, meta?.category, meta?.classification]
    .map(toText).join(' ').toLowerCase(),
  name: [target?.name, meta?.name, meta?.description, meta?.objectType, meta?.attributes?.Name, meta?.properties?.Name]
    .map(toText).join(' ').toLowerCase(),
});

const isOpeningComponent = (target, meta) => {
  const { type, name } = getTypeAndName(target, meta);
  if (OPENING_TYPE.test(type) || /\b(window|door|opening|glazing)\b/i.test(type)) return true;
  if (OPENING_NAME.test(name)) return true;
  return OPENING_CHILD_TYPE.test(type) && OPENING_CHILD_NAME.test(`${name} ${meta?.predefinedType || ''}`);
};

const extractIds = (value, output, depth = 0, visited = new Set()) => {
  if (depth > 4 || value == null) return;
  if (typeof value === 'string' || typeof value === 'number') {
    const id = normalizeId(value);
    if (id) output.add(id);
    return;
  }
  if (typeof value !== 'object' || visited.has(value)) return;
  visited.add(value);
  if (Array.isArray(value)) {
    value.forEach((entry) => extractIds(entry, output, depth + 1, visited));
    return;
  }
  Object.entries(value).forEach(([key, entry]) => {
    if (ID_KEYS.test(key)) extractIds(entry, output, depth + 1, visited);
    else if (RELATED_KEYS.test(key) || /^(?:attributes|properties|propertysets|wallhost|hostwall|hostelement|openinghost|_hciwallhost|value|_value)$/i.test(key)) {
      extractIds(entry, output, depth + 1, visited);
    }
  });
};

const getHostIds = (target, meta) => {
  const output = new Set();
  for (const source of [
    target,
    target?._assetMeta,
    target?._hciWallHost,
    target?._hciMountingSurface,
    meta,
    meta?.attributes,
    meta?.properties,
  ]) extractIds(source, output);
  return output;
};

const getParentId = (meta) => {
  const parent = meta?.parent;
  if (parent == null) return '';
  if (typeof parent === 'string' || typeof parent === 'number') return normalizeId(parent);
  const ids = new Set();
  extractIds(parent, ids);
  return [...ids][0] || '';
};

const getWallIdentitySet = (selectedWalls, getMeta) => {
  const ids = new Set();
  selectedWalls.forEach(({ target }) => {
    getTargetIds(target, getMeta?.(target)).forEach((id) => ids.add(id));
  });
  return ids;
};

const isInsideRoomVerticalRange = (target, room) => {
  const aabb = getAABB(target);
  if (!aabb) return false;
  const floorY = finite(room?.floorY) ?? aabb[1];
  const ceilingY = finite(room?.recommendedCeilingY) ?? floorY + 2.8;
  return aabb[4] >= floorY - 0.45 && aabb[1] <= ceilingY + 0.45;
};

const getEdgeTolerance = (room) => {
  const points = Array.isArray(room?.boundary?.outer) ? room.boundary.outer : [];
  const xs = points.map((point) => finite(point?.x)).filter((value) => value != null);
  const zs = points.map((point) => finite(point?.z)).filter((value) => value != null);
  if (!xs.length || !zs.length) return 0.42;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  return Math.max(0.32, Math.min(0.68, span * 0.085));
};

const hasSelectedWallParent = (meta, selectedWallIds, metaObjects) => {
  const parentId = getParentId(meta);
  if (!parentId) return false;
  if (selectedWallIds.has(parentId)) return true;
  const parentMeta = metaObjects?.[parentId];
  if (!parentMeta) return false;
  return [...getTargetIds({ id: parentId }, parentMeta)].some((id) => selectedWallIds.has(id));
};

export const collectCameraFacingWallAttachments = ({
  room,
  cameraEye,
  sceneObjects = [],
  getMeta = () => null,
  snapshots = new Map(),
  wallCandidates = [],
  selectedEdges = null,
  metaObjects = {},
} = {}) => {
  if (!room?.id || !Array.isArray(sceneObjects) || !wallCandidates.length) return [];
  const roomEdges = Array.isArray(selectedEdges) ? selectedEdges : getCameraFacingRoomEdges(room, cameraEye);
  const selectedWalls = selectCameraFacingRoomWalls(room, cameraEye, wallCandidates, roomEdges);
  if (!selectedWalls.length || !roomEdges.length) return [];

  const selectedWallIds = getWallIdentitySet(selectedWalls, getMeta);
  const selectedWallTargets = new Set(selectedWalls.map((entry) => entry.target));
  const edgeTolerance = getEdgeTolerance(room);
  const openingRoots = [];
  const attachments = [];
  const attachedIds = new Set();

  sceneObjects.forEach((target) => {
    if (!target || target.destroyed === true || selectedWallTargets.has(target)) return;
    const meta = getMeta(target);
    const ids = getTargetIds(target, meta);
    if ([...ids].some((id) => attachedIds.has(id))) return;

    const hostIds = getHostIds(target, meta);
    const hasHostLink = [...hostIds].some((id) => selectedWallIds.has(id));
    const hasWallParent = hasSelectedWallParent(meta, selectedWallIds, metaObjects);
    const openingComponent = isOpeningComponent(target, meta);
    if (!hasHostLink && !hasWallParent && !openingComponent) return;
    if (!isInsideRoomVerticalRange(target, room)) return;

    let nearSelectedEdge = false;
    if (openingComponent) {
      const center = getCenter(target.aabb);
      if (center) {
        nearSelectedEdge = roomEdges.some((edge) => distanceToSegment(center, edge.a, edge.b) <= edgeTolerance);
      }
    }

    if (!hasHostLink && !hasWallParent && !nearSelectedEdge) return;

    const base = snapshots.get(target) || {
      visible: true,
      opacity: Number.isFinite(Number(target.opacity)) ? Number(target.opacity) : null,
      pickable: target.pickable !== false,
      collidable: target.collidable !== false,
    };
    if (base.visible === false) return;

    const entry = { target, base };
    attachments.push(entry);
    openingRoots.push(entry);
    ids.forEach((id) => attachedIds.add(id));
  });

  if (!openingRoots.length) return attachments;

  let frontierIds = new Set(attachedIds);
  for (let depth = 0; depth < 3; depth += 1) {
    let added = false;
    sceneObjects.forEach((target) => {
      if (!target || target.destroyed === true || selectedWallTargets.has(target)) return;
      const meta = getMeta(target);
      const ids = getTargetIds(target, meta);
      if ([...ids].some((id) => attachedIds.has(id))) return;
      const parentId = getParentId(meta);
      const relatedIds = getHostIds(target, meta);
      const linked = (parentId && frontierIds.has(parentId)) || [...relatedIds].some((id) => frontierIds.has(id));
      if (!linked || !isInsideRoomVerticalRange(target, room)) return;
      const base = snapshots.get(target) || {
        visible: true,
        opacity: Number.isFinite(Number(target.opacity)) ? Number(target.opacity) : null,
        pickable: target.pickable !== false,
        collidable: target.collidable !== false,
      };
      if (base.visible === false) return;
      attachments.push({ target, base });
      ids.forEach((id) => attachedIds.add(id));
      added = true;
    });
    if (!added) break;
    frontierIds = new Set(attachedIds);
  }

  return attachments;
};
