import { RoomVisibilityController } from './RoomVisibilityController.js';
import { enrichRoomForVisibility } from './roomVisibilityModel.mjs';
import { isRoomFloorSurfaceInRoom } from './roomFloorVisibility.mjs';
import { getCameraFacingRoomEdges, selectCameraFacingRoomWalls } from './roomWallCutaway.mjs';
import { collectCameraFacingWallAttachments } from './roomWallAttachments.mjs';

let activeManager = null;
let activeController = null;
let activeRoom = null;
let activeMode = 'room-cutaway';

const applyActiveRoom = () => {
  const room = enrichRoomForVisibility(activeRoom);
  if (!activeController || !room) return false;
  return activeController.apply(room, activeMode);
};

const normalizeIds = (values) => new Set((Array.isArray(values) ? values : [])
  .map((value) => String(value ?? '').trim())
  .filter(Boolean));

const getEntityIds = (entity, meta) => [
  entity?.id,
  entity?.globalId,
  entity?.GlobalId,
  entity?._hciGlobalId,
  entity?._hciParametricWall?.wallId,
  meta?.id,
  meta?.globalId,
  meta?.GlobalId,
  meta?.externalId,
  meta?.attributes?.GlobalId,
].map((value) => String(value ?? '').trim()).filter(Boolean);

const configureController = (controller) => {
  const originalMeta = controller._meta.bind(controller);
  const originalIsEntityInRoom = controller._isEntityInRoom.bind(controller);
  const originalApply = controller.apply.bind(controller);

  controller._hciBoundaryWallIds = new Set();
  controller._hciCutawayEdgeIndices = [];
  controller._hciCutawayRoomId = null;
  controller._meta = (entity) => {
    const meta = originalMeta(entity) || {};
    const isBoundaryWall = getEntityIds(entity, meta).some((id) => controller._hciBoundaryWallIds.has(id));
    if (!isBoundaryWall) return meta;
    const type = String(meta.type || meta.ifcType || meta.objectType || '').toLowerCase();
    if (/ifcdoor|ifcwindow/.test(type)) return meta;
    return { ...meta, type: meta.type || meta.ifcType || 'IfcWall', category: meta.category || 'wall' };
  };
  controller._isEntityInRoom = (entity, room, identitySet) => {
    const meta = controller._meta(entity);
    if (isRoomFloorSurfaceInRoom(entity, room, meta, identitySet)) return true;
    return originalIsEntityInRoom(entity, room, identitySet);
  };
  controller.apply = (room, mode = 'room-only', options = {}) => {
    const enriched = enrichRoomForVisibility(room);
    const nextRoomId = String(enriched?.id || '');
    if (controller._hciCutawayRoomId !== nextRoomId || mode !== 'room-cutaway') controller._hciCutawayEdgeIndices = [];
    controller._hciCutawayRoomId = nextRoomId;
    controller._hciBoundaryWallIds = normalizeIds([
      ...(enriched?.boundaryWallIds || []),
      ...(enriched?.boundaryWallGlobalIds || []),
      ...(enriched?.physicalRoomContext?.boundaryWallIds || []),
      ...(enriched?.physicalRoomContext?.boundaryWallGlobalIds || []),
    ]);
    return originalApply(enriched, mode, options);
  };
  controller._getCameraFacingWallCandidates = function () {
    if (this.mode !== 'room-cutaway') return [];
    const cameraEye = this.viewer?.camera?.eye;
    const selectedEdges = getCameraFacingRoomEdges(this.cutawayRoom, cameraEye, {
      previousEdgeIndices: this._hciCutawayEdgeIndices,
      distanceHysteresis: 0.48,
      scoreHysteresis: 0.14,
    });
    this._hciCutawayEdgeIndices = selectedEdges.map((edge) => edge.index);
    const wallCandidates = selectCameraFacingRoomWalls(this.cutawayRoom, cameraEye, this.cutawayWallCandidates, selectedEdges);
    const attachments = collectCameraFacingWallAttachments({
      room: this.cutawayRoom,
      cameraEye,
      sceneObjects: Object.values(this.viewer?.scene?.objects || {}),
      getMeta: (entity) => this._meta(entity),
      snapshots: this.snapshots,
      wallCandidates,
      selectedEdges,
      metaObjects: this.viewer?.metaScene?.metaObjects || {},
    });
    return [...wallCandidates, ...attachments];
  };
};

export function syncRoomVisibilityContext(room, mode = null) {
  if (!room?.id) {
    if (mode === 'full-building') {
      activeMode = mode;
      return applyActiveRoom();
    }
    return false;
  }
  const sameRoom = String(activeRoom?.id || '') === String(room.id);
  const nextMode = ['room-only', 'room-cutaway', 'ghost-surroundings', 'full-building'].includes(mode)
    ? mode
    : sameRoom ? activeMode : 'room-cutaway';
  const changed = !sameRoom || activeMode !== nextMode;
  activeRoom = room;
  activeMode = nextMode;
  return changed ? applyActiveRoom() : true;
}

export function setRoomVisibilityMode(mode) {
  if (!['room-only', 'room-cutaway', 'ghost-surroundings', 'full-building'].includes(mode)) return false;
  activeMode = mode;
  return applyActiveRoom();
}

export function getRoomVisibilityRuntimeSnapshot() {
  return Object.freeze({
    attached: Boolean(activeController),
    roomId: activeRoom?.id == null ? null : String(activeRoom.id),
    mode: activeMode,
  });
}

export function registerRoomVisibilityManager(manager) {
  if (!manager?.viewer) return () => {};
  if (activeController) activeController.destroy();
  activeManager = manager;
  activeController = new RoomVisibilityController(manager.viewer, { getMainModelId: () => 'main_structure' });
  configureController(activeController);
  activeRoom = null;
  activeMode = 'room-cutaway';

  const originalFocusRoomForEditing = manager.focusRoomForEditing?.bind(manager);
  if (originalFocusRoomForEditing) {
    manager.focusRoomForEditing = (room, options = {}) => {
      const sameRoom = String(activeRoom?.id || '') === String(room?.id || '');
      const result = originalFocusRoomForEditing(room, options);
      if (result && room?.id) syncRoomVisibilityContext(room, sameRoom ? activeMode : 'room-cutaway');
      return result;
    };
  }

  const originalFocusRoom = manager.focusRoom?.bind(manager);
  if (originalFocusRoom) {
    manager.focusRoom = (room, mode = 'perspective', duration = 0.72) => {
      const result = originalFocusRoom(room, mode, duration);
      if (result && room?.id && mode !== 'plan' && mode !== 'ceiling-plan') {
        const sameRoom = String(activeRoom?.id || '') === String(room.id);
        syncRoomVisibilityContext(room, sameRoom ? activeMode : 'room-cutaway');
      }
      return result;
    };
  }

  const originalEnterRoom = manager.enterRoom?.bind(manager);
  if (originalEnterRoom) {
    manager.enterRoom = (room, options = {}) => {
      const result = originalEnterRoom(room, options);
      if (result && room?.id) syncRoomVisibilityContext(room, 'room-only');
      return result;
    };
  }

  const originalExitRoom = manager.exitRoom?.bind(manager);
  if (originalExitRoom) {
    manager.exitRoom = (...args) => {
      setRoomVisibilityMode('full-building');
      const result = originalExitRoom(...args);
      activeRoom = null;
      activeMode = 'room-cutaway';
      return result;
    };
  }

  return () => {
    if (activeManager !== manager) return;
    activeController?.destroy();
    activeController = null;
    activeManager = null;
    activeRoom = null;
    activeMode = 'room-cutaway';
  };
}

export function resetRoomVisibilityRuntimeForTests() {
  activeController?.destroy();
  activeController = null;
  activeManager = null;
  activeRoom = null;
  activeMode = 'room-cutaway';
}
