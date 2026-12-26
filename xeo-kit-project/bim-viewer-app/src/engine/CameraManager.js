import { findRoomInteriorPoint, getRoomInteriorCameraPose, getRoomOverviewCameraPose, getRoomTopCameraPose, resolveRoomCameraMovement } from './roomCameraGeometry.js';

const PRESETS = {
  top: { direction: [0, 1, 0], up: [0, 0, -1], projection: 'ortho' },
  front: { direction: [0, 0, 1], up: [0, 1, 0], projection: 'perspective' },
  back: { direction: [0, 0, -1], up: [0, 1, 0], projection: 'perspective' },
  right: { direction: [1, 0, 0], up: [0, 1, 0], projection: 'perspective' },
  left: { direction: [-1, 0, 0], up: [0, 1, 0], projection: 'perspective' },
  iso: { direction: [1, 0.85, 1], up: [0, 1, 0], projection: 'perspective' },
};

const normalize = ([x, y, z]) => {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
};

const getBoundsCenterAndRadius = (aabb) => {
  if (!aabb || aabb.length < 6) return null;
  const center = [
    (aabb[0] + aabb[3]) / 2,
    (aabb[1] + aabb[4]) / 2,
    (aabb[2] + aabb[5]) / 2,
  ];
  const radius = Math.max(
    Math.hypot(aabb[3] - aabb[0], aabb[4] - aabb[1], aabb[5] - aabb[2]) / 2,
    1,
  );
  return { center, radius };
};

const getTarget = (viewer, targetId, isAsset = false) => {
  if (!viewer || !targetId) return null;
  return isAsset ? viewer.scene.models?.[targetId] : viewer.scene.objects?.[targetId];
};

const normalizeId = (value) => (value == null ? '' : String(value).trim());

const getMetaGlobalId = (meta) => {
  if (!meta) return '';
  const direct = meta.globalId || meta.GlobalId || meta.externalId || meta.attributes?.GlobalId;
  if (direct) return normalizeId(direct?.value ?? direct);
  const properties = meta.properties;
  if (properties && !Array.isArray(properties)) {
    const value = properties.GlobalId || properties.globalId || properties.GLOBALID;
    if (value) return normalizeId(value?.value ?? value);
  }
  const propertySets = meta.propertySets || meta.propertySetIds || [];
  if (Array.isArray(propertySets)) {
    for (const set of propertySets) {
      const entries = Array.isArray(set?.properties) ? set.properties : Object.values(set?.properties || {});
      const found = entries.find((property) => /^(globalid|global_id)$/i.test(String(property?.name || property?.key || '')));
      if (found?.value) return normalizeId(found.value?.value ?? found.value);
    }
  }
  return '';
};

const getSceneAABB = (viewer) => {
  if (!viewer?.scene) return null;
  try {
    const current = viewer.scene.getAABB?.();
    if (current && current.length >= 6 && Array.from(current).slice(0, 6).every(Number.isFinite)) return current;
  } catch (error) {
    // Fall back to the cached scene bounds for SDK builds without getAABB().
  }
  const cached = viewer.scene.aabb;
  return cached && cached.length >= 6 ? cached : null;
};

export class CameraManager {
  constructor(viewer) {
    this.viewer = viewer;
    this.flight = viewer?.cameraFlight;
    this.camera = viewer?.camera;
    this.control = viewer?.cameraControl;
    this.defaultDuration = 0.45;
    this.roomFocusEditing = false;
    this.focusTarget = null;
    this.activeRoom = null;
    this.roomBoundaryLockRoom = null;
    this.roomBoundaryLockSubscription = null;
    this.applyingRoomBoundaryClamp = false;
    this.lastSafeRoomEye = null;
    this.savedRoomControlSettings = null;
    this.roomFocusBoundaryRoom = null;
    this.roomFocusBoundarySubscription = null;
    this.applyingRoomFocusClamp = false;
    this.lastSafeRoomFocusLook = null;
    this.roomFocusRadius = 0;
    this.savedRoomFocusControlSettings = null;
    this.viewportInsets = { left: 0, right: 0, top: 0, bottom: 0 };
    this.activeRoomPreset = 'corner-a';

    if (this.flight) {
      this.flight.duration = this.defaultDuration;
      this.flight.fit = true;
    }
  }

  setViewportInsets(insets = {}) {
    const keys = ['left', 'right', 'top', 'bottom'];
    for (const key of keys) {
      const value = Number(insets?.[key]);
      this.viewportInsets[key] = Number.isFinite(value) ? Math.max(0, Math.min(value, 1200)) : 0;
    }
    return { ...this.viewportInsets };
  }

  refitActiveRoom({ duration = 0.28, preset = this.activeRoomPreset } = {}) {
    if (!this.roomFocusEditing || !this.activeRoom?.id) return false;
    return this.focusRoomForEditing(this.activeRoom, { duration, preset });
  }

  getRoomRenderBounds(room) {
    const outer = room?.boundary?.outer;
    if (!Array.isArray(outer) || outer.length < 3) return null;
    const points = outer.map((point) => [Number(point?.x), Number(point?.z)])
      .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
    if (points.length < 3) return null;

    const minX = Math.min(...points.map(([x]) => x));
    const maxX = Math.max(...points.map(([x]) => x));
    const minZ = Math.min(...points.map(([, z]) => z));
    const maxZ = Math.max(...points.map(([, z]) => z));
    let minY = Number.isFinite(Number(room?.floorY)) ? Number(room.floorY) : 0;
    let maxY = Number.isFinite(Number(room?.recommendedCeilingY)) ? Number(room.recommendedCeilingY) : minY + 2.8;

    const identity = new Set([
      room?.id,
      room?.navigationRoomId,
      ...(Array.isArray(room?.boundaryWallIds) ? room.boundaryWallIds : []),
      ...(Array.isArray(room?.boundaryWallGlobalIds) ? room.boundaryWallGlobalIds : []),
      ...(Array.isArray(room?.elements) ? room.elements.flatMap((element) => [element?.id, element?.globalId, element?.expressID]) : []),
      ...(Array.isArray(room?.semanticSpaces) ? room.semanticSpaces.flatMap((space) => [space?.id, space?.globalId]) : []),
    ].map(normalizeId).filter(Boolean));

    // Prefer actual IFC product bounds when the room has stable element IDs.
    // The 2D footprint remains authoritative for X/Z; linked products refine
    // the floor and ceiling height without pulling in neighbouring storeys.
    const objects = Object.values(this.viewer?.scene?.objects || {});
    for (const entity of objects) {
      const meta = this.viewer?.metaScene?.metaObjects?.[entity?.id] || null;
      const entityIds = [
        entity?.id, entity?.globalId, entity?._hciParametricWall?.wallId,
        meta?.id, meta?.globalId, meta?.GlobalId, getMetaGlobalId(meta),
      ].map(normalizeId).filter(Boolean);
      if (!entityIds.some((id) => identity.has(id))) continue;
      const aabb = entity?.aabb;
      if (!aabb || aabb.length < 6) continue;
      const values = Array.from(aabb).slice(0, 6).map(Number);
      if (!values.every(Number.isFinite)) continue;
      const height = values[4] - values[1];
      if (height > 0.25 && height < 7.5) {
        minY = Math.min(minY, values[1]);
        maxY = Math.max(maxY, values[4]);
      }
    }

    const explicit = Array.isArray(room?.cameraBounds) && room.cameraBounds.length >= 6
      ? room.cameraBounds.map(Number)
      : null;
    if (explicit?.every(Number.isFinite)) {
      minY = Math.min(minY, explicit[1]);
      maxY = Math.max(maxY, explicit[4]);
    }
    maxY = Math.max(maxY, minY + 2.2);
    return [minX - 0.05, minY, minZ - 0.05, maxX + 0.05, maxY, maxZ + 0.05];
  }

  setOrbit() {
    // Leaving first-person navigation always releases any room boundary clamp.
    this.setRoomBoundaryLock(false);
    this.configureRoomNavigation(false);
    if (!this.control) return;
    this.control.navMode = 'orbit';
    this.control.active = true;
    this.control.followPointer = true;
    this.control.smartPivot = true;
  }

  setPlanView() {
    this.setRoomBoundaryLock(false);
    this.configureRoomNavigation(false);
    if (!this.control) return;
    this.control.navMode = 'planView';
    this.control.active = true;
    this.control.followPointer = false;
    this.control.smartPivot = false;
  }

  /**
   * Room-edit mode uses xeokit's orbit camera, but disables pointer-following
   * smart pivots. The current camera look point therefore remains the orbit
   * target while the user rotates, pans and zooms around a room or selected item.
   * Walk mode remains a separate first-person interaction.
   */
  setRoomFocusEditing(active, room = this.activeRoom) {
    this.roomFocusEditing = Boolean(active);
    this.setRoomBoundaryLock(false);
    this.configureRoomNavigation(false);

    this.setRoomFocusBoundaryLock(false);
    if (this.roomFocusEditing && room?.id) this.activeRoom = room;
    if (!this.control) {
      if (!this.roomFocusEditing) this.setRoomFocusBoundaryLock(false);
      return this.roomFocusEditing;
    }

    this.control.active = true;
    if (this.roomFocusEditing) {
      this.control.navMode = 'orbit';
      this.control.followPointer = false;
      this.control.smartPivot = false;
      this.saveAndApplyRoomFocusControlProfile();
    } else {
      this.setRoomFocusBoundaryLock(false);
      this.restoreRoomFocusControlProfile();
      if (this.control.navMode === 'orbit') {
        this.control.followPointer = true;
        this.control.smartPivot = true;
      }
      this.focusTarget = null;
      this.activeRoom = null;
      this.roomFocusRadius = 0;
    }
    return this.roomFocusEditing;
  }

  saveAndApplyRoomFocusControlProfile() {
    const control = this.control;
    if (!control) return;
    const keys = [
      'keyboardDollyRate', 'keyboardPanRate', 'keyboardRotationRate',
      'dragRotationRate', 'dollyInertia', 'panInertia', 'rotationInertia',
      'followPointer', 'smartPivot',
    ];
    if (!this.savedRoomFocusControlSettings) {
      this.savedRoomFocusControlSettings = Object.fromEntries(keys.map((key) => [key, control[key]]));
    }
    // A smaller, predictable orbit profile is easier to use in a 3–5 m room.
    // Wheel zoom remains handled by zoomToPointer so it can respect room bounds.
    control.keyboardDollyRate = 3.2;
    control.keyboardPanRate = 1.6;
    control.keyboardRotationRate = 58;
    control.dragRotationRate = 210;
    control.dollyInertia = 0;
    control.panInertia = 0.08;
    control.rotationInertia = 0.06;
    control.followPointer = false;
    control.smartPivot = false;
  }

  restoreRoomFocusControlProfile() {
    if (!this.control || !this.savedRoomFocusControlSettings) return;
    for (const [key, value] of Object.entries(this.savedRoomFocusControlSettings)) {
      if (value !== undefined) this.control[key] = value;
    }
    this.savedRoomFocusControlSettings = null;
  }

  getRoomFocusDistanceLimits() {
    const radius = Math.max(0.75, Number(this.roomFocusRadius || this.focusTarget?.radius || 2.5));
    return {
      min: Math.max(0.7, Math.min(1.35, radius * 0.38)),
      max: Math.max(5.8, radius * 2.85),
    };
  }

  clampRoomFocusEye(look, desiredEye) {
    if (!Array.isArray(look) || !Array.isArray(desiredEye)) return desiredEye;
    const vector = desiredEye.slice(0, 3).map((value, index) => Number(value) - Number(look[index]));
    if (!vector.every(Number.isFinite)) return desiredEye;
    const distance = Math.hypot(...vector);
    if (!Number.isFinite(distance) || distance < 1e-6) return desiredEye;
    const limits = this.getRoomFocusDistanceLimits();
    const nextDistance = Math.max(limits.min, Math.min(limits.max, distance));
    const scale = nextDistance / distance;
    return look.slice(0, 3).map((value, index) => Number(value) + vector[index] * scale);
  }

  /**
   * Locks the orbit pivot (camera look point), not the orbit eye, to the active
   * room polygon. The eye is intentionally allowed above/outside the footprint
   * so users can inspect walls and furniture from a useful three-quarter view.
   * Pan is clipped to the room; zoom distance is kept within a room-sized range.
   */
  setRoomFocusBoundaryLock(enabled, room = this.activeRoom) {
    if (this.roomFocusBoundarySubscription && this.camera?.off) {
      this.camera.off(this.roomFocusBoundarySubscription);
    }
    this.roomFocusBoundarySubscription = null;
    this.roomFocusBoundaryRoom = null;
    this.lastSafeRoomFocusLook = null;
    this.applyingRoomFocusClamp = false;

    if (!enabled) return true;
    if (!this.roomFocusEditing || this.control?.navMode !== 'orbit' || !this.camera?.on
      || !room?.id || !Array.isArray(room?.boundary?.outer) || room.boundary.outer.length < 3) return false;

    this.activeRoom = room;
    this.roomFocusBoundaryRoom = room;
    const interior = findRoomInteriorPoint(room, 48, { avoidFurniture: false });
    if (!interior) return false;

    const floorY = Number.isFinite(Number(room.floorY)) ? Number(room.floorY) : 0;
    const ceilingY = Number.isFinite(Number(room.recommendedCeilingY)) ? Number(room.recommendedCeilingY) : floorY + 2.8;
    const fallbackLook = [interior.x, floorY + Math.max(0.8, Math.min(ceilingY - floorY - 0.2, (ceilingY - floorY) * 0.42)), interior.z];
    const currentLook = Array.from(this.camera.look || fallbackLook).slice(0, 3).map(Number);
    const seedLook = this.lastSafeRoomFocusLook || fallbackLook;
    const initialLook = resolveRoomCameraMovement(room, seedLook, currentLook, { margin: 0.14, samples: 48 }) || fallbackLook;
    const currentEye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
    if (currentEye.length === 3 && currentEye.every(Number.isFinite)) {
      const shift = initialLook.map((value, index) => value - currentLook[index]);
      this.applyingRoomFocusClamp = true;
      try {
        this.camera.look = initialLook;
        this.camera.eye = currentEye.map((value, index) => value + shift[index]);
        this.camera.eye = this.clampRoomFocusEye(initialLook, this.camera.eye);
      } finally {
        this.applyingRoomFocusClamp = false;
      }
    }
    this.lastSafeRoomFocusLook = [...initialLook];
    if (this.focusTarget) this.focusTarget.center = [...initialLook];

    const applyFocusClamp = () => {
      if (this.applyingRoomFocusClamp || !this.roomFocusEditing || !this.roomFocusBoundaryRoom || !this.camera) return;
      if (this.control?.navMode !== 'orbit') return;
      const active = this.roomFocusBoundaryRoom;
      const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
      const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
      if (look.length !== 3 || eye.length !== 3 || !look.every(Number.isFinite) || !eye.every(Number.isFinite)) return;

      const previousLook = this.lastSafeRoomFocusLook || fallbackLook;
      const resolvedLook = resolveRoomCameraMovement(active, previousLook, look, { margin: 0.14, samples: 48 });
      if (!resolvedLook || !resolvedLook.every(Number.isFinite)) return;
      const nextEyeFromPan = eye.map((value, index) => value + (resolvedLook[index] - look[index]));
      const boundedEye = this.clampRoomFocusEye(resolvedLook, nextEyeFromPan);
      const lookMoved = Math.hypot(...resolvedLook.map((value, index) => value - look[index])) > 0.001;
      const eyeMoved = Math.hypot(...boundedEye.map((value, index) => value - eye[index])) > 0.001;
      this.lastSafeRoomFocusLook = [...resolvedLook];
      // Keep wheel zoom and camera presets centred on the latest valid pivot
      // after the user pans; otherwise the camera jumps back to the old centre.
      if (this.focusTarget) this.focusTarget.center = [...resolvedLook];
      if (!lookMoved && !eyeMoved) return;

      this.applyingRoomFocusClamp = true;
      try {
        if (lookMoved) this.camera.look = resolvedLook;
        if (eyeMoved) this.camera.eye = boundedEye;
      } finally {
        this.applyingRoomFocusClamp = false;
      }
    };

    this.roomFocusBoundarySubscription = this.camera.on('viewMatrix', applyFocusClamp);
    return Boolean(this.roomFocusBoundarySubscription);
  }

  updateRoomFocusRoom(room) {
    if (!room?.id || !this.roomFocusEditing) return false;
    this.activeRoom = room;
    const pose = getRoomOverviewCameraPose(room, { fov: this.camera?.perspective?.fov || 54, padding: 1.22 });
    if (pose) {
      this.roomFocusRadius = pose.radius;
      if (this.focusTarget?.kind === 'room' || String(this.focusTarget?.id || '') === String(room.id)) {
        this.focusTarget = {
          ...this.focusTarget,
          kind: 'room',
          id: String(room.id),
          center: [...pose.look],
          aabb: pose.aabb,
          radius: pose.radius,
        };
      }
    }
    return this.setRoomFocusBoundaryLock(true, room);
  }

  /**
   * Constrains first-person camera movement to the selected room polygon.
   * The lock is installed only after the room-entry flight completes, so the
   * camera can travel from the building overview into the room without being
   * clamped back outside during the animation.
   */
  /**
   * Applies a slower, predictable indoor navigation profile. Xeokit's defaults
   * are tuned for large models; in a 3–5 metre room those rates feel like a
   * teleport. The original values are restored when the user exits room mode.
   */
  configureRoomNavigation(enabled) {
    const control = this.control;
    if (!control) return false;

    const settings = [
      'mouseWheelDollyRate',
      'keyboardDollyRate',
      'keyboardPanRate',
      'keyboardRotationRate',
      'dragRotationRate',
      'dollyInertia',
      'panInertia',
      'rotationInertia',
      'dollyMinSpeed',
      'dollyProximityThreshold',
      'constrainVertical',
      'pointerEnabled',
      'followPointer',
      'smartPivot',
    ];

    if (enabled) {
      if (!this.savedRoomControlSettings) {
        this.savedRoomControlSettings = Object.fromEntries(
          settings.map((key) => [key, control[key]]),
        );
      }
      control.navMode = 'firstPerson';
      control.active = true;
      control.pointerEnabled = true;
      control.followPointer = false;
      control.smartPivot = false;
      control.constrainVertical = true;
      // World-space rates: keep keyboard movement close to a natural walking
      // pace and avoid the SDK's default 10 m/s mouse-wheel dolly.
      control.mouseWheelDollyRate = 7.5;
      control.keyboardDollyRate = 1.4;
      control.keyboardPanRate = 1.15;
      control.keyboardRotationRate = 68;
      control.dragRotationRate = 245;
      control.dollyInertia = 0;
      control.panInertia = 0;
      control.rotationInertia = 0;
      control.dollyMinSpeed = 0.04;
      control.dollyProximityThreshold = 2.5;
      return true;
    }

    if (this.savedRoomControlSettings) {
      for (const [key, value] of Object.entries(this.savedRoomControlSettings)) {
        if (value !== undefined) control[key] = value;
      }
      this.savedRoomControlSettings = null;
    }
    return true;
  }

  /**
   * Constrains only camera translation to the active room footprint. First-
   * person rotation keeps the eye fixed, so it must never be clamped or have
   * the look vector translated. When the eye moves outside, movement is
   * stopped at the boundary and tangential movement can slide along the wall.
   */
  setRoomBoundaryLock(enabled, room = this.roomBoundaryLockRoom || this.activeRoom) {
    if (this.roomBoundaryLockSubscription && this.camera?.off) {
      this.camera.off(this.roomBoundaryLockSubscription);
    }
    this.roomBoundaryLockSubscription = null;
    this.roomBoundaryLockRoom = null;
    this.lastSafeRoomEye = null;
    this.applyingRoomBoundaryClamp = false;

    if (!enabled) return true;
    if (this.control?.navMode !== 'firstPerson') return false;
    if (!this.camera?.on || !room?.id || !Array.isArray(room?.boundary?.outer) || room.boundary.outer.length < 3) return false;

    this.roomBoundaryLockRoom = room;
    const readEye = () => Array.from(this.camera?.eye || []).slice(0, 3).map(Number);
    const applyBoundaryClamp = () => {
      if (this.applyingRoomBoundaryClamp || !this.roomBoundaryLockRoom || !this.camera) return;
      if (this.control?.navMode !== 'firstPerson') return;

      const eye = readEye();
      if (eye.length !== 3 || !eye.every(Number.isFinite)) return;
      const resolvedEye = resolveRoomCameraMovement(
        this.roomBoundaryLockRoom,
        this.lastSafeRoomEye || eye,
        eye,
        { margin: 0.10, samples: 48 },
      );
      if (!resolvedEye || !resolvedEye.every(Number.isFinite)) return;

      // Update the safe checkpoint before assigning the camera. Xeokit may
      // synchronously emit another viewMatrix event from the eye setter.
      this.lastSafeRoomEye = [...resolvedEye];
      const moved = Math.hypot(...resolvedEye.map((value, index) => value - eye[index]));
      if (moved < 0.002) return;

      const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
      const correction = resolvedEye.map((value, index) => value - eye[index]);
      this.applyingRoomBoundaryClamp = true;
      try {
        // Apply the same correction to the look point only when an actual
        // translation hits the boundary. This preserves heading during a
        // blocked step. Pure rotation does not move the eye, so it never
        // triggers this branch or changes the look point.
        this.camera.eye = resolvedEye;
        if (look.length === 3 && look.every(Number.isFinite)) {
          this.camera.look = look.map((value, index) => value + correction[index]);
        }
      } finally {
        this.applyingRoomBoundaryClamp = false;
      }
    };

    // Establish a valid starting checkpoint. Room entry normally places the
    // eye inside already; this also makes re-locking from Free view safe.
    const initialEye = readEye();
    const initialResolved = resolveRoomCameraMovement(room, initialEye, initialEye, { margin: 0.10, samples: 48 });
    if (initialResolved) {
      this.lastSafeRoomEye = [...initialResolved];
      if (Math.hypot(...initialResolved.map((value, index) => value - initialEye[index])) > 0.002) {
        const initialLook = Array.from(this.camera.look || []).slice(0, 3).map(Number);
        const correction = initialResolved.map((value, index) => value - initialEye[index]);
        this.applyingRoomBoundaryClamp = true;
        try {
          this.camera.eye = initialResolved;
          if (initialLook.length === 3 && initialLook.every(Number.isFinite)) {
            this.camera.look = initialLook.map((value, index) => value + correction[index]);
          }
        } finally { this.applyingRoomBoundaryClamp = false; }
      }
    }

    this.roomBoundaryLockSubscription = this.camera.on('viewMatrix', applyBoundaryClamp);
    return Boolean(this.roomBoundaryLockSubscription);
  }

  isRoomBoundaryLocked() {
    return Boolean(this.roomBoundaryLockRoom && this.roomBoundaryLockSubscription);
  }

  isRoomInteriorNavigating() {
    return Boolean(this.activeRoom && this.control?.navMode === 'firstPerson');
  }

  isRoomFocusEditing() {
    return this.roomFocusEditing;
  }

  /**
   * Starts a Coohom-style room editing camera: a raised three-quarter view
   * frames the complete selected room while staying in orbit mode. The room's
   * polygon-aware interior target becomes the stable pivot; Walk is separate.
   */
  getRoomViewportAspectRatio() {
    const canvas = this.viewer?.scene?.canvas?.canvas
      || this.viewer?.scene?.canvas
      || this.viewer?.canvas
      || null;
    const width = Number(canvas?.clientWidth || canvas?.width);
    const height = Number(canvas?.clientHeight || canvas?.height);
    if (!(width > 0 && height > 0)) return 1;
    const usableWidth = Math.max(240, width - this.viewportInsets.left - this.viewportInsets.right);
    const usableHeight = Math.max(240, height - this.viewportInsets.top - this.viewportInsets.bottom);
    return Math.max(0.32, Math.min(3.5, usableWidth / usableHeight));
  }

  /**
   * Opens the dedicated room-editing camera. Default is a high three-quarter
   * cutaway-friendly view; callers can request the opposite/side corners or a
   * true orthographic top view without leaving the room workspace.
   */
  focusRoomForEditing(room, {
    duration = 0.72,
    fov = 52,
    padding = 1.22,
    preset = 'corner-a',
    direction = [1, 1.12, 1],
    aspectRatio = this.getRoomViewportAspectRatio(),
  } = {}) {
    if (!this.viewer?.scene || !this.flight || !this.camera) return false;

    const presetDirections = {
      'corner-a': [1, 1.12, 1],
      'corner-b': [-1, 1.12, 1],
      'corner-c': [-1, 1.12, -1],
      'corner-d': [1, 1.12, -1],
      opposite: [-1, 1.12, -1],
      side: [1, 1.12, -1],
    };
    const bounds = this.getRoomRenderBounds(room);
    const pose = preset === 'top'
      ? getRoomTopCameraPose(room, { padding: 1.24, aspectRatio, bounds })
      : getRoomOverviewCameraPose(room, {
        fov,
        padding,
        direction: presetDirections[preset] || direction,
        aspectRatio,
        bounds,
      });
    if (!pose) return false;

    this.setRoomFocusEditing(true, room);
    this.activeRoom = room;
    this.activeRoomPreset = preset;
    this.roomFocusRadius = pose.radius;
    this.camera.projection = pose.projection || 'perspective';
    if (pose.projection === 'ortho' && this.camera.ortho) {
      this.camera.ortho.scale = Math.max(Number(pose.orthoScale) || 1, 0.5);
    } else if (this.camera.perspective) {
      this.camera.perspective.fov = pose.fov || fov;
    }
    this.focusTarget = {
      kind: 'room',
      id: room?.id ? String(room.id) : null,
      center: [...pose.look],
      aabb: pose.aabb,
      radius: pose.radius,
    };
    this.flight.flyTo({
      eye: pose.eye,
      look: pose.look,
      up: pose.up || [0, 1, 0],
      projection: pose.projection || 'perspective',
      duration,
      fit: false,
    }, () => {
      if (this.roomFocusEditing && String(this.activeRoom?.id || '') === String(room.id)) {
        this.setRoomFocusBoundaryLock(true, room);
      }
    });
    return pose;
  }

  /** Frame a selected scene object while retaining the room-edit orbit target. */
  focusAABB(aabb, duration = 0.55, targetId = null, targetKind = 'object') {
    if (!this.camera || !this.flight || !aabb || aabb.length < 6) return false;
    const bounds = Array.from(aabb).slice(0, 6).map(Number);
    if (!bounds.every(Number.isFinite)) return false;

    const requestedCenter = [
      (bounds[0] + bounds[3]) / 2,
      (bounds[1] + bounds[4]) / 2,
      (bounds[2] + bounds[5]) / 2,
    ];
    const currentLookForFocus = Array.from(this.camera.look || requestedCenter).slice(0, 3).map(Number);
    const center = this.activeRoom
      ? (resolveRoomCameraMovement(this.activeRoom, this.lastSafeRoomFocusLook || currentLookForFocus, requestedCenter, { margin: 0.14, samples: 48 }) || requestedCenter)
      : requestedCenter;
    const halfDiagonal = Math.hypot(
      bounds[3] - bounds[0],
      bounds[4] - bounds[1],
      bounds[5] - bounds[2],
    ) / 2;
    const radius = Math.max(halfDiagonal, 0.28);

    const eye = Array.from(this.camera.eye || [1, 1, 1]).map(Number);
    const currentLook = Array.from(this.camera.look || center).map(Number);
    const currentDirection = normalize([
      eye[0] - currentLook[0],
      eye[1] - currentLook[1],
      eye[2] - currentLook[2],
    ]);
    const validDirection = currentDirection.every(Number.isFinite)
      && Math.hypot(...currentDirection) > 0.5;
    const direction = validDirection ? currentDirection : normalize([1, 0.72, 1]);

    const fov = Math.max(35, Math.min(75, Number(this.camera.perspective?.fov || 58)));
    const fovRadians = (fov * Math.PI) / 180;
    const distance = Math.max((radius / Math.sin(fovRadians / 2)) * 1.18, radius * 2.25, 1.35);
    const desiredEye = [
      center[0] + direction[0] * distance,
      center[1] + direction[1] * distance,
      center[2] + direction[2] * distance,
    ];
    const nextEye = this.roomFocusEditing && this.activeRoom
      ? this.clampRoomFocusEye(center, desiredEye)
      : desiredEye;

    this.setRoomFocusEditing(true, this.activeRoom);
    this.camera.projection = 'perspective';
    this.focusTarget = {
      kind: targetKind,
      id: targetId ? String(targetId) : null,
      center,
      aabb: bounds,
      radius,
    };
    this.setRoomFocusBoundaryLock(false);
    this.flight.flyTo({
      eye: nextEye,
      look: center,
      up: [0, 1, 0],
      projection: 'perspective',
      duration,
      fit: false,
    }, () => {
      if (this.roomFocusEditing && this.activeRoom) this.setRoomFocusBoundaryLock(true, this.activeRoom);
    });
    return true;
  }

  focusEntity(entity, duration = 0.55, targetKind = 'object') {
    if (!entity?.aabb) return false;
    if (this.roomFocusEditing) {
      return this.focusAABB(entity.aabb, duration, entity.id || null, targetKind);
    }
    if (!this.flight) return false;
    this.flight.flyTo({
      aabb: entity.aabb,
      projection: this.camera?.projection || 'perspective',
      duration,
      fit: true,
      fitFOV: 42,
    });
    return true;
  }

  fitScene(duration = this.defaultDuration) {
    this.setRoomFocusEditing(false);
    if (!this.viewer?.scene || !this.flight) return false;
    const aabb = getSceneAABB(this.viewer);
    if (!aabb) return false;
    this.flight.flyTo({
      aabb,
      projection: this.camera?.projection || 'perspective',
      duration,
      fit: true,
      fitFOV: 48,
    });
    return true;
  }

  /**
   * Frame the complete loaded project from a useful architectural three-quarter
   * angle. Unlike cameraFlight.flyTo(model), this explicitly sets the viewing
   * direction and computes distance from the whole scene bounds, so IFC geometry
   * and restored catalogue furniture are framed together instead of defaulting
   * to a narrow front elevation.
   */
  overview(duration = 0.85) {
    this.setRoomFocusEditing(false);
    if (!this.viewer?.scene || !this.flight || !this.camera) return false;
    const fit = getBoundsCenterAndRadius(getSceneAABB(this.viewer));
    if (!fit) return this.fitScene(duration);

    const fov = 54;
    try {
      if (this.camera.perspective) this.camera.perspective.fov = fov;
    } catch (error) {
      // The installed SDK may expose FOV through the camera project only.
    }
    try {
      if (this.viewer.scene.camera?.project) this.viewer.scene.camera.project.fov = fov;
    } catch (error) {
      // FOV is a visual preference; explicit eye/look framing still works.
    }

    // A slightly elevated diagonal view reveals roof/floor layout and at least
    // two sides of the building. The 1.14 padding factor keeps all bounds
    // inside the view across typical landscape canvas aspect ratios.
    const direction = normalize([1, 1.16, 1.08]);
    const fovRadians = (fov * Math.PI) / 180;
    const distance = Math.max((fit.radius / Math.sin(fovRadians / 2)) * 1.14, 2);
    const eye = [
      fit.center[0] + direction[0] * distance,
      fit.center[1] + direction[1] * distance,
      fit.center[2] + direction[2] * distance,
    ];

    this.flight.flyTo({
      eye,
      look: fit.center,
      up: [0, 1, 0],
      projection: 'perspective',
      duration,
      fit: false,
    });
    return true;
  }

  focus(targetId, isAsset = false, duration = this.defaultDuration) {
    const target = getTarget(this.viewer, targetId, isAsset);
    if (!target) return false;
    return this.focusEntity(target, duration, isAsset ? 'asset' : 'ifc-element');
  }

  /** Frame a detected IFC room or switch to a top-down reflected-ceiling plan. */
  focusRoom(room, mode = 'perspective', duration = 0.7) {
    this.setRoomFocusEditing(false);
    if (!this.viewer?.scene || !this.flight || !this.camera) return false;
    const outer = Array.isArray(room?.boundary?.outer) ? room.boundary.outer : [];
    const points = outer.filter((point) => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.z)));
    if (points.length < 3) return false;

    const xs = points.map((point) => Number(point.x));
    const zs = points.map((point) => Number(point.z));
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const floorY = Number.isFinite(Number(room.floorY)) ? Number(room.floorY) : 0;
    const ceilingY = Number.isFinite(Number(room.recommendedCeilingY))
      ? Number(room.recommendedCeilingY)
      : floorY + 2.7;
    const center = [(minX + maxX) / 2, (floorY + ceilingY) / 2, (minZ + maxZ) / 2];
    const spanX = Math.max(maxX - minX, 0.5);
    const spanZ = Math.max(maxZ - minZ, 0.5);
    const spanY = Math.max(ceilingY - floorY, 2.0);
    const roomSpan = Math.max(spanX, spanZ, spanY, 2.0);

    if (mode === 'ceiling-plan' || mode === 'plan') {
      this.setPlanView();
      const lookY = mode === 'ceiling-plan' ? ceilingY : floorY + 0.02;
      const orthoScale = Math.max(spanX, spanZ) * 1.28;
      try {
        this.camera.projection = 'ortho';
        if (this.camera.ortho) this.camera.ortho.scale = Math.max(orthoScale, 1);
      } catch (_) {}
      this.flight.flyTo({
        eye: [center[0], lookY + roomSpan * 2.2, center[2]],
        look: [center[0], lookY, center[2]],
        up: [0, 0, -1],
        projection: 'ortho',
        duration,
        fit: false,
      });
      return true;
    }

    this.setOrbit();
    const direction = normalize([1, 0.78, 1.15]);
    const fov = Number(this.camera.perspective?.fov || 54);
    const distance = Math.max((roomSpan / Math.sin((fov * Math.PI / 180) / 2)) * 0.95, 3);
    this.flight.flyTo({
      eye: [center[0] + direction[0] * distance, center[1] + direction[1] * distance, center[2] + direction[2] * distance],
      look: center,
      up: [0, 1, 0],
      projection: 'perspective',
      duration,
      fit: false,
    });
    return true;
  }


  /**
   * Enter a room at human eye height, matching an interior-design walkthrough
   * camera rather than framing the room from outside. The camera remains in
   * first-person mode so users can look around and move with the native xeokit
   * controls while selecting objects directly in the viewport.
   */
  enterRoom(room, { duration = 1.05, eyeHeight = 1.55, viewPreset = 'auto', lockBoundary = false } = {}) {
    this.setRoomFocusEditing(false);
    if (!this.viewer?.scene || !this.flight || !this.camera || !this.control) return false;
    const pose = getRoomInteriorCameraPose(room, { eyeHeight, viewPreset });
    if (!pose) return false;

    this.camera.projection = 'perspective';
    if (this.camera.perspective) this.camera.perspective.fov = 68;
    this.configureRoomNavigation(true);
    this.control.navMode = 'firstPerson';
    this.activeRoom = room;
    this.lastSafeRoomEye = [...pose.eye];

    this.flight.flyTo({
      eye: pose.eye,
      look: pose.look,
      up: pose.up,
      projection: 'perspective',
      duration,
      fit: false,
    }, () => {
      const finalEye = Array.from(this.camera?.eye || pose.eye).slice(0, 3).map(Number);
      this.lastSafeRoomEye = finalEye.length === 3 && finalEye.every(Number.isFinite) ? finalEye : [...pose.eye];
      if (lockBoundary) this.setRoomBoundaryLock(true, room);
    });
    return pose;
  }

  /** Returns from interior navigation to an orbit view of the whole building. */
  exitRoom(duration = 0.8) {
    this.setRoomBoundaryLock(false);
    this.setRoomFocusEditing(false);
    this.setOrbit();
    return this.overview(duration);
  }

  setProjection(projection, duration = this.defaultDuration) {
    if (!this.camera || !projection) return false;
    if (projection !== 'perspective' && projection !== 'ortho') return false;

    // Preserve the current framing when switching projections.
    const eye = [...this.camera.eye];
    const look = [...this.camera.look];
    const up = [...this.camera.up];

    if (projection === 'ortho') {
      const dx = eye[0] - look[0];
      const dy = eye[1] - look[1];
      const dz = eye[2] - look[2];
      const distance = Math.max(Math.hypot(dx, dy, dz), 0.001);
      const fov = Number(this.camera.perspective?.fov || 50);
      const fovRadians = (fov * Math.PI) / 180;
      const projectedHeight = distance * 2 * Math.tan(fovRadians / 2);
      this.camera.ortho.scale = Math.max(projectedHeight, 0.001);
    }

    try {
      this.camera.projection = projection;
    } catch (error) {
      // Keep the flight path as the compatibility fallback for xeokit builds
    }

    if (this.flight) {
      this.flight.flyTo({
        eye,
        look,
        up,
        projection,
        duration,
        fit: false,
      });
    }
    return true;
  }

  zoom(direction = 1, duration = 0.2) {
    if (!this.camera) return false;
    const factor = direction > 0 ? 0.82 : 1.22;

    if (this.camera.projection === 'ortho') {
      const current = Number(this.camera.ortho?.scale);
      if (!Number.isFinite(current)) return false;
      this.camera.ortho.scale = Math.max(current * factor, 0.001);
      return true;
    }

    const eye = [...this.camera.eye];
    const look = [...this.camera.look];
    const up = [...this.camera.up];

    const vx = eye[0] - look[0];
    const vy = eye[1] - look[1];
    const vz = eye[2] - look[2];
    const distance = Math.hypot(vx, vy, vz);

    if (!Number.isFinite(distance) || distance < 0.001) return false;

    const focusLimits = this.roomFocusEditing ? this.getRoomFocusDistanceLimits() : { min: 0.05, max: Infinity };
    const effectiveFactor = direction > 0
      ? Math.max(factor, focusLimits.min / distance)
      : Math.min(factor, focusLimits.max / distance);
    const desiredEye = [
      look[0] + vx * effectiveFactor,
      look[1] + vy * effectiveFactor,
      look[2] + vz * effectiveFactor,
    ];
    const nextEye = this.roomFocusEditing && this.focusTarget?.center
      ? this.clampRoomFocusEye(look, desiredEye)
      : desiredEye;

    this.flight?.flyTo({
      eye: nextEye,
      look,
      up,
      projection: 'perspective',
      duration,
      fit: false,
    });
    return true;
  }

  preset(name, duration = 0.55) {
    if (!this.viewer?.scene || !this.flight) return false;
    if (name === 'iso' && !this.roomFocusEditing) { this.setOrbit(); return this.overview(duration); }
    const preset = PRESETS[name];
    if (!preset) return false;

    // Top/plan view intentionally leaves object-focused editing. Other presets
    // keep the selected room/item as their target while changing the orbit angle.
    if (name === 'top') {
      this.setRoomFocusEditing(false);
      this.setPlanView();
    } else if (this.roomFocusEditing) {
      if (this.control) {
        this.control.navMode = 'orbit';
        this.control.active = true;
        this.control.followPointer = false;
        this.control.smartPivot = false;
      }
    } else {
      this.setOrbit();
    }

    const preserveRoomFocus = this.roomFocusEditing && name !== 'top';
    const focusFit = preserveRoomFocus && this.focusTarget?.aabb
      ? getBoundsCenterAndRadius(this.focusTarget.aabb)
      : null;
    const sceneFit = getBoundsCenterAndRadius(getSceneAABB(this.viewer));
    const fit = focusFit || sceneFit;
    if (!fit) return false;
    const targetCenter = preserveRoomFocus && this.focusTarget?.center
      ? this.focusTarget.center
      : fit.center;

    const direction = normalize(preset.direction);
    const fov = Math.max(35, Math.min(75, Number(this.camera?.perspective?.fov || 58)));
    const distance = preserveRoomFocus
      ? Math.max(
        (fit.radius / Math.sin((fov * Math.PI / 180) / 2)) * 1.12,
        fit.radius * 2.25,
        1.35,
      )
      : fit.radius * 2.25;
    const desiredEye = [
      targetCenter[0] + direction[0] * distance,
      targetCenter[1] + direction[1] * distance,
      targetCenter[2] + direction[2] * distance,
    ];
    const eye = preserveRoomFocus
      ? this.clampRoomFocusEye(targetCenter, desiredEye)
      : desiredEye;

    this.flight.flyTo({
      eye,
      look: targetCenter,
      up: preset.up,
      projection: preset.projection,
      duration,
      fit: false,
      orthoScale: fit.radius * 2.15,
    });
    return true;
  }

  getProjection() {
    return this.camera?.projection || 'perspective';
  }

  /**
   * Smooth pointer-targeted zoom for the xeokit canvas.
   * Picks the 3-D point under the cursor and dollies the camera toward/away
   * from it so the scene zooms into the cursor rather than the look-at centre.
   *
   * @param {number} wheelDelta  - raw wheel deltaY (positive = zoom out)
   * @param {[number,number]} canvasPos - [x, y] in canvas pixels
   */
  zoomToPointer(wheelDelta, canvasPos) {
    // First-person room mode uses CameraControl's native wheel dolly. The
    // pointer-targeted orbit zoom would pull the eye toward picked surfaces
    // and make indoor navigation feel like the camera is stuck.
    if (this.control?.navMode === 'firstPerson' && this.activeRoom) return false;
    if (!this.viewer || !this.camera) return false;

    const scene = this.viewer.scene;
    const camera = this.camera;

    // Pick the world-space point under the cursor (surface or entity centre).
    const pick = scene.pick({ canvasPos, pickSurface: true });
    const target = this.roomFocusEditing && this.focusTarget?.center
      ? this.focusTarget.center
      : (pick?.worldPos ? pick.worldPos : [...camera.look]);

    const eye = camera.eye;
    const dx = eye[0] - target[0];
    const dy = eye[1] - target[1];
    const dz = eye[2] - target[2];
    const dist = Math.hypot(dx, dy, dz) || 1;

    // Use an exponential wheel factor. The previous linear expression could
    // become zero/negative for large wheel deltas or distant camera poses,
    // flipping the eye through the look point. Exponential scaling is bounded
    // and remains proportional at every scene scale.
    const wheelMagnitude = Math.min(Math.abs(Number(wheelDelta) || 0), 240) / 240;
    const zoomExponent = wheelMagnitude * 0.24;
    const factor = wheelDelta > 0
      ? Math.exp(zoomExponent)   // zoom out
      : Math.exp(-zoomExponent); // zoom in

    const focusLimits = this.roomFocusEditing ? this.getRoomFocusDistanceLimits() : { min: 0.05, max: Infinity };
    const newDist = Math.max(focusLimits.min, Math.min(focusLimits.max, dist * factor));
    const scale = newDist / dist;

    const desiredEye = [
      target[0] + dx * scale,
      target[1] + dy * scale,
      target[2] + dz * scale,
    ];
    camera.eye = this.roomFocusEditing
      ? this.clampRoomFocusEye(target, desiredEye)
      : desiredEye;

    // For ortho projection also scale the ortho frustum width.
    if (camera.projection === 'ortho' && camera.ortho) {
      camera.ortho.scale = (camera.ortho.scale || 1) * factor;
    }
  }

  /** True while room-focus orbit panning is constrained to the selected room. */
  isRoomFocusBoundaryLocked() {
    return Boolean(this.roomFocusBoundarySubscription && this.roomFocusBoundaryRoom?.id);
  }

  /** Toggle the room-pivot boundary clamp without leaving the room workspace. */
  setRoomOrbitLock(enabled, room = this.activeRoom) {
    if (!this.roomFocusEditing || !room?.id) return false;
    return this.setRoomFocusBoundaryLock(Boolean(enabled), room);
  }

  /**
   * Move the room camera marker on the 2D navigator. The eye may sit just
   * outside the room boundary (as in architectural camera maps), but remains
   * within a room-sized operating envelope. The look target is kept in place.
   */
  moveRoomCameraFromNavigator(position = {}) {
    if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing) return false;
    const x = Number(position?.x);
    const z = Number(position?.z);
    const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
    const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
    if (![x, z, ...eye, ...look].every(Number.isFinite)) return false;

    const bounds = this.getRoomRenderBounds(this.activeRoom);
    if (!bounds) return false;
    const span = Math.max(bounds[3] - bounds[0], bounds[5] - bounds[2], 1);
    const margin = Math.max(1.25, Math.min(4.5, span * 0.72));
    const nextX = Math.max(bounds[0] - margin, Math.min(bounds[3] + margin, x));
    const nextZ = Math.max(bounds[2] - margin, Math.min(bounds[5] + margin, z));

    // Don't allow the camera to collapse onto its look point while dragging.
    let dx = nextX - look[0];
    let dz = nextZ - look[2];
    const distance = Math.hypot(dx, dz);
    const minimumDistance = Math.max(0.9, Math.min(1.8, span * 0.22));
    let resolvedX = nextX;
    let resolvedZ = nextZ;
    if (distance < minimumDistance) {
      const length = distance || 1;
      dx = distance > 1e-5 ? dx / length : 1;
      dz = distance > 1e-5 ? dz / length : 0;
      resolvedX = look[0] + dx * minimumDistance;
      resolvedZ = look[2] + dz * minimumDistance;
    }

    this.camera.eye = [resolvedX, eye[1], resolvedZ];
    return this.snapshot();
  }

  /** Orbit the main room camera by dragging the lightweight 3D navigator preview. */
  orbitRoomCameraFromNavigator({ deltaX = 0, deltaY = 0 } = {}) {
    if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing) return false;
    const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
    const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
    const dx = eye[0] - look[0];
    const dy = eye[1] - look[1];
    const dz = eye[2] - look[2];
    const radius = Math.hypot(dx, dy, dz);
    if (![...eye, ...look, radius, Number(deltaX), Number(deltaY)].every(Number.isFinite) || radius < 1e-5) return false;

    let azimuth = Math.atan2(dz, dx) + Number(deltaX) * 0.008;
    let elevation = Math.asin(Math.max(-1, Math.min(1, dy / radius))) - Number(deltaY) * 0.006;
    elevation = Math.max(0.16, Math.min(1.30, elevation));
    const horizontal = radius * Math.cos(elevation);
    const desiredEye = [
      look[0] + Math.cos(azimuth) * horizontal,
      look[1] + Math.sin(elevation) * radius,
      look[2] + Math.sin(azimuth) * horizontal,
    ];
    this.camera.eye = this.clampRoomFocusEye(look, desiredEye);
    return this.snapshot();
  }

  /** Rotate the room camera view by dragging its heading handle on the floor map. */
  setRoomCameraHeadingFromNavigator(headingRadians) {
    if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing) return false;
    const heading = Number(headingRadians);
    const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
    const currentLook = Array.from(this.camera.look || []).slice(0, 3).map(Number);
    if (![heading, ...eye, ...currentLook].every(Number.isFinite)) return false;

    const horizontalDistance = Math.max(0.75, Math.hypot(currentLook[0] - eye[0], currentLook[2] - eye[2]));
    const requestedLook = [
      eye[0] + Math.cos(heading) * horizontalDistance,
      currentLook[1],
      eye[2] + Math.sin(heading) * horizontalDistance,
    ];
    const resolved = resolveRoomCameraMovement(
      this.activeRoom,
      currentLook,
      requestedLook,
      { margin: 0.10, samples: 48, allowSlide: false },
    );
    if (!resolved) return false;

    this.camera.look = [resolved[0], currentLook[1], resolved[2]];
    this.lastSafeRoomFocusLook = [...this.camera.look];
    if (this.focusTarget) this.focusTarget.center = [...this.camera.look];
    return this.snapshot();
  }

  snapshot() {
    if (!this.camera) return null;
    return {
      eye: [...this.camera.eye],
      look: [...this.camera.look],
      up: [...this.camera.up],
      projection: this.camera.projection,
      orthoScale: this.camera.ortho?.scale,
      fov: this.camera.perspective?.fov,
    };
  }

  restore(snapshot, duration = 0.6) {
    if (!this.camera || !snapshot) return false;

    this.flight?.flyTo({
      eye: snapshot.eye,
      look: snapshot.look,
      up: snapshot.up,
      projection: snapshot.projection || 'perspective',
      duration,
      fit: false,
    });

    if (snapshot.projection === 'ortho' && Number.isFinite(snapshot.orthoScale)) {
      this.camera.ortho.scale = snapshot.orthoScale;
    }
    if (snapshot.projection === 'perspective' && Number.isFinite(snapshot.fov)) {
      this.camera.perspective.fov = snapshot.fov;
    }
    return true;
  }

  reset(duration = 0.55) {
    return this.overview(duration);
  }
}

export const CAMERA_PRESETS = ['top', 'front', 'back', 'right', 'left', 'iso'];