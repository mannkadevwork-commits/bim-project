const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;

const normalizeId = (value) => (value == null ? '' : String(value).trim());

const pointInRing = (point, ring) => {
  if (!point || !Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    const ax = finite(a?.x), az = finite(a?.z);
    const bx = finite(b?.x), bz = finite(b?.z);
    if ([ax, az, bx, bz].some((value) => value == null)) continue;

    const cross = (point.x - ax) * (bz - az) - (point.z - az) * (bx - ax);
    const dot = (point.x - ax) * (bx - ax) + (point.z - az) * (bz - az);
    const lengthSquared = (bx - ax) ** 2 + (bz - az) ** 2;
    if (Math.abs(cross) <= 1e-7 && dot >= -1e-7 && dot <= lengthSquared + 1e-7) return true;

    const intersects = ((az > point.z) !== (bz > point.z))
      && point.x < ((bx - ax) * (point.z - az)) / ((bz - az) || Number.EPSILON) + ax;
    if (intersects) inside = !inside;
  }
  return inside;
};

export const isPointInRoomFootprint = (point, room) => {
  const x = finite(point?.x);
  const z = finite(point?.z);
  const outer = room?.boundary?.outer;
  if (x == null || z == null || !Array.isArray(outer) || outer.length < 3) return false;
  if (!pointInRing({ x, z }, outer)) return false;
  return !(Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .some((hole) => pointInRing({ x, z }, hole));
};

export const getAABBCenter = (aabb) => {
  if (!aabb || aabb.length < 6) return null;
  const values = Array.from(aabb).slice(0, 6).map(Number);
  if (!values.every(Number.isFinite)) return null;
  return {
    x: (values[0] + values[3]) / 2,
    y: (values[1] + values[4]) / 2,
    z: (values[2] + values[5]) / 2,
  };
};

const getMetaGlobalId = (metaObject) => {
  if (!metaObject) return '';
  const direct = metaObject.globalId || metaObject.GlobalId || metaObject.externalId || metaObject.attributes?.GlobalId;
  if (direct) return normalizeId(direct);

  const properties = metaObject.properties;
  if (properties && !Array.isArray(properties)) {
    const value = properties.GlobalId || properties.globalId || properties.GLOBALID;
    if (value) return normalizeId(value?.value ?? value);
  }
  const propertySets = metaObject.propertySets || metaObject.propertySetIds || [];
  if (Array.isArray(propertySets)) {
    for (const set of propertySets) {
      const entries = Array.isArray(set?.properties) ? set.properties : Object.values(set?.properties || {});
      const found = entries.find((property) => /^(globalid|global_id)$/i.test(String(property?.name || property?.key || '')));
      if (found?.value) return normalizeId(found.value?.value ?? found.value);
    }
  }
  return '';
};

const entityIdentity = (entity, metaObject) => new Set([
  normalizeId(entity?.id),
  normalizeId(metaObject?.id),
  normalizeId(metaObject?.globalId),
  normalizeId(metaObject?.GlobalId),
  normalizeId(entity?._hciParametricWall?.wallId),
  normalizeId(entity?._hciSketchGeometry?.roomId),
  normalizeId(entity?._hciSketchGeometry?.wallId),
  getMetaGlobalId(metaObject),
].filter(Boolean));

const getEntityType = (entity, metaObject) => [
  metaObject?.type,
  metaObject?.ifcType,
  metaObject?.objectType,
  entity?.type,
].map((value) => String(value || '').toLowerCase()).join(' ');

const isWallEntity = (entity, metaObject) => {
  const type = getEntityType(entity, metaObject);
  if (entity?._hciParametricWall || /ifcwall|ifccurtainwall|ifc(?:standard)?casewall/.test(type)) return true;
  const category = String(metaObject?.category || metaObject?.classification || '').toLowerCase();
  return category === 'wall' || category === 'walls';
};

const expandHorizontalAABB = (aabb, padding = 0) => {
  if (!aabb || aabb.length < 6) return aabb;
  const values = Array.from(aabb).slice(0, 6).map(Number);
  if (!values.every(Number.isFinite)) return aabb;
  const amount = Math.max(0, Number(padding) || 0);
  return [values[0] - amount, values[1], values[2] - amount, values[3] + amount, values[4], values[5] + amount];
};

/**
 * Tests a product's horizontal AABB against the room polygon. A small horizontal
 * tolerance is important for perimeter walls: IFC wall solids commonly sit just
 * outside the clear room footprint, so their centre is not inside the room.
 */
const aabbTouchesRoom = (aabb, room, horizontalPadding = 0) => {
  if (!aabb || aabb.length < 6) return false;
  const bounds = expandHorizontalAABB(aabb, horizontalPadding);
  const values = Array.from(bounds).slice(0, 6).map(Number);
  if (!values.every(Number.isFinite)) return false;
  const [minX, minY, minZ, maxX, maxY, maxZ] = values;
  const floorY = finite(room?.floorY) ?? minY;
  const ceilingY = finite(room?.recommendedCeilingY) ?? maxY;
  if (maxY < floorY - 0.6 || minY > ceilingY + 0.6) return false;

  const candidates = [
    { x: minX, z: minZ }, { x: minX, z: maxZ },
    { x: maxX, z: minZ }, { x: maxX, z: maxZ },
    { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 },
  ];
  if (candidates.some((point) => isPointInRoomFootprint(point, room))) return true;

  const outer = room?.boundary?.outer || [];
  return outer.some((point) => {
    const x = finite(point?.x), z = finite(point?.z);
    return x != null && z != null && x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  });
};

const helperPattern = /(?:invisible\s+)?room[-_\s]*boundary\s*guide|room[-_\s]*analysis[-_\s]*(?:guide|marker)|hci[-_\s]*room[-_\s]*(?:guide|diagnostic)/i;

export const isRoomDiagnosticHelper = (entity, metaObject = null) => {
  if (entity?._hciNonInteractiveRoomHelper === true) return true;
  const values = [
    entity?.name,
    entity?.id,
    metaObject?.name,
    metaObject?.type,
    metaObject?.description,
    metaObject?.objectType,
  ];
  return values.some((value) => helperPattern.test(String(value || '')));
};

const snapshotTarget = (target) => ({
  visible: target?.visible !== false,
  opacity: Number.isFinite(Number(target?.opacity)) ? Number(target.opacity) : null,
  pickable: target?.pickable !== false,
  collidable: target?.collidable !== false,
});

const writeIfSupported = (target, key, value) => {
  if (!target) return;
  try { target[key] = value; } catch (_) { /* SDK target may not expose this setter. */ }
};

/**
 * Reversible, presentation-only room visibility. Room-only mode deliberately
 * keeps the room envelope (perimeter/shared walls, floor, doors and windows),
 * rather than reducing the workspace to a floor plane and furniture props.
 */
export class RoomVisibilityController {
  constructor(viewer, { getMainModelId = () => 'main_structure', isStructurallyHidden = () => false } = {}) {
    this.viewer = viewer;
    this.getMainModelId = getMainModelId;
    this.isStructurallyHidden = isStructurallyHidden;
    this.snapshots = new Map();
    this.room = null;
    this.mode = 'full-building';
    this.assetIds = new Set();
    this.nativeIds = new Set();
  }

  _meta(entity) {
    return this.viewer?.metaScene?.metaObjects?.[entity?.id] || null;
  }

  _capture(target) {
    if (!target || this.snapshots.has(target)) return;
    this.snapshots.set(target, snapshotTarget(target));
  }

  _captureScene() {
    const scene = this.viewer?.scene;
    if (!scene) return;
    Object.values(scene.objects || {}).forEach((entity) => this._capture(entity));
    const mainModelId = normalizeId(this.getMainModelId());
    Object.values(scene.models || {}).forEach((model) => {
      if (normalizeId(model?.id) !== mainModelId) this._capture(model);
    });
  }

  markDiagnosticHelpersNonInteractive() {
    const scene = this.viewer?.scene;
    if (!scene) return 0;
    let count = 0;
    Object.values(scene.objects || {}).forEach((entity) => {
      const meta = this._meta(entity);
      if (isRoomDiagnosticHelper(entity, meta)) {
        this._capture(entity);
        entity._hciNonInteractiveRoomHelper = true;
        writeIfSupported(entity, 'visible', false);
        writeIfSupported(entity, 'pickable', false);
        writeIfSupported(entity, 'collidable', false);
        count += 1;
      } else if (entity?._hciRoomSelection?.componentKind === 'room-selection-surface') {
        entity._hciRoomSelectionSurface = true;
      }
    });
    return count;
  }

  _isEntityInRoom(entity, room, identitySet) {
    const meta = this._meta(entity);
    const ids = entityIdentity(entity, meta);
    if ([...ids].some((id) => identitySet.has(id))) return true;

    const center = getAABBCenter(entity?.aabb);
    const type = getEntityType(entity, meta);
    const floorY = finite(room?.floorY) ?? center?.y ?? 0;
    const ceilingY = finite(room?.recommendedCeilingY) ?? (floorY + 2.8);
    if (center && (center.y < floorY - 0.8 || center.y > ceilingY + 0.8)) return false;

    // Perimeter walls often have their centre outside the clear room polygon.
    // Resolve them by wall AABB / room-boundary intersection with a small
    // tolerance for wall thickness and IFC tessellation offsets.
    if (isWallEntity(entity, meta)) {
      return aabbTouchesRoom(entity?.aabb, room, 0.28)
        || Boolean(center && isPointInRoomFootprint(center, room));
    }

    if (/ifcslab|ifcfloor|ifccovering/.test(type)) {
      // Keep the room's floor slab/finish; omit ceiling and upper slabs by default.
      return Boolean(center && Math.abs(center.y - floorY) <= 0.55 && aabbTouchesRoom(entity?.aabb, room, 0.08));
    }

    if (/ifcdoor|ifcwindow|ifcopeningelement|ifccolumn|ifcbeam|ifcfurnishingelement|ifcbuildingelementproxy|ifcplate|ifcmember|ifcrailing/.test(type)) {
      return Boolean((center && isPointInRoomFootprint(center, room)) || aabbTouchesRoom(entity?.aabb, room, 0.12));
    }

    return Boolean(center && isPointInRoomFootprint(center, room));
  }

  _applyTarget(target, base, visible, ghost = false) {
    writeIfSupported(target, 'visible', visible && base.visible);
    if (ghost && base.visible) {
      if (base.opacity != null) writeIfSupported(target, 'opacity', Math.min(base.opacity, 0.18));
      writeIfSupported(target, 'pickable', false);
      writeIfSupported(target, 'collidable', false);
    } else {
      if (base.opacity != null) writeIfSupported(target, 'opacity', base.opacity);
      writeIfSupported(target, 'pickable', base.pickable);
      writeIfSupported(target, 'collidable', base.collidable);
    }
  }

  apply(room, mode = 'room-only', { assetIds = [], nativeIds = [] } = {}) {
    if (!room?.id || !['room-only', 'ghost-surroundings', 'full-building'].includes(mode)) return false;
    if (mode === 'full-building') {
      this.restore();
      this.room = room;
      this.mode = mode;
      this.assetIds = new Set();
      this.nativeIds = new Set();
      return true;
    }

    this.room = room;
    this.mode = mode;
    this.assetIds = new Set((Array.isArray(assetIds) ? assetIds : []).map(normalizeId).filter(Boolean));
    this.nativeIds = new Set((Array.isArray(nativeIds) ? nativeIds : []).map(normalizeId).filter(Boolean));
    this._captureScene();
    this.markDiagnosticHelpersNonInteractive();

    const identitySet = new Set([
      room.id,
      ...(Array.isArray(room.boundaryWallIds) ? room.boundaryWallIds : []),
      ...(Array.isArray(room.boundaryWallGlobalIds) ? room.boundaryWallGlobalIds : []),
      ...(Array.isArray(room.elements) ? room.elements.flatMap((element) => [element?.globalId, element?.id]) : []),
      ...(Array.isArray(room.semanticSpaces) ? room.semanticSpaces.map((space) => space?.globalId) : []),
    ].map(normalizeId).filter(Boolean));

    const ghost = mode === 'ghost-surroundings';
    const scene = this.viewer?.scene;
    const mainModelId = normalizeId(this.getMainModelId());

    Object.values(scene?.objects || {}).forEach((entity) => {
      const base = this.snapshots.get(entity) || snapshotTarget(entity);
      this._capture(entity);
      const meta = this._meta(entity);
      const helper = isRoomDiagnosticHelper(entity, meta);
      const isRoomOverlay = entity?._hciRoomSelectionSurface || entity?._hciRoomSelection?.componentKind === 'room-selection-surface';
      const inside = !helper && !isRoomOverlay && this._isEntityInRoom(entity, room, identitySet);
      // Room overlays are navigation affordances, not physical building
      // objects. Keep their almost-transparent footprint alive in room-only
      // mode so explicit 3D room-pick mode can still use it. Real floor/slab
      // geometry remains independently visible and pickable underneath.
      const targetVisible = isRoomOverlay
        ? base.visible
        : inside || (ghost && !helper && !isRoomOverlay);
      this._applyTarget(entity, base, targetVisible, ghost && !inside && !isRoomOverlay);
      if (helper) {
        writeIfSupported(entity, 'pickable', false);
        writeIfSupported(entity, 'collidable', false);
      } else if (isRoomOverlay) {
        // The room footprint is an optional pick target, not a replacement for
        // the actual floor/slab. Keep it non-pickable during normal modelling;
        // explicit Room Pick mode enables it without changing visibility rules.
        writeIfSupported(entity, 'pickable', entity?._hciRoomPickable === true);
        writeIfSupported(entity, 'collidable', false);
      }
    });

    Object.values(scene?.models || {}).forEach((model) => {
      if (!model || normalizeId(model.id) === mainModelId) return;
      const base = this.snapshots.get(model) || snapshotTarget(model);
      this._capture(model);
      const meta = model._assetMeta || {};
      const isCatalogueModel = Boolean(
        meta.instanceId || meta.assetFormat === 'glb' || meta.fileType === 'glb'
        || this.assetIds.has(normalizeId(model.id))
      );
      // Native isolated IFC previews are filtered by their products, never by
      // broad model AABBs. Catalogue instances are room-scoped at model level.
      if (!isCatalogueModel) return;
      const modelNativeId = normalizeId(meta.nativeSourceId || meta.nativeSourceGlobalId);
      const modelIsNativeInRoom = modelNativeId && (identitySet.has(modelNativeId) || this.nativeIds.has(modelNativeId));
      const modelIsRoomAsset = this.assetIds.has(normalizeId(model.id)) || this.assetIds.has(normalizeId(meta.instanceId));
      const boundsInRoom = aabbTouchesRoom(model.aabb, room, 0.08);
      const inside = Boolean(modelIsNativeInRoom || modelIsRoomAsset || boundsInRoom);
      this._applyTarget(model, base, inside, ghost && !inside);
    });

    return true;
  }

  refresh() {
    if (!this.room || this.mode === 'full-building') return false;
    return this.apply(this.room, this.mode, {
      assetIds: [...this.assetIds],
      nativeIds: [...this.nativeIds],
    });
  }

  restore() {
    const mainModelId = normalizeId(this.getMainModelId());
    let restored = 0;
    for (const [target, base] of this.snapshots.entries()) {
      if (!target || target.destroyed === true) continue;
      const id = normalizeId(target.id);
      const isMainEntity = normalizeId(target.model?.id) === mainModelId;
      const structurallyHidden = isMainEntity && id && this.isStructurallyHidden(id);
      const helper = isRoomDiagnosticHelper(target, this._meta(target));
      const roomOverlay = target?._hciRoomSelectionSurface === true
        || target?._hciRoomSelection?.componentKind === 'room-selection-surface';
      writeIfSupported(target, 'visible', helper ? false : base.visible && !structurallyHidden);
      if (base.opacity != null) writeIfSupported(target, 'opacity', base.opacity);
      // Snapshot state can predate an explicit room-pick toggle. Never restore
      // a room overlay as pickable from its captured default; its live marker
      // is the single source of truth for room picking across visibility modes.
      writeIfSupported(target, 'pickable', helper ? false : roomOverlay
        ? target?._hciRoomPickable === true
        : base.pickable);
      writeIfSupported(target, 'collidable', helper || roomOverlay ? false : base.collidable);
      restored += 1;
    }
    this.snapshots.clear();
    this.room = null;
    this.mode = 'full-building';
    this.assetIds.clear();
    this.nativeIds.clear();
    return restored;
  }

  destroy() {
    this.restore();
    this.viewer = null;
  }
}

export const ROOM_VISIBILITY_MODES = [
  { id: 'room-only', label: 'Room' },
  { id: 'ghost-surroundings', label: 'Ghost' },
  { id: 'full-building', label: 'Building' },
];
