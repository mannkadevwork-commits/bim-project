import { resolveRoomCameraMovement } from './roomCameraGeometry.js';
import { getRoomWalkCameraPose, normalizeRoomWalkCameraSettings } from './roomWalkCamera.mjs';
import { registerRoomVisibilityManager } from './roomVisibilityRuntime.mjs';

let activeManager = null;
let unregisterRoomVisibilityRuntime = null;
let snapshot = Object.freeze({ roomEditActive: false, insideRoom: false, roomId: null, activePreset: 'iso' });
const listeners = new Set();

const emit = () => {
  const next = Object.freeze({ ...snapshot });
  snapshot = next;
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (_) {}
  });
};

const normalizeAABB = (value) => {
  if (!value || value.length < 6) return null;
  const bounds = Array.from(value).slice(0, 6).map(Number);
  if (!bounds.every(Number.isFinite)) return null;
  if (bounds[0] > bounds[3] || bounds[1] > bounds[4] || bounds[2] > bounds[5]) return null;
  if (Math.max(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]) < 0.00001) return null;
  return bounds;
};

const attachFocusAction = (manager) => {
  if (!manager) return;
  if (typeof manager.focus !== 'function') manager.focus = (targetId, isAsset = false, duration = 0.58) => {
    const scene = manager.viewer?.scene;
    const id = String(targetId ?? '').trim();
    if (!scene || !id || !manager.flight || !manager.camera) return false;
    if (manager.isRoomInteriorNavigating?.() || (manager.roomFocusEditing && manager.roomCameraLocked)) return false;

    const target = (isAsset ? scene.models?.[id] : scene.objects?.[id])
      || scene.objects?.[id]
      || scene.models?.[id];
    if (!target) return false;

    let aabb = normalizeAABB(target.aabb);
    if (!aabb) {
      try {
        aabb = normalizeAABB(scene.getAABB?.(id));
      } catch (_) {
        aabb = null;
      }
    }
    if (!aabb) return false;

    try {
      manager.flight.flyTo({
        aabb,
        projection: manager.camera.projection || 'perspective',
        duration: Number.isFinite(Number(duration)) ? Math.max(0, Number(duration)) : 0.58,
        fit: true,
        fitFOV: 45,
      });
      return true;
    } catch (_) {
      return false;
    }
  };
  if (typeof manager.focusRoom !== 'function') manager.focusRoom = (room, mode = 'perspective', duration = 0.72) => {
    if (!room?.id || !manager.flight || !manager.camera || manager.isRoomInteriorNavigating?.()) return false;
    if (manager.roomFocusEditing && manager.roomCameraLocked) return false;
    const aabb = normalizeAABB(manager.getRoomRenderBounds?.(room));
    if (!aabb) return false;
    try {
      manager.flight.flyTo({
        aabb,
        projection: mode === 'plan' || mode === 'ceiling-plan' ? 'ortho' : (manager.camera.projection || 'perspective'),
        duration: Number.isFinite(Number(duration)) ? Math.max(0, Number(duration)) : 0.72,
        fit: true,
        fitFOV: 45,
      });
      return true;
    } catch (_) {
      return false;
    }
  };
};

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

const attachWalkCameraActions = (manager) => {
  if (!manager) return;

  if (typeof manager.orbitWalkCameraFromNavigator !== 'function') {
    manager.orbitWalkCameraFromNavigator = ({ deltaX = 0, deltaY = 0 } = {}) => {
      const eye = Array.from(manager.camera?.eye || []).slice(0, 3).map(Number);
      const look = Array.from(manager.camera?.look || []).slice(0, 3).map(Number);
      if (!manager.isRoomInteriorNavigating?.() || !eye.every(Number.isFinite) || !look.every(Number.isFinite)) return false;
      const dx = look[0] - eye[0];
      const dy = look[1] - eye[1];
      const dz = look[2] - eye[2];
      const distance = Math.max(Math.hypot(dx, dy, dz), 1.2);
      let heading = Math.atan2(dz, dx) + Number(deltaX || 0) * 0.008;
      let pitch = Math.atan2(-dy, Math.max(Math.hypot(dx, dz), 0.001)) + Number(deltaY || 0) * 0.006;
      pitch = clamp(pitch, -0.42, 0.62);
      const horizontal = distance * Math.cos(pitch);
      const nextLook = [
        eye[0] + Math.cos(heading) * horizontal,
        eye[1] - Math.sin(pitch) * distance,
        eye[2] + Math.sin(heading) * horizontal,
      ];
      manager.camera.look = nextLook;
      return manager.snapshot?.() || true;
    };
  }

  if (typeof manager.moveWalkCameraFromNavigator !== 'function') {
    manager.moveWalkCameraFromNavigator = (position = {}) => {
      const room = manager.activeRoom;
      const eye = Array.from(manager.camera?.eye || []).slice(0, 3).map(Number);
      const look = Array.from(manager.camera?.look || []).slice(0, 3).map(Number);
      const x = Number(position?.x);
      const z = Number(position?.z);
      if (!manager.isRoomInteriorNavigating?.() || !room?.id || ![...eye, ...look, x, z].every(Number.isFinite)) return false;
      const desired = [x, eye[1], z];
      const resolved = resolveRoomCameraMovement(room, eye, desired, { margin: 0.12, samples: 48 });
      if (!resolved || !resolved.every(Number.isFinite)) return false;
      const offset = resolved.map((value, index) => value - eye[index]);
      manager.camera.eye = resolved;
      manager.camera.look = look.map((value, index) => value + offset[index]);
      manager.setRoomBoundaryLock?.(true, room);
      return manager.snapshot?.() || true;
    };
  }

  if (typeof manager.setRoomCameraRotationLocked !== 'function') {
    manager.setRoomCameraRotationLocked = (enabled) => {
      const control = manager.control;
      if (!control || (!manager.roomFocusEditing && !manager.isRoomInteriorNavigating?.())) return false;
      const keys = ['dragRotationRate', 'keyboardRotationRate', 'rotationInertia', 'touchRotationRate'];
      if (enabled) {
        if (!manager.savedRoomRotationSettings) manager.savedRoomRotationSettings = Object.fromEntries(keys.map((key) => [key, control[key]]));
        keys.forEach((key) => { if (key in control) control[key] = 0; });
        manager.roomCameraRotationLocked = true;
        return true;
      }
      if (manager.savedRoomRotationSettings) {
        for (const [key, value] of Object.entries(manager.savedRoomRotationSettings)) {
          if (value !== undefined && key in control) control[key] = value;
        }
      }
      manager.savedRoomRotationSettings = null;
      manager.roomCameraRotationLocked = false;
      return true;
    };
  }

  if (typeof manager.setRoomCameraMovementLocked !== 'function') {
    manager.setRoomCameraMovementLocked = (enabled) => {
      const control = manager.control;
      if (!control || (!manager.roomFocusEditing && !manager.isRoomInteriorNavigating?.())) return false;
      const keys = ['keyboardPanRate', 'keyboardDollyRate', 'mouseWheelDollyRate', 'touchPanRate', 'touchDollyRate', 'panInertia', 'dollyInertia'];
      if (enabled) {
        if (!manager.savedRoomMovementSettings) manager.savedRoomMovementSettings = Object.fromEntries(keys.map((key) => [key, control[key]]));
        keys.forEach((key) => { if (key in control) control[key] = 0; });
        manager.roomCameraMovementLocked = true;
        return true;
      }
      if (manager.savedRoomMovementSettings) {
        for (const [key, value] of Object.entries(manager.savedRoomMovementSettings)) {
          if (value !== undefined && key in control) control[key] = value;
        }
      }
      manager.savedRoomMovementSettings = null;
      manager.roomCameraMovementLocked = false;
      return true;
    };
  }

  if (typeof manager.setRoomCameraControlPreferences !== 'function') {
    manager.setRoomCameraControlPreferences = (settings = {}) => {
      const control = manager.control;
      if (!control || (!manager.roomFocusEditing && !manager.isRoomInteriorNavigating?.())) return false;
      const zoomCenter = settings.zoomCenter === 'pointer' ? 'pointer' : 'canvas';
      const rotationCenter = settings.rotationCenter === 'pointer' ? 'pointer' : 'canvas';
      const movementSpeed = clamp(Number(settings.movementSpeed) || 100, 50, 150);
      const speed = movementSpeed / 100;
      const walking = manager.isRoomInteriorNavigating?.() === true;
      const rates = walking
        ? { keyboardPanRate: 1.15, keyboardDollyRate: 1.4, keyboardRotationRate: 58, dragRotationRate: 210, mouseWheelDollyRate: 7.5, touchPanRate: 1, touchDollyRate: 0.2, panInertia: 0, dollyInertia: 0 }
        : { keyboardPanRate: 1.6, keyboardDollyRate: 3.2, keyboardRotationRate: 58, dragRotationRate: 210, mouseWheelDollyRate: Number(control.mouseWheelDollyRate) || 0, touchPanRate: 1, touchDollyRate: 0.2, panInertia: 0.08, dollyInertia: 0 };
      control.followPointer = zoomCenter === 'pointer';
      control.smartPivot = rotationCenter === 'pointer';
      for (const [key, value] of Object.entries(rates)) {
        const nextValue = value * speed;
        if (manager.roomCameraMovementLocked && manager.savedRoomMovementSettings && key in manager.savedRoomMovementSettings) {
          manager.savedRoomMovementSettings[key] = nextValue;
          control[key] = 0;
        } else if (manager.roomCameraRotationLocked && manager.savedRoomRotationSettings && ['keyboardRotationRate', 'dragRotationRate'].includes(key)) {
          manager.savedRoomRotationSettings[key] = nextValue;
          control[key] = 0;
        } else if (key in control) {
          control[key] = manager.roomCameraMovementLocked || (manager.roomCameraRotationLocked && ['keyboardRotationRate', 'dragRotationRate'].includes(key)) ? 0 : nextValue;
        }
      }
      manager.roomCameraControlPreferences = { zoomCenter, rotationCenter, movementSpeed };
      return manager.roomCameraControlPreferences;
    };
  }

  if (!manager.roomCameraZoomHandlerInstalled && typeof manager.zoomToPointer === 'function') {
    const originalZoomToPointer = manager.zoomToPointer.bind(manager);
    manager.zoomToPointer = (wheelDelta, canvasPos) => {
      if (!manager.roomFocusEditing || !manager.roomCameraControlPreferences) return originalZoomToPointer(wheelDelta, canvasPos);
      if (manager.roomCameraMovementLocked || manager.roomCameraLocked || !manager.camera || !manager.viewer?.scene) return false;
      const preferences = manager.roomCameraControlPreferences;
      const pick = preferences.zoomCenter === 'pointer' ? manager.viewer.scene.pick({ canvasPos, pickSurface: true }) : null;
      const target = pick?.worldPos || manager.focusTarget?.center || [...manager.camera.look];
      const eye = manager.camera.eye;
      const dx = eye[0] - target[0];
      const dy = eye[1] - target[1];
      const dz = eye[2] - target[2];
      const distance = Math.hypot(dx, dy, dz) || 1;
      const wheelMagnitude = Math.min(Math.abs(Number(wheelDelta) || 0), 240) / 240;
      const speed = clamp(Number(preferences.movementSpeed) || 100, 50, 150) / 100;
      const zoomExponent = wheelMagnitude * 0.24 * speed;
      const factor = wheelDelta > 0 ? Math.exp(zoomExponent) : Math.exp(-zoomExponent);
      const limits = manager.getRoomFocusDistanceLimits?.() || { min: 0.05, max: Infinity };
      const nextDistance = Math.max(limits.min, Math.min(limits.max, distance * factor));
      const scale = nextDistance / distance;
      const desiredEye = [target[0] + dx * scale, target[1] + dy * scale, target[2] + dz * scale];
      manager.camera.eye = manager.clampRoomFocusEye?.(target, desiredEye) || desiredEye;
      if (manager.camera.projection === 'ortho' && manager.camera.ortho) manager.camera.ortho.scale = (manager.camera.ortho.scale || 1) * factor;
      return true;
    };
    manager.roomCameraZoomHandlerInstalled = true;
  }

  if (typeof manager.applyRoomInteriorCameraSettings !== 'function') {
    manager.applyRoomInteriorCameraSettings = (settings = {}) => {
      const room = manager.activeRoom;
      if (!manager.isRoomInteriorNavigating?.() || !room?.id || !manager.camera) return false;
      const normalized = normalizeRoomWalkCameraSettings({
        ...(manager.roomWalkCameraSettings || {}),
        ...settings,
      });
      const pose = getRoomWalkCameraPose(room, normalized);
      if (!pose) return false;
      manager.camera.eye = [...pose.eye];
      manager.camera.look = [...pose.look];
      manager.camera.projection = 'perspective';
      if (manager.camera.perspective) manager.camera.perspective.fov = normalized.fov;
      manager.roomWalkCameraSettings = normalized;
      const speed = normalized.movementSpeed / 100;
      if (manager.control) {
        manager.control.keyboardPanRate = manager.roomCameraMovementLocked ? 0 : 1.15 * speed;
        manager.control.keyboardDollyRate = manager.roomCameraMovementLocked ? 0 : 1.4 * speed;
        manager.control.mouseWheelDollyRate = manager.roomCameraMovementLocked ? 0 : 7.5 * speed;
      }
      manager.setRoomBoundaryLock?.(true, room);
      return manager.snapshot?.() || true;
    };
  }

};

const attachRoomNavigationActions = (manager) => {
  if (!manager) return;

  if (typeof manager.enterRoom !== 'function') manager.enterRoom = (room, options = {}) => {
    if (!room?.id || !manager.camera || !manager.flight || !manager.control) return false;
    const settings = normalizeRoomWalkCameraSettings({
      ...(manager.roomWalkCameraSettings || {}),
      ...(options.cameraSettings || {}),
      ...(options.heightCm != null ? { heightCm: options.heightCm } : {}),
      ...(options.pitchDegrees != null ? { pitchDegrees: options.pitchDegrees } : {}),
      ...(options.fov != null ? { fov: options.fov } : {}),
      ...(options.viewPreset ? { viewPreset: options.viewPreset } : {}),
    });
    const pose = getRoomWalkCameraPose(room, settings);
    if (!pose) return false;

    manager.setRoomBoundaryLock?.(false);
    manager.setRoomCameraLocked?.(false);
    manager.setRoomFocusEditing?.(false);
    manager.activeRoom = room;
    manager.roomWalkCameraSettings = settings;
    manager.configureRoomNavigation?.(true);
    manager.control.navMode = 'firstPerson';
    manager.camera.projection = 'perspective';
    if (manager.camera.perspective) manager.camera.perspective.fov = settings.fov;

    try {
      manager.flight.flyTo({
        eye: pose.eye,
        look: pose.look,
        up: pose.up || [0, 1, 0],
        projection: 'perspective',
        duration: Number.isFinite(Number(options.duration)) ? Math.max(0, Number(options.duration)) : 0.9,
        fit: false,
      }, () => {
        if (String(manager.activeRoom?.id || '') !== String(room.id) || manager.control?.navMode !== 'firstPerson') return;
        if (options.lockBoundary !== false) manager.setRoomBoundaryLock?.(true, room);
      });
      publishCameraWorkspaceState({ roomEditActive: false, insideRoom: true, roomId: String(room.id) });
      return true;
    } catch (_) {
      manager.setRoomBoundaryLock?.(false);
      manager.configureRoomNavigation?.(false);
      manager.activeRoom = null;
      publishCameraWorkspaceState({ roomEditActive: false, insideRoom: false, roomId: null });
      return false;
    }
  };

  if (typeof manager.exitRoom !== 'function') manager.exitRoom = (duration = 0.85) => {
    if (!manager.camera || !manager.flight) return false;
    manager.setRoomBoundaryLock?.(false);
    manager.setRoomCameraLocked?.(false);
    manager.configureRoomNavigation?.(false);
    manager.setRoomFocusEditing?.(false);
    manager.activeRoom = null;
    manager.setOrbit?.();
    publishCameraWorkspaceState({ roomEditActive: false, insideRoom: false, roomId: null });
    return manager.overview?.(duration) ?? false;
  };
};

export function getCameraWorkspaceSnapshot() {
  return snapshot;
}

export function subscribeCameraWorkspace(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publishCameraWorkspaceState(next = {}) {
  const roomEditActive = next.roomEditActive === true;
  const insideRoom = next.insideRoom === true || roomEditActive;
  const roomId = next.roomId == null ? null : String(next.roomId);
  const activePreset = next.activePreset || snapshot.activePreset || 'iso';
  if (snapshot.roomEditActive === roomEditActive
    && snapshot.insideRoom === insideRoom
    && snapshot.roomId === roomId
    && snapshot.activePreset === activePreset) return snapshot;
  snapshot = { roomEditActive, insideRoom, roomId, activePreset };
  emit();
  return snapshot;
}

export function registerCameraManager(manager) {
  activeManager = manager || null;
  attachFocusAction(activeManager);
  attachRoomNavigationActions(activeManager);
  attachWalkCameraActions(activeManager);
  unregisterRoomVisibilityRuntime?.();
  unregisterRoomVisibilityRuntime = activeManager ? registerRoomVisibilityManager(activeManager) : null;
  publishCameraWorkspaceState({
    roomEditActive: Boolean(manager?.roomFocusEditing),
    insideRoom: Boolean(manager?.roomFocusEditing || manager?.isRoomInteriorNavigating?.()),
    roomId: manager?.activeRoom?.id || null,
  });
  return () => {
    if (activeManager !== manager) return;
    activeManager = null;
    unregisterRoomVisibilityRuntime?.();
    unregisterRoomVisibilityRuntime = null;
    publishCameraWorkspaceState({ roomEditActive: false, insideRoom: false, roomId: null });
  };
}

export function dispatchCameraCommand(command = {}) {
  if (!activeManager) return false;
  try {
    if (command.type === 'room-camera-orbit') return activeManager.orbitRoomCameraFromNavigator?.(command) || false;
    if (command.type === 'room-camera-pan') return activeManager.panRoomCameraFromNavigator?.(command) || false;
    if (command.type === 'room-camera-zoom') return activeManager.zoomRoomCameraFromNavigator?.(command) || false;
    if (command.type === 'room-camera-move') return activeManager.moveRoomCameraFromNavigator?.(command.position || command) || false;
    if (command.type === 'room-camera-heading') return activeManager.setRoomCameraHeadingFromNavigator?.(command.heading) || false;
    if (command.type === 'room-orbit-lock') return activeManager.setRoomOrbitLock?.(command.enabled === true, activeManager.activeRoom) || false;
    if (command.type === 'room-camera-rotation-lock') return activeManager.setRoomCameraRotationLocked?.(command.enabled === true) || false;
    if (command.type === 'room-camera-movement-lock') return activeManager.setRoomCameraMovementLocked?.(command.enabled === true) || false;
    if (command.type === 'room-camera-control-preferences') return activeManager.setRoomCameraControlPreferences?.(command.settings || {}) || false;
    if (command.type === 'room-camera-projection') return activeManager.setProjection?.(command.projection, 0.28) || false;
    if (command.type === 'room-walk-orbit') return activeManager.orbitWalkCameraFromNavigator?.(command) || false;
    if (command.type === 'room-walk-move') return activeManager.moveWalkCameraFromNavigator?.(command.position || command) || false;
    if (command.type === 'room-interior-settings') return activeManager.applyRoomInteriorCameraSettings?.(command.settings || {}) || false;
    if (command.type === 'room-exit') return activeManager.exitRoom?.(command.duration) || false;
    if (typeof activeManager.handleCameraCommand !== 'function') return false;
    return activeManager.handleCameraCommand(command);
  } catch (error) {
    console.error('[HCI Camera] Camera command failed.', error);
    return false;
  }
}

export function resetCameraWorkspaceForTests() {
  activeManager = null;
  unregisterRoomVisibilityRuntime?.();
  unregisterRoomVisibilityRuntime = null;
  snapshot = Object.freeze({ roomEditActive: false, insideRoom: false, roomId: null, activePreset: 'iso' });
  emit();
}
