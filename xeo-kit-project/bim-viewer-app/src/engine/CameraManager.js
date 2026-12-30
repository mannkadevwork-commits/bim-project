import { findRoomInteriorPoint, getRoomInteriorCameraPose, getRoomOverviewCameraPose, getRoomTopCameraPose, resolveRoomCameraMovement } from './roomCameraGeometry.js';
import { buildRoomEditCameraPose, normalizeRoomEditCameraSettings } from './roomEditCamera.mjs';
import { registerCameraManager, publishCameraWorkspaceState } from './cameraCommandBus.mjs';
import { shouldExcludeOversizedRoomWall } from './roomVisibilityGuard.mjs';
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
    if (!aabb || aabb.length < 6)
        return null;
    const center = [
        (aabb[0] + aabb[3]) / 2,
        (aabb[1] + aabb[4]) / 2,
        (aabb[2] + aabb[5]) / 2,
    ];
    const radius = Math.max(Math.hypot(aabb[3] - aabb[0], aabb[4] - aabb[1], aabb[5] - aabb[2]) / 2, 1);
    return { center, radius };
};
const getTarget = (viewer, targetId, isAsset = false) => {
    if (!viewer || !targetId)
        return null;
    return isAsset ? viewer.scene.models?.[targetId] : viewer.scene.objects?.[targetId];
};
const normalizeId = (value) => (value == null ? '' : String(value).trim());
const getMetaGlobalId = (meta) => {
    if (!meta)
        return '';
    const direct = meta.globalId || meta.GlobalId || meta.externalId || meta.attributes?.GlobalId;
    if (direct)
        return normalizeId(direct?.value ?? direct);
    const properties = meta.properties;
    if (properties && !Array.isArray(properties)) {
        const value = properties.GlobalId || properties.globalId || properties.GLOBALID;
        if (value)
            return normalizeId(value?.value ?? value);
    }
    const propertySets = meta.propertySets || meta.propertySetIds || [];
    if (Array.isArray(propertySets)) {
        for (const set of propertySets) {
            const entries = Array.isArray(set?.properties) ? set.properties : Object.values(set?.properties || {});
            const found = entries.find((property) => /^(globalid|global_id)$/i.test(String(property?.name || property?.key || '')));
            if (found?.value)
                return normalizeId(found.value?.value ?? found.value);
        }
    }
    return '';
};
const getSceneAABB = (viewer) => {
    if (!viewer?.scene)
        return null;
    try {
        const current = viewer.scene.getAABB?.();
        if (current && current.length >= 6 && Array.from(current).slice(0, 6).every(Number.isFinite))
            return current;
    }
    catch (error) {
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
        this.activeRoomPreset = 'front-right';
        this.roomCameraSettings = normalizeRoomEditCameraSettings();
        this.roomCameraLocked = false;
        this.savedRoomCameraLockSettings = null;
        this.roomCameraLockCanvas = null;
        this.roomCameraLockPointerHandler = null;
        this.unregisterCameraManager = registerCameraManager(this);
        this.sceneDestroyedSubscription = this.viewer?.scene?.on?.('destroyed', () => this.destroy()) || null;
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
        if (!this.roomFocusEditing || !this.activeRoom?.id)
            return false;
        return this.focusRoomForEditing(this.activeRoom, { duration, preset, cameraSettings: this.roomCameraSettings });
    }
    getRoomRenderBounds(room) {
        const outer = room?.boundary?.outer;
        if (!Array.isArray(outer) || outer.length < 3)
            return null;
        const points = outer.map((point) => [Number(point?.x), Number(point?.z)])
            .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
        if (points.length < 3)
            return null;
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
        const objects = Object.values(this.viewer?.scene?.objects || {});
        for (const entity of objects) {
            const meta = this.viewer?.metaScene?.metaObjects?.[entity?.id] || null;
            const entityIds = [
                entity?.id, entity?.globalId, entity?._hciParametricWall?.wallId,
                meta?.id, meta?.globalId, meta?.GlobalId, getMetaGlobalId(meta),
            ].map(normalizeId).filter(Boolean);
            if (!entityIds.some((id) => identity.has(id)))
                continue;
            if (shouldExcludeOversizedRoomWall(entity, room, meta, identity))
                continue;
            const aabb = entity?.aabb;
            if (!aabb || aabb.length < 6)
                continue;
            const values = Array.from(aabb).slice(0, 6).map(Number);
            if (!values.every(Number.isFinite))
                continue;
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
        this.setRoomBoundaryLock(false);
        this.configureRoomNavigation(false);
        if (!this.control)
            return;
        this.control.navMode = 'orbit';
        this.control.active = true;
        this.control.followPointer = true;
        this.control.smartPivot = true;
    }
    setPlanView() {
        this.setRoomBoundaryLock(false);
        this.configureRoomNavigation(false);
        if (!this.control)
            return;
        this.control.navMode = 'planView';
        this.control.active = true;
        this.control.followPointer = false;
        this.control.smartPivot = false;
    }
    setRoomFocusEditing(active, room = this.activeRoom) {
        const nextActive = Boolean(active);
        if (!nextActive && this.roomCameraLocked)
            this.setRoomCameraLocked(false);
        this.roomFocusEditing = nextActive;
        this.setRoomBoundaryLock(false);
        this.configureRoomNavigation(false);
        this.setRoomFocusBoundaryLock(false);
        if (this.roomFocusEditing && room?.id)
            this.activeRoom = room;
        publishCameraWorkspaceState({
            roomEditActive: this.roomFocusEditing,
            insideRoom: this.roomFocusEditing || this.control?.navMode === 'firstPerson',
            roomId: this.activeRoom?.id || room?.id || null,
        });
        if (!this.control) {
            if (!this.roomFocusEditing)
                this.setRoomFocusBoundaryLock(false);
            return this.roomFocusEditing;
        }
        if (this.roomFocusEditing) {
            this.control.navMode = 'orbit';
            this.control.followPointer = false;
            this.control.smartPivot = false;
            this.saveAndApplyRoomFocusControlProfile();
            this.control.active = true;
            this.applyRoomCameraLockInput(this.roomCameraLocked);
        }
        else {
            this.applyRoomCameraLockInput(false);
            this.setRoomFocusBoundaryLock(false);
            this.restoreRoomFocusControlProfile();
            if (this.control.navMode === 'orbit') {
                this.control.followPointer = true;
                this.control.smartPivot = true;
            }
            this.control.active = true;
            this.focusTarget = null;
            this.activeRoom = null;
            this.roomFocusRadius = 0;
        }
        return this.roomFocusEditing;
    }
    applyRoomCameraLockInput(enabled) {
        const control = this.control;
        if (!control)
            return false;
        if (enabled) {
            const keys = [
                'dragRotationRate', 'keyboardRotationRate', 'keyboardPanRate', 'keyboardDollyRate',
                'mouseWheelDollyRate', 'touchPanRate', 'touchDollyRate', 'rotationInertia',
                'panInertia', 'dollyInertia', 'doublePickFlyTo', 'followPointer', 'smartPivot', 'pointerEnabled',
            ];
            if (!this.savedRoomCameraLockSettings) {
                this.savedRoomCameraLockSettings = Object.fromEntries(keys.map((key) => [key, control[key]]));
            }
            control.active = true;
            control.pointerEnabled = true;
            control.dragRotationRate = 0;
            control.keyboardRotationRate = 0;
            control.keyboardPanRate = 0;
            control.keyboardDollyRate = 0;
            control.mouseWheelDollyRate = 0;
            control.touchPanRate = 0;
            control.touchDollyRate = 0;
            control.rotationInertia = 0;
            control.panInertia = 0;
            control.dollyInertia = 0;
            control.doublePickFlyTo = false;
            control.followPointer = false;
            control.smartPivot = false;
            const canvas = this.viewer?.scene?.canvas?.canvas || this.viewer?.scene?.canvas || this.viewer?.canvas || null;
            if (canvas?.addEventListener && !this.roomCameraLockCanvas) {
                const handler = (event) => {
                    if (event.type === 'contextmenu') {
                        event.preventDefault?.();
                        event.stopImmediatePropagation?.();
                        event.stopPropagation?.();
                        return;
                    }
                    const button = Number(event.button);
                    const buttons = Number(event.buttons) || 0;
                    const rightOrMiddle = button === 1 || button === 2 || (buttons & 6) !== 0;
                    const shiftPan = Boolean(event.shiftKey) && (button === 0 || (buttons & 1) !== 0);
                    if (!rightOrMiddle && !shiftPan)
                        return;
                    event.preventDefault?.();
                    event.stopImmediatePropagation?.();
                    event.stopPropagation?.();
                };
                for (const name of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'contextmenu']) {
                    canvas.addEventListener(name, handler, true);
                }
                this.roomCameraLockCanvas = canvas;
                this.roomCameraLockPointerHandler = handler;
            }
            return true;
        }
        if (this.roomCameraLockCanvas && this.roomCameraLockPointerHandler) {
            for (const name of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'contextmenu']) {
                this.roomCameraLockCanvas.removeEventListener?.(name, this.roomCameraLockPointerHandler, true);
            }
            this.roomCameraLockCanvas = null;
            this.roomCameraLockPointerHandler = null;
        }
        if (this.savedRoomCameraLockSettings) {
            for (const [key, value] of Object.entries(this.savedRoomCameraLockSettings)) {
                if (value !== undefined)
                    control[key] = value;
            }
            this.savedRoomCameraLockSettings = null;
        }
        control.active = true;
        return true;
    }
    setRoomCameraLocked(enabled) {
        this.roomCameraLocked = Boolean(enabled);
        this.applyRoomCameraLockInput(this.roomCameraLocked);
        return this.roomCameraLocked;
    }
    saveAndApplyRoomFocusControlProfile() {
        const control = this.control;
        if (!control)
            return;
        const keys = [
            'keyboardDollyRate', 'keyboardPanRate', 'keyboardRotationRate',
            'dragRotationRate', 'dollyInertia', 'panInertia', 'rotationInertia',
            'followPointer', 'smartPivot',
        ];
        if (!this.savedRoomFocusControlSettings) {
            this.savedRoomFocusControlSettings = Object.fromEntries(keys.map((key) => [key, control[key]]));
        }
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
        if (!this.control || !this.savedRoomFocusControlSettings)
            return;
        for (const [key, value] of Object.entries(this.savedRoomFocusControlSettings)) {
            if (value !== undefined)
                this.control[key] = value;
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
        if (!Array.isArray(look) || !Array.isArray(desiredEye))
            return desiredEye;
        const vector = desiredEye.slice(0, 3).map((value, index) => Number(value) - Number(look[index]));
        if (!vector.every(Number.isFinite))
            return desiredEye;
        const distance = Math.hypot(...vector);
        if (!Number.isFinite(distance) || distance < 1e-6)
            return desiredEye;
        const limits = this.getRoomFocusDistanceLimits();
        const nextDistance = Math.max(limits.min, Math.min(limits.max, distance));
        const scale = nextDistance / distance;
        return look.slice(0, 3).map((value, index) => Number(value) + vector[index] * scale);
    }
    setRoomFocusBoundaryLock(enabled, room = this.activeRoom) {
        if (this.roomFocusBoundarySubscription && this.camera?.off) {
            this.camera.off(this.roomFocusBoundarySubscription);
        }
        this.roomFocusBoundarySubscription = null;
        this.roomFocusBoundaryRoom = null;
        this.lastSafeRoomFocusLook = null;
        this.applyingRoomFocusClamp = false;
        if (!enabled)
            return true;
        if (!this.roomFocusEditing || this.control?.navMode !== 'orbit' || !this.camera?.on
            || !room?.id || !Array.isArray(room?.boundary?.outer) || room.boundary.outer.length < 3)
            return false;
        this.activeRoom = room;
        this.roomFocusBoundaryRoom = room;
        const interior = findRoomInteriorPoint(room, 48, { avoidFurniture: false });
        if (!interior)
            return false;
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
            }
            finally {
                this.applyingRoomFocusClamp = false;
            }
        }
        this.lastSafeRoomFocusLook = [...initialLook];
        if (this.focusTarget)
            this.focusTarget.center = [...initialLook];
        const applyFocusClamp = () => {
            if (this.applyingRoomFocusClamp || this.roomCameraLocked || !this.roomFocusEditing || !this.roomFocusBoundaryRoom || !this.camera)
                return;
            if (this.control?.navMode !== 'orbit')
                return;
            const active = this.roomFocusBoundaryRoom;
            const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
            const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
            if (look.length !== 3 || eye.length !== 3 || !look.every(Number.isFinite) || !eye.every(Number.isFinite))
                return;
            const previousLook = this.lastSafeRoomFocusLook || fallbackLook;
            const resolvedLook = resolveRoomCameraMovement(active, previousLook, look, { margin: 0.14, samples: 48 });
            if (!resolvedLook || !resolvedLook.every(Number.isFinite))
                return;
            const nextEyeFromPan = eye.map((value, index) => value + (resolvedLook[index] - look[index]));
            const boundedEye = nextEyeFromPan;
            const lookMoved = Math.hypot(...resolvedLook.map((value, index) => value - look[index])) > 0.001;
            const eyeMoved = Math.hypot(...boundedEye.map((value, index) => value - eye[index])) > 0.001;
            this.lastSafeRoomFocusLook = [...resolvedLook];
            if (this.focusTarget)
                this.focusTarget.center = [...resolvedLook];
            if (!lookMoved && !eyeMoved)
                return;
            this.applyingRoomFocusClamp = true;
            try {
                if (lookMoved)
                    this.camera.look = resolvedLook;
                if (eyeMoved)
                    this.camera.eye = boundedEye;
            }
            finally {
                this.applyingRoomFocusClamp = false;
            }
        };
        this.roomFocusBoundarySubscription = this.camera.on('viewMatrix', applyFocusClamp);
        return Boolean(this.roomFocusBoundarySubscription);
    }
    updateRoomFocusRoom(room) {
        if (!room?.id || !this.roomFocusEditing)
            return false;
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
    configureRoomNavigation(enabled) {
        const control = this.control;
        if (!control)
            return false;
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
                this.savedRoomControlSettings = Object.fromEntries(settings.map((key) => [key, control[key]]));
            }
            control.navMode = 'firstPerson';
            control.active = true;
            control.pointerEnabled = true;
            control.followPointer = false;
            control.smartPivot = false;
            control.constrainVertical = true;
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
                if (value !== undefined)
                    control[key] = value;
            }
            this.savedRoomControlSettings = null;
        }
        return true;
    }
    setRoomBoundaryLock(enabled, room = this.roomBoundaryLockRoom || this.activeRoom) {
        if (this.roomBoundaryLockSubscription && this.camera?.off) {
            this.camera.off(this.roomBoundaryLockSubscription);
        }
        this.roomBoundaryLockSubscription = null;
        this.roomBoundaryLockRoom = null;
        this.lastSafeRoomEye = null;
        this.applyingRoomBoundaryClamp = false;
        if (!enabled)
            return true;
        if (this.control?.navMode !== 'firstPerson')
            return false;
        if (!this.camera?.on || !room?.id || !Array.isArray(room?.boundary?.outer) || room.boundary.outer.length < 3)
            return false;
        this.roomBoundaryLockRoom = room;
        const readEye = () => Array.from(this.camera?.eye || []).slice(0, 3).map(Number);
        const applyBoundaryClamp = () => {
            if (this.applyingRoomBoundaryClamp || !this.roomBoundaryLockRoom || !this.camera)
                return;
            if (this.control?.navMode !== 'firstPerson')
                return;
            const eye = readEye();
            if (eye.length !== 3 || !eye.every(Number.isFinite))
                return;
            const resolvedEye = resolveRoomCameraMovement(this.roomBoundaryLockRoom, this.lastSafeRoomEye || eye, eye, { margin: 0.10, samples: 48 });
            if (!resolvedEye || !resolvedEye.every(Number.isFinite))
                return;
            this.lastSafeRoomEye = [...resolvedEye];
            const moved = Math.hypot(...resolvedEye.map((value, index) => value - eye[index]));
            if (moved < 0.002)
                return;
            const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
            const correction = resolvedEye.map((value, index) => value - eye[index]);
            this.applyingRoomBoundaryClamp = true;
            try {
                this.camera.eye = resolvedEye;
                if (look.length === 3 && look.every(Number.isFinite)) {
                    this.camera.look = look.map((value, index) => value + correction[index]);
                }
            }
            finally {
                this.applyingRoomBoundaryClamp = false;
            }
        };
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
                }
                finally {
                    this.applyingRoomBoundaryClamp = false;
                }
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
    getRoomViewportAspectRatio() {
        const canvas = this.viewer?.scene?.canvas?.canvas
            || this.viewer?.scene?.canvas
            || this.viewer?.canvas
            || null;
        const width = Number(canvas?.clientWidth || canvas?.width);
        const height = Number(canvas?.clientHeight || canvas?.height);
        if (!(width > 0 && height > 0))
            return 1;
        const usableWidth = Math.max(240, width - this.viewportInsets.left - this.viewportInsets.right);
        const usableHeight = Math.max(240, height - this.viewportInsets.top - this.viewportInsets.bottom);
        return Math.max(0.32, Math.min(3.5, usableWidth / usableHeight));
    }
    focusRoomForEditing(room, { duration = 0.72, padding = 1.22, preset = 'front-right', aspectRatio = this.getRoomViewportAspectRatio(), cameraSettings = room?.__hciCameraSettings || room?.cameraSettings || this.roomCameraSettings } = {}) {
        if (!this.viewer?.scene || !this.flight || !this.camera || !room?.id)
            return false;
        const settings = normalizeRoomEditCameraSettings(cameraSettings || {});
        const bounds = this.getRoomRenderBounds(room);
        const headingRadians = settings.headingDegrees * Math.PI / 180;
        const direction = [Math.cos(headingRadians), 1.12, Math.sin(headingRadians)];
        const basePose = getRoomOverviewCameraPose(room, {
            fov: settings.fov === 'auto' ? 75 : settings.fov,
            padding,
            direction,
            aspectRatio,
            bounds,
        });
        const pose = buildRoomEditCameraPose(room, {
            basePose,
            bounds,
            settings,
            aspectRatio,
            padding,
        });
        if (!pose)
            return false;
        this.roomCameraSettings = settings;
        this.roomCameraLocked = settings.locked === true;
        this.setRoomFocusEditing(true, room);
        this.activeRoom = room;
        this.activeRoomPreset = settings.corner || preset;
        this.roomFocusRadius = pose.radius;
        this.camera.projection = 'perspective';
        if (this.camera.perspective)
            this.camera.perspective.fov = pose.fov || 68;
        this.focusTarget = {
            kind: 'room',
            id: String(room.id),
            center: [...pose.look],
            aabb: pose.aabb,
            radius: pose.radius,
        };
        this.setRoomFocusBoundaryLock(false);
        this.flight.flyTo({
            eye: pose.eye,
            look: pose.look,
            up: pose.up || [0, 1, 0],
            projection: 'perspective',
            duration,
            fit: false,
        }, () => {
            if (!this.roomFocusEditing || String(this.activeRoom?.id || '') !== String(room.id))
                return;
            this.setRoomCameraLocked(settings.locked);
        });
        publishCameraWorkspaceState({ roomEditActive: true, insideRoom: true, roomId: String(room.id) });
        return pose;
    }
    handleCameraCommand(command = {}) {
        if (command.type === 'global-preset') {
            if (this.roomFocusEditing || this.isRoomInteriorNavigating())
                return false;
            const preset = String(command.preset || 'iso');
            const applied = this.preset(preset, Number.isFinite(Number(command.duration)) ? Number(command.duration) : 0.55);
            if (applied)
                publishCameraWorkspaceState({ roomEditActive: false, insideRoom: false, roomId: null, activePreset: preset });
            return applied;
        }
        if (command.type === 'room-edit-settings') {
            const room = command.room || this.activeRoom;
            if (!room?.id)
                return false;
            if (this.roomFocusEditing && this.activeRoom?.id && String(command.roomId || room.id) !== String(this.activeRoom.id))
                return false;
            if (!this.roomFocusEditing && !command.room)
                return false;
            const settings = normalizeRoomEditCameraSettings(command.settings || room.cameraSettings || this.roomCameraSettings);
            if (command.lockOnly === true) {
                if (!this.roomFocusEditing || !this.activeRoom?.id)
                    return false;
                this.roomCameraSettings = settings;
                this.setRoomCameraLocked(settings.locked);
                publishCameraWorkspaceState({ roomEditActive: true, insideRoom: true, roomId: this.activeRoom.id });
                return true;
            }
            const roomWithSettings = {
                ...room,
                cameraSettings: settings,
                __hciCameraSettings: settings,
            };
            const duration = Number.isFinite(Number(command.duration)) ? Math.max(0, Math.min(2, Number(command.duration))) : 0.72;
            return this.focusRoomForEditing(roomWithSettings, {
                duration,
                cameraSettings: settings,
                preset: settings.corner || 'front-right',
            });
        }
        return false;
    }
    setProjection(projection, duration = this.defaultDuration) {
        if (!this.camera || !projection)
            return false;
        if (projection !== 'perspective' && projection !== 'ortho')
            return false;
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
        }
        catch (error) {
        }
        if (this.flight) {
            this.flight.flyTo({ eye, look, up, projection, duration, fit: false });
        }
        return true;
    }
    zoom(direction = 1, duration = 0.2) {
        if (!this.camera || (this.roomFocusEditing && this.roomCameraLocked))
            return false;
        const factor = direction > 0 ? 0.82 : 1.22;
        if (this.camera.projection === 'ortho') {
            const current = Number(this.camera.ortho?.scale);
            if (!Number.isFinite(current))
                return false;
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
        if (!Number.isFinite(distance) || distance < 0.001)
            return false;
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
        this.flight?.flyTo({ eye: nextEye, look, up, projection: 'perspective', duration, fit: false });
        return true;
    }
    fitScene(duration = this.defaultDuration) {
        this.setRoomFocusEditing(false);
        if (!this.viewer?.scene || !this.flight) {
            return false;
        }
        const aabb = getSceneAABB(this.viewer);
        if (!aabb) {
            return false;
        }
        this.flight.flyTo({
            aabb,
            projection: this.camera?.projection || 'perspective',
            duration,
            fit: true,
            fitFOV: 48,
        });
        return true;
    }
    overview(duration = 0.85) {
        this.setRoomFocusEditing(false);
        if (!this.viewer?.scene || !this.flight || !this.camera) {
            return false;
        }
        const fit = getBoundsCenterAndRadius(getSceneAABB(this.viewer));
        if (!fit) {
            return this.fitScene(duration);
        }
        const fov = 54;
        try {
            if (this.camera.perspective) {
                this.camera.perspective.fov = fov;
            }
        }
        catch (error) {
        }
        try {
            if (this.viewer.scene.camera?.project) {
                this.viewer.scene.camera.project.fov = fov;
            }
        }
        catch (error) {
        }
        const direction = normalize([1, 1.16, 1.08]);
        const fovRadians = (fov * Math.PI) / 180;
        const distance = Math.max((fit.radius / Math.sin(fovRadians / 2)) * 1.14, 2);
        const eye = [
            fit.center[0] + direction[0] * distance,
            fit.center[1] + direction[1] * distance,
            fit.center[2] + direction[2] * distance,
        ];
        this.camera.projection = 'perspective';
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
    preset(name, duration = 0.55) {
        if (this.roomFocusEditing && this.roomCameraLocked)
            return false;
        if (!this.viewer?.scene || !this.flight)
            return false;
        if (name === 'iso' && !this.roomFocusEditing) {
            this.setOrbit();
            return this.overview(duration);
        }
        const preset = PRESETS[name];
        if (!preset)
            return false;
        if (name === 'top') {
            this.setRoomFocusEditing(false);
            this.setPlanView();
        }
        else if (this.roomFocusEditing) {
            if (this.control) {
                this.control.navMode = 'orbit';
                this.control.active = true;
                this.control.followPointer = false;
                this.control.smartPivot = false;
            }
        }
        else {
            this.setOrbit();
        }
        const preserveRoomFocus = this.roomFocusEditing && name !== 'top';
        const focusFit = preserveRoomFocus && this.focusTarget?.aabb
            ? getBoundsCenterAndRadius(this.focusTarget.aabb)
            : null;
        const sceneFit = getBoundsCenterAndRadius(getSceneAABB(this.viewer));
        const fit = focusFit || sceneFit;
        if (!fit)
            return false;
        const targetCenter = preserveRoomFocus && this.focusTarget?.center ? this.focusTarget.center : fit.center;
        const direction = normalize(preset.direction);
        const fov = Math.max(35, Math.min(75, Number(this.camera?.perspective?.fov || 58)));
        const distance = preserveRoomFocus
            ? Math.max((fit.radius / Math.sin((fov * Math.PI / 180) / 2)) * 1.12, fit.radius * 2.25, 1.35)
            : fit.radius * 2.25;
        const desiredEye = [
            targetCenter[0] + direction[0] * distance,
            targetCenter[1] + direction[1] * distance,
            targetCenter[2] + direction[2] * distance,
        ];
        const eye = preserveRoomFocus ? this.clampRoomFocusEye(targetCenter, desiredEye) : desiredEye;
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
    zoomToPointer(wheelDelta, canvasPos) {
        if (this.control?.navMode === 'firstPerson' && this.activeRoom)
            return false;
        if (this.roomFocusEditing && this.roomCameraLocked)
            return false;
        if (!this.viewer || !this.camera)
            return false;
        const scene = this.viewer.scene;
        const camera = this.camera;
        const pick = scene.pick({ canvasPos, pickSurface: true });
        const target = this.roomFocusEditing && this.focusTarget?.center
            ? this.focusTarget.center
            : (pick?.worldPos ? pick.worldPos : [...camera.look]);
        const eye = camera.eye;
        const dx = eye[0] - target[0];
        const dy = eye[1] - target[1];
        const dz = eye[2] - target[2];
        const dist = Math.hypot(dx, dy, dz) || 1;
        const wheelMagnitude = Math.min(Math.abs(Number(wheelDelta) || 0), 240) / 240;
        const zoomExponent = wheelMagnitude * 0.24;
        const factor = wheelDelta > 0 ? Math.exp(zoomExponent) : Math.exp(-zoomExponent);
        const focusLimits = this.roomFocusEditing ? this.getRoomFocusDistanceLimits() : { min: 0.05, max: Infinity };
        const newDist = Math.max(focusLimits.min, Math.min(focusLimits.max, dist * factor));
        const scale = newDist / dist;
        const desiredEye = [target[0] + dx * scale, target[1] + dy * scale, target[2] + dz * scale];
        camera.eye = this.roomFocusEditing ? this.clampRoomFocusEye(target, desiredEye) : desiredEye;
        if (camera.projection === 'ortho' && camera.ortho)
            camera.ortho.scale = (camera.ortho.scale || 1) * factor;
    }
    isRoomFocusBoundaryLocked() {
        return Boolean(this.roomFocusBoundarySubscription && this.roomFocusBoundaryRoom?.id);
    }
    setRoomOrbitLock(enabled, room = this.activeRoom) {
        if (!this.roomFocusEditing || !room?.id)
            return false;
        return this.setRoomFocusBoundaryLock(Boolean(enabled), room);
    }
    moveRoomCameraFromNavigator(position = {}) {
        if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing || this.roomCameraLocked || this.roomCameraMovementLocked)
            return false;
        const x = Number(position?.x);
        const z = Number(position?.z);
        const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
        const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
        if (![x, z, ...eye, ...look].every(Number.isFinite))
            return false;
        const bounds = this.getRoomRenderBounds(this.activeRoom);
        if (!bounds)
            return false;
        const span = Math.max(bounds[3] - bounds[0], bounds[5] - bounds[2], 1);
        const margin = Math.max(1.25, Math.min(4.5, span * 0.72));
        const nextX = Math.max(bounds[0] - margin, Math.min(bounds[3] + margin, x));
        const nextZ = Math.max(bounds[2] - margin, Math.min(bounds[5] + margin, z));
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
    orbitRoomCameraFromNavigator({ deltaX = 0, deltaY = 0 } = {}) {
        if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing || this.roomCameraLocked || this.roomCameraRotationLocked)
            return false;
        const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
        const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
        const dx = eye[0] - look[0];
        const dy = eye[1] - look[1];
        const dz = eye[2] - look[2];
        const radius = Math.hypot(dx, dy, dz);
        if (![...eye, ...look, radius, Number(deltaX), Number(deltaY)].every(Number.isFinite) || radius < 1e-5)
            return false;
        const speed = Math.max(0.5, Math.min(1.5, Number(this.roomCameraControlPreferences?.movementSpeed || 100) / 100));
        const azimuth = Math.atan2(dz, dx) + Number(deltaX) * 0.0048 * speed;
        const elevation = Math.max(0.13, Math.min(1.24, Math.asin(Math.max(-1, Math.min(1, dy / radius))) - Number(deltaY) * 0.0036 * speed));
        const horizontal = radius * Math.cos(elevation);
        const desiredEye = [
            look[0] + Math.cos(azimuth) * horizontal,
            look[1] + Math.sin(elevation) * radius,
            look[2] + Math.sin(azimuth) * horizontal,
        ];
        this.camera.eye = this.clampRoomFocusEye(look, desiredEye);
        return this.snapshot();
    }
    panRoomCameraFromNavigator({ deltaX = 0, deltaY = 0 } = {}) {
        if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing || this.roomCameraLocked || this.roomCameraMovementLocked)
            return false;
        const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
        const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
        const up = Array.from(this.camera.up || [0, 1, 0]).slice(0, 3).map(Number);
        if (![...eye, ...look, ...up, Number(deltaX), Number(deltaY)].every(Number.isFinite))
            return false;
        const direction = look.map((value, index) => value - eye[index]);
        const distance = Math.hypot(...direction);
        if (distance < 1e-5)
            return false;
        const forward = direction.map((value) => value / distance);
        const rightRaw = [
            forward[1] * up[2] - forward[2] * up[1],
            forward[2] * up[0] - forward[0] * up[2],
            forward[0] * up[1] - forward[1] * up[0],
        ];
        const rightLength = Math.hypot(...rightRaw) || 1;
        const right = rightRaw.map((value) => value / rightLength);
        const cameraUp = [
            right[1] * forward[2] - right[2] * forward[1],
            right[2] * forward[0] - right[0] * forward[2],
            right[0] * forward[1] - right[1] * forward[0],
        ];
        const canvas = this.viewer?.scene?.canvas?.canvas || this.viewer?.scene?.canvas || this.viewer?.canvas;
        const viewportHeight = Math.max(240, Number(canvas?.clientHeight || canvas?.height) || 720);
        const speed = Math.max(0.5, Math.min(1.5, Number(this.roomCameraControlPreferences?.movementSpeed || 100) / 100));
        const fov = Math.max(25, Math.min(100, Number(this.camera.perspective?.fov) || 60)) * Math.PI / 180;
        const worldPerPixel = this.camera.projection === 'ortho' && this.camera.ortho
            ? Math.max(0.05, Number(this.camera.ortho.scale) || distance) / viewportHeight
            : (2 * distance * Math.tan(fov / 2)) / viewportHeight;
        const scale = worldPerPixel * 0.78 * speed;
        const translation = right.map((value, index) => (-Number(deltaX) * value + Number(deltaY) * cameraUp[index]) * scale);
        const desiredLook = look.map((value, index) => value + translation[index]);
        const resolvedLook = resolveRoomCameraMovement(this.activeRoom, look, desiredLook, { margin: 0.12, samples: 48 });
        if (!resolvedLook || !resolvedLook.every(Number.isFinite))
            return false;
        const resolvedOffset = resolvedLook.map((value, index) => value - look[index]);
        this.camera.look = resolvedLook;
        this.camera.eye = eye.map((value, index) => value + resolvedOffset[index]);
        this.lastSafeRoomFocusLook = [...resolvedLook];
        if (this.focusTarget)
            this.focusTarget.center = [...resolvedLook];
        return this.snapshot();
    }
    zoomRoomCameraFromNavigator({ deltaY = 0 } = {}) {
        if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing || this.roomCameraLocked || this.roomCameraMovementLocked)
            return false;
        const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
        const look = Array.from(this.camera.look || []).slice(0, 3).map(Number);
        if (![...eye, ...look, Number(deltaY)].every(Number.isFinite))
            return false;
        const speed = Math.max(0.5, Math.min(1.5, Number(this.roomCameraControlPreferences?.movementSpeed || 100) / 100));
        const amount = Math.max(-140, Math.min(140, Number(deltaY))) * 0.00105 * speed;
        const factor = Math.exp(amount);
        if (this.camera.projection === 'ortho' && this.camera.ortho) {
            const bounds = this.getRoomRenderBounds(this.activeRoom);
            const span = bounds ? Math.max(bounds[3] - bounds[0], bounds[5] - bounds[2], 1) : 4;
            const currentScale = Math.max(0.1, Number(this.camera.ortho.scale) || span * 2);
            this.camera.ortho.scale = Math.max(span * 0.22, Math.min(span * 8, currentScale * factor));
            return this.snapshot();
        }
        const offset = eye.map((value, index) => value - look[index]);
        const distance = Math.hypot(...offset);
        if (distance < 1e-5)
            return false;
        const limits = this.getRoomFocusDistanceLimits();
        const nextDistance = Math.max(limits.min, Math.min(limits.max, distance * factor));
        const ratio = nextDistance / distance;
        const desiredEye = look.map((value, index) => value + offset[index] * ratio);
        this.camera.eye = this.clampRoomFocusEye(look, desiredEye);
        return this.snapshot();
    }
    setRoomCameraHeadingFromNavigator(headingRadians) {
        if (!this.camera || !this.activeRoom?.id || !this.roomFocusEditing || this.roomCameraLocked || this.roomCameraRotationLocked)
            return false;
        const heading = Number(headingRadians);
        const eye = Array.from(this.camera.eye || []).slice(0, 3).map(Number);
        const currentLook = Array.from(this.camera.look || []).slice(0, 3).map(Number);
        if (![heading, ...eye, ...currentLook].every(Number.isFinite))
            return false;
        const horizontalDistance = Math.max(0.75, Math.hypot(currentLook[0] - eye[0], currentLook[2] - eye[2]));
        const requestedLook = [
            eye[0] + Math.cos(heading) * horizontalDistance,
            currentLook[1],
            eye[2] + Math.sin(heading) * horizontalDistance,
        ];
        const resolved = resolveRoomCameraMovement(this.activeRoom, currentLook, requestedLook, { margin: 0.10, samples: 48, allowSlide: false });
        if (!resolved)
            return false;
        this.camera.look = [resolved[0], currentLook[1], resolved[2]];
        this.lastSafeRoomFocusLook = [...this.camera.look];
        if (this.focusTarget)
            this.focusTarget.center = [...this.camera.look];
        return this.snapshot();
    }
    snapshot() {
        if (!this.camera)
            return null;
        return {
            eye: [...this.camera.eye],
            look: [...this.camera.look],
            up: [...this.camera.up],
            projection: this.camera.projection,
            orthoScale: this.camera.ortho?.scale,
            fov: this.camera.perspective?.fov,
            roomCameraLocked: this.roomCameraLocked,
            roomCameraSettings: this.roomCameraSettings,
        };
    }
    restore(snapshot, duration = 0.6) {
        if (!this.camera || !snapshot)
            return false;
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
        if (snapshot.roomCameraSettings)
            this.roomCameraSettings = normalizeRoomEditCameraSettings(snapshot.roomCameraSettings);
        if (snapshot.roomCameraLocked !== undefined)
            this.setRoomCameraLocked(snapshot.roomCameraLocked);
        return true;
    }
    reset(duration = 0.55) {
        return this.overview(duration);
    }
    destroy() {
        try {
            this.setRoomCameraLocked(false);
        }
        catch (_) { }
        try {
            this.setRoomBoundaryLock(false);
        }
        catch (_) { }
        try {
            this.setRoomFocusBoundaryLock(false);
        }
        catch (_) { }
        try {
            this.setRoomFocusEditing(false);
        }
        catch (_) { }
        if (this.sceneDestroyedSubscription && this.viewer?.scene?.off) {
            try {
                this.viewer.scene.off(this.sceneDestroyedSubscription);
            }
            catch (_) { }
        }
        this.sceneDestroyedSubscription = null;
        this.unregisterCameraManager?.();
        this.unregisterCameraManager = null;
        this.viewer = null;
        this.camera = null;
        this.control = null;
        this.flight = null;
    }
}
export const CAMERA_PRESETS = ['top', 'front', 'back', 'right', 'left', 'iso'];
