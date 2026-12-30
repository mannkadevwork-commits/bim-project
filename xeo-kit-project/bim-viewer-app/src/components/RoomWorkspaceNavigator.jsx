import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronDown, DoorOpen, Eye, EyeOff, Footprints, GripVertical, Lock, Map, PanelRightOpen, RotateCcw, Unlock, X } from 'lucide-react';
import { createRoomMapTransform, getCameraFrustumMapPoints, getCameraMapDirection, getCameraMapHeadingDegrees } from '../engine/roomWorkspaceMap.mjs';
import { RoomMini3DPreview } from './RoomMini3DPreview';
import { normalizeRoomEditCameraSettings, ROOM_CAMERA_CORNERS } from '../engine/roomEditCamera.mjs';
import { dispatchCameraCommand } from '../engine/cameraCommandBus.mjs';
import { syncRoomVisibilityContext } from '../engine/roomVisibilityRuntime.mjs';
import { DEFAULT_ROOM_WALK_CAMERA_SETTINGS, normalizeRoomWalkCameraSettings } from '../engine/roomWalkCamera.mjs';
import '../engine/installRoomVisibilityGuard.mjs';
import { getRoomMaterialPreviewSnapshot, subscribeRoomMaterialPreview } from '../engine/roomMaterialPreviewStore.mjs';

const MAP_WIDTH = 320;
const MAP_HEIGHT = 220;
const CORNER_HEADINGS = Object.freeze({ 'front-right': 45, 'front-left': 135, 'back-left': 225, 'back-right': 315 });

const roomLabel = (room, properties = {}) => room?.label
  || room?.name
  || properties?.[room?.id]?.name
  || room?.semanticSpace?.name
  || 'Room';

const toPath = (ring, transform) => {
  if (!Array.isArray(ring) || ring.length < 3 || !transform) return '';
  const points = ring.map((point) => transform.project(point)).filter(Boolean);
  if (points.length < 3) return '';
  return `M ${points.map((point) => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' L ')} Z`;
};

const polygonPath = (room, transform) => [
  toPath(room?.boundary?.outer, transform),
  ...(Array.isArray(room?.boundary?.holes) ? room.boundary.holes.map((hole) => toPath(hole, transform)) : []),
].filter(Boolean).join(' ');

const centroid = (ring = []) => {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  let area = 0;
  let x = 0;
  let z = 0;
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length];
    const cross = Number(point.x) * Number(next.z) - Number(next.x) * Number(point.z);
    area += cross;
    x += (Number(point.x) + Number(next.x)) * cross;
    z += (Number(point.z) + Number(next.z)) * cross;
  });
  if (Math.abs(area) < 1e-8) {
    return {
      x: ring.reduce((sum, point) => sum + Number(point.x), 0) / ring.length,
      z: ring.reduce((sum, point) => sum + Number(point.z), 0) / ring.length,
    };
  }
  return { x: x / (3 * area), z: z / (3 * area) };
};

export const RoomWorkspaceNavigator = ({
  rooms = [],
  levels = [],
  activeRoom = null,
  activeRoomId = null,
  roomProperties = {},
  getCameraPose,
  onSelectRoom,
  onPanCamera,
  onZoomCamera,
  onFitRoom,
  isWalking = false,
  isPlanView = false,
  isRoomFocusEditing = false,
  isRightPanelOpen = true,
  roomVisibilityMode = 'room-cutaway',
  onRoomVisibilityModeChange,
  isDarkMode = true,
}) => {
  const [view, setView] = useState('floor-plan');
  const [collapsed, setCollapsed] = useState(false);
  const [panelLayout, setPanelLayout] = useState(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem('hci-room-workspace-panel-layout') || 'null');
      if (stored?.mode === 'floating' && Number.isFinite(stored.left) && Number.isFinite(stored.top)) return stored;
    } catch (_) {}
    return { mode: 'docked', edge: 'right', left: null, top: null };
  });
  const [showCameraSettings, setShowCameraSettings] = useState(false);
  const [showVisibility, setShowVisibility] = useState(false);
  const [selectedLevelId, setSelectedLevelId] = useState(activeRoom?.levelId || '');
  const [cameraPose, setCameraPose] = useState(null);
  const [cameraSettings, setCameraSettings] = useState(() => normalizeRoomEditCameraSettings());
  const [walkSettings, setWalkSettings] = useState(() => normalizeRoomWalkCameraSettings(DEFAULT_ROOM_WALK_CAMERA_SETTINGS));
  const [cameraControlSettings, setCameraControlSettings] = useState({ zoomCenter: 'canvas', rotationCenter: 'canvas', movementSpeed: 100 });
  const [dragMode, setDragMode] = useState(null);
  const [cameraRotationLocked, setCameraRotationLocked] = useState(false);
  const [cameraMovementLocked, setCameraMovementLocked] = useState(false);
  const [roomMaterialState, setRoomMaterialState] = useState(() => getRoomMaterialPreviewSnapshot());
  const cameraSettingsRef = useRef(cameraSettings);
  const svgRef = useRef(null);
  const dragModeRef = useRef(null);
  const roomClickTimerRef = useRef(null);
  const panelRef = useRef(null);
  const panelDragRef = useRef(null);
  const activeRoomIdValue = String(activeRoomId || activeRoom?.id || '');

  useEffect(() => subscribeRoomMaterialPreview(setRoomMaterialState), []);

  useEffect(() => {
    if (panelDragRef.current) return undefined;
    const timer = window.setTimeout(() => {
      try { window.localStorage.setItem('hci-room-workspace-panel-layout', JSON.stringify(panelLayout)); } catch (_) {}
    }, 180);
    return () => window.clearTimeout(timer);
  }, [panelLayout]);

  useEffect(() => {
    if (!activeRoom?.id) return;
    const nextSettings = normalizeRoomEditCameraSettings(activeRoom?.cameraSettings || activeRoom?.__hciCameraSettings || {});
    setCameraSettings(nextSettings);
    cameraSettingsRef.current = nextSettings;
    setSelectedLevelId(activeRoom?.levelId || '');
  }, [activeRoom?.id, activeRoom?.levelId]);

  useEffect(() => {
    if (activeRoom?.id) syncRoomVisibilityContext(activeRoom, roomVisibilityMode);
  }, [activeRoom, activeRoomIdValue, roomVisibilityMode]);

  useEffect(() => {
    const updatePose = () => {
      try {
        const pose = getCameraPose?.();
        if (pose?.eye && pose?.look) {
          setCameraPose((previous) => {
            if (!previous) return pose;
            const before = [...previous.eye, ...previous.look];
            const after = [...pose.eye, ...pose.look];
            const moved = after.some((value, index) => Math.abs(Number(value) - Number(before[index])) > 0.0005);
            return moved || pose.projection !== previous.projection || pose.fov !== previous.fov || pose.orthoScale !== previous.orthoScale ? pose : previous;
          });
        }
      } catch (_) {
        return undefined;
      }
      return undefined;
    };
    updatePose();
    const timer = window.setInterval(updatePose, 33);
    return () => window.clearInterval(timer);
  }, [getCameraPose, activeRoomIdValue]);

  useEffect(() => {
    if (!activeRoom?.id || isPlanView) setShowCameraSettings(false);
  }, [activeRoom?.id, isPlanView, activeRoomIdValue]);

  useEffect(() => {
    if (!activeRoom?.id || (!isRoomFocusEditing && !isWalking)) {
      if (cameraRotationLocked) dispatchCameraCommand({ type: 'room-camera-rotation-lock', enabled: false });
      if (cameraMovementLocked) dispatchCameraCommand({ type: 'room-camera-movement-lock', enabled: false });
      setCameraRotationLocked(false);
      setCameraMovementLocked(false);
      return;
    }
    dispatchCameraCommand({ type: 'room-camera-control-preferences', settings: cameraControlSettings });
  }, [activeRoom?.id, activeRoomIdValue, isWalking, isRoomFocusEditing, cameraControlSettings]);

  const usableLevels = useMemo(
    () => levels.filter((level) => level?.id && rooms.some((room) => String(room.levelId) === String(level.id))),
    [levels, rooms],
  );
  const resolvedLevelId = selectedLevelId || activeRoom?.levelId || usableLevels[0]?.id || '';
  const floorRooms = useMemo(
    () => rooms.filter((room) => !resolvedLevelId || String(room.levelId) === String(resolvedLevelId)),
    [rooms, resolvedLevelId],
  );
  const mapTransform = useMemo(
    () => createRoomMapTransform(floorRooms, MAP_WIDTH, MAP_HEIGHT, 18, [], 0.10),
    [floorRooms],
  );
  const cameraPoint = cameraPose?.eye && mapTransform
    ? mapTransform.project({ x: Number(cameraPose.eye[0]), z: Number(cameraPose.eye[2]) })
    : null;
  const frustumPoints = view === 'floor-plan'
    ? getCameraFrustumMapPoints(cameraPose, mapTransform, 4.2, Math.PI / 7)
    : null;
  const cameraDirection = getCameraMapDirection(cameraPose);
  const cameraHeading = getCameraMapHeadingDegrees(cameraPose);
  const directionHandleWorld = cameraPose?.eye && cameraDirection
    ? {
      x: Number(cameraPose.eye[0]) + cameraDirection.x * 1.35,
      z: Number(cameraPose.eye[2]) + cameraDirection.z * 1.35,
    }
    : null;
  const directionHandle = directionHandleWorld && mapTransform?.project(directionHandleWorld);
  const canDragCameraMarker = Boolean(activeRoom && isRoomFocusEditing && !isWalking && !cameraSettings.locked && !cameraRotationLocked && !cameraMovementLocked && cameraPose);
  const mapShell = isDarkMode
    ? 'border-slate-700/80 bg-[#0b1423]/96 text-slate-100 shadow-[0_18px_50px_rgba(0,0,0,0.38)]'
    : 'border-slate-200 bg-white/96 text-slate-800 shadow-[0_18px_50px_rgba(15,23,42,0.16)]';
  const panelMuted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const panelField = isDarkMode ? 'border-slate-700 bg-slate-900/75 text-slate-200' : 'border-slate-200 bg-white text-slate-700';

  const selectRoom = (room, enterWalk = false) => {
    if (!room?.id) return false;
    const settings = normalizeRoomEditCameraSettings({
      ...cameraSettingsRef.current,
      ...(room.cameraSettings || room.__hciCameraSettings || {}),
      locked: false,
    });
    setCameraSettings(settings);
    cameraSettingsRef.current = settings;
    setView('floor-plan');
    setShowCameraSettings(false);
    setShowVisibility(false);
    onSelectRoom?.({ ...room, cameraSettings: settings, __hciCameraSettings: settings }, {
      cameraMode: enterWalk || isWalking ? 'room-lock' : 'focus',
      focus: true,
      eyeHeight: 2.2,
      viewPreset: walkSettings.viewPreset || 'front-right',
      pitchDegrees: walkSettings.pitchDegrees,
    });
    return true;
  };

  const scheduleRoomSelection = (room, event) => {
    if (event?.detail >= 2) return;
    if (roomClickTimerRef.current) window.clearTimeout(roomClickTimerRef.current);
    roomClickTimerRef.current = window.setTimeout(() => {
      roomClickTimerRef.current = null;
      selectRoom(room, false);
    }, 450);
  };

  const enterRoomFromMap = (room) => {
    if (roomClickTimerRef.current) window.clearTimeout(roomClickTimerRef.current);
    roomClickTimerRef.current = null;
    selectRoom(room, true);
  };

  useEffect(() => () => {
    if (roomClickTimerRef.current) window.clearTimeout(roomClickTimerRef.current);
  }, []);

  const enterActiveRoom = () => {
    if (!activeRoom?.id) return false;
    if (isWalking) return true;
    return selectRoom(activeRoom, true);
  };

  const returnToRoomEdit = () => {
    if (!activeRoom?.id) return false;
    return selectRoom(activeRoom, false);
  };

  const applyRoomCameraSettings = (nextSettings = cameraSettings, duration = 0.62, lockOnly = false) => {
    if (!activeRoom?.id || isWalking) return false;
    const normalized = normalizeRoomEditCameraSettings(nextSettings);
    const roomWithSettings = { ...activeRoom, cameraSettings: normalized, __hciCameraSettings: normalized };
    setCameraSettings(normalized);
    cameraSettingsRef.current = normalized;
    const applied = dispatchCameraCommand({
      type: 'room-edit-settings',
      roomId: activeRoom.id,
      room: roomWithSettings,
      settings: normalized,
      duration,
      lockOnly,
    });
    if (applied) {
      syncRoomVisibilityContext(roomWithSettings, 'room-cutaway');
      onRoomVisibilityModeChange?.('room-cutaway');
    }
    return Boolean(applied);
  };

  const applyWalkCameraSettings = (nextSettings = walkSettings) => {
    if (!activeRoom?.id || !isWalking) return false;
    const normalized = normalizeRoomWalkCameraSettings({
      ...nextSettings,
      movementSpeed: cameraControlSettings.movementSpeed,
    });
    setWalkSettings(normalized);
    const applied = dispatchCameraCommand({ type: 'room-interior-settings', roomId: activeRoom.id, settings: normalized });
    dispatchCameraCommand({ type: 'room-camera-control-preferences', settings: cameraControlSettings });
    if (cameraRotationLocked) dispatchCameraCommand({ type: 'room-camera-rotation-lock', enabled: true });
    if (cameraMovementLocked) dispatchCameraCommand({ type: 'room-camera-movement-lock', enabled: true });
    return Boolean(applied);
  };

  const applyWalkCorner = (corner) => {
    const next = { ...walkSettings, viewPreset: corner };
    setWalkSettings(next);
    return applyWalkCameraSettings(next);
  };

  const updateCameraControlSetting = (key, value) => {
    const next = { ...cameraControlSettings, [key]: value };
    setCameraControlSettings(next);
    dispatchCameraCommand({ type: 'room-camera-control-preferences', settings: next });
  };

  const toggleCameraRotationLock = () => {
    const next = !cameraRotationLocked;
    const changed = dispatchCameraCommand({ type: 'room-camera-rotation-lock', enabled: next });
    if (changed) setCameraRotationLocked(next);
  };

  const toggleCameraMovementLock = () => {
    const next = !cameraMovementLocked;
    const changed = dispatchCameraCommand({ type: 'room-camera-movement-lock', enabled: next });
    if (changed) setCameraMovementLocked(next);
  };

  const changeCameraProjection = (projection) => {
    dispatchCameraCommand({ type: 'room-camera-projection', projection });
  };

  const changeVisibility = (hideExteriorWalls) => {
    if (!activeRoom?.id) return false;
    const nextMode = hideExteriorWalls ? 'room-cutaway' : 'room-only';
    const applied = syncRoomVisibilityContext(activeRoom, nextMode);
    onRoomVisibilityModeChange?.(nextMode);
    return applied;
  };

  const updateCameraSetting = (key, value) => {
    const next = normalizeRoomEditCameraSettings({ ...cameraSettingsRef.current, [key]: value });
    cameraSettingsRef.current = next;
    setCameraSettings(next);
  };

  const applyCorner = (corner) => {
    const headingDegrees = CORNER_HEADINGS[corner];
    applyRoomCameraSettings({ ...cameraSettingsRef.current, corner, headingDegrees }, 0.5);
  };

  const handleMiniPreviewOrbit = (delta = {}) => {
    if (!activeRoom?.id || (!isRoomFocusEditing && !isWalking)) return false;
    const deltaX = Number(delta.deltaX) || 0;
    const deltaY = Number(delta.deltaY) || 0;
    if (!deltaX && !deltaY) return false;
    const command = isWalking ? 'room-walk-orbit' : 'room-camera-orbit';
    const changed = dispatchCameraCommand({ type: command, deltaX, deltaY });
    if (!isWalking) {
      const next = normalizeRoomEditCameraSettings({
        ...cameraSettingsRef.current,
        corner: 'custom',
        headingDegrees: cameraSettingsRef.current.headingDegrees + deltaX * 0.275,
        pitchDegrees: cameraSettingsRef.current.pitchDegrees - deltaY * 0.206,
      });
      cameraSettingsRef.current = next;
      setCameraSettings(next);
    }
    return Boolean(changed);
  };

  const mapPointerToWorld = (event) => {
    const svg = svgRef.current;
    if (!svg || !mapTransform) return null;
    const rect = svg.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    return mapTransform.unproject({
      x: ((event.clientX - rect.left) / rect.width) * MAP_WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * MAP_HEIGHT,
    });
  };

  const beginMapCameraDrag = (event, mode) => {
    if (!canDragCameraMarker) return;
    event.preventDefault();
    event.stopPropagation();
    dragModeRef.current = mode;
    setDragMode(mode);
    try { svgRef.current?.setPointerCapture(event.pointerId); } catch (_) {}
  };

  const handleMapPointerMove = (event) => {
    const mode = dragModeRef.current;
    if (!mode) return;
    const world = mapPointerToWorld(event);
    if (!world) return;
    if (mode === 'move') {
      dispatchCameraCommand({ type: 'room-camera-move', position: world });
    } else if (mode === 'rotate' && cameraPose?.eye) {
      const heading = Math.atan2(world.z - Number(cameraPose.eye[2]), world.x - Number(cameraPose.eye[0]));
      dispatchCameraCommand({ type: 'room-camera-heading', heading });
    }
  };

  const endMapCameraDrag = (event) => {
    dragModeRef.current = null;
    setDragMode(null);
    try {
      if (svgRef.current?.hasPointerCapture?.(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    } catch (_) {}
  };

  const beginPanelDrag = (event) => {
    if (event.button !== 0 || !panelRef.current || event.target.closest('button, input, select, textarea, a, [data-no-panel-drag]')) return;
    event.preventDefault();
    const parentRect = panelRef.current.parentElement?.getBoundingClientRect?.();
    const panelRect = panelRef.current.getBoundingClientRect();
    if (!parentRect) return;
    const left = panelLayout.mode === 'floating' ? panelLayout.left : panelRect.left - parentRect.left;
    const top = panelLayout.mode === 'floating' ? panelLayout.top : panelRect.top - parentRect.top;
    panelDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left,
      top,
      width: panelRect.width,
      height: panelRect.height,
      parentWidth: parentRect.width,
      parentHeight: parentRect.height,
    };
    setPanelLayout({ mode: 'floating', edge: null, left, top });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) {}
  };

  const movePanelDrag = (event) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const left = Math.max(8, Math.min(drag.parentWidth - drag.width - 8, drag.left + event.clientX - drag.startX));
    const top = Math.max(8, Math.min(drag.parentHeight - drag.height - 8, drag.top + event.clientY - drag.startY));
    setPanelLayout({ mode: 'floating', edge: null, left, top });
  };

  const endPanelDrag = (event) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    panelDragRef.current = null;
    const panel = panelRef.current?.getBoundingClientRect?.();
    const parent = panelRef.current?.parentElement?.getBoundingClientRect?.();
    if (!panel || !parent) return;
    const distances = [
      { edge: 'left', distance: Math.abs(panel.left - parent.left) },
      { edge: 'right', distance: Math.abs(parent.right - panel.right) },
      { edge: 'top', distance: Math.abs(panel.top - parent.top) },
      { edge: 'bottom', distance: Math.abs(parent.bottom - panel.bottom) },
    ].sort((a, b) => a.distance - b.distance);
    const nearest = distances[0];
    const dockThreshold = Math.min(112, Math.max(56, Math.min(parent.width, parent.height) * 0.12));
    setPanelLayout(nearest.distance <= dockThreshold
      ? { mode: 'docked', edge: nearest.edge, left: null, top: null }
      : { mode: 'floating', edge: null, left: panel.left - parent.left, top: panel.top - parent.top });
    try { event.currentTarget.releasePointerCapture(event.pointerId); } catch (_) {}
  };

  const handleMiniPreviewPan = (delta = {}) => {
    if (!activeRoom?.id || !isRoomFocusEditing || isWalking || cameraMovementLocked) return false;
    return Boolean(onPanCamera?.({ deltaX: Number(delta.deltaX) || 0, deltaY: Number(delta.deltaY) || 0 }));
  };

  const handleMiniPreviewZoom = (delta = {}) => {
    if (!activeRoom?.id || !isRoomFocusEditing || isWalking || cameraMovementLocked) return false;
    return Boolean(onZoomCamera?.({ deltaY: Number(delta.deltaY) || 0 }));
  };

  const renderCameraSettings = () => (
    <div className={`mx-2.5 mt-2 w-auto max-h-[min(44vh,390px)] shrink-0 overflow-y-auto overscroll-contain rounded-xl border p-3 shadow-lg backdrop-blur-2xl ${mapShell}`} role="dialog" aria-label="Camera settings">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#ff914d]/15 text-[#ff914d]"><Camera className="h-4 w-4"/></span>
          <div>
            <div className="text-[10px] font-extrabold tracking-wide">{isWalking ? 'WALK CAMERA' : 'ROOM CAMERA'}</div>
            <div className={`text-[8px] ${panelMuted}`}>{isWalking ? 'First-person controls · room boundary active' : 'Choose a corner and tune the interior view'}</div>
          </div>
        </div>
        <button type="button" onClick={() => setShowCameraSettings(false)} className={`rounded-md p-1.5 ${panelMuted} hover:bg-white/10`} aria-label="Close camera settings"><X className="h-3.5 w-3.5"/></button>
      </div>

      <div className={`mb-3 space-y-2 rounded-lg border p-2.5 ${isDarkMode ? 'border-slate-700/80 bg-slate-950/55' : 'border-slate-200 bg-slate-50'}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[9px] font-extrabold uppercase tracking-wide">Navigation behavior</span>
          <span className={`text-[8px] ${panelMuted}`}>Personalize controls</span>
        </div>
        {!isWalking && <>
          <div className="grid grid-cols-[74px_1fr] items-center gap-2">
            <span className={`text-[8px] font-semibold ${panelMuted}`}>Zoom center</span>
            <div className={`grid grid-cols-2 gap-1 rounded-lg p-0.5 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
              {['canvas', 'pointer'].map((option) => <button key={`zoom-${option}`} type="button" onClick={() => updateCameraControlSetting('zoomCenter', option)} aria-pressed={cameraControlSettings.zoomCenter === option} className={`rounded-md px-2 py-1.5 text-[8px] font-bold capitalize ${cameraControlSettings.zoomCenter === option ? 'bg-[#ff914d] text-white' : panelMuted}`}>{option === 'pointer' ? 'Mouse' : 'Canvas'}</button>)}
            </div>
          </div>
          <div className="grid grid-cols-[74px_1fr] items-center gap-2">
            <span className={`text-[8px] font-semibold ${panelMuted}`}>Orbit center</span>
            <div className={`grid grid-cols-2 gap-1 rounded-lg p-0.5 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
              {['canvas', 'pointer'].map((option) => <button key={`orbit-${option}`} type="button" onClick={() => updateCameraControlSetting('rotationCenter', option)} aria-pressed={cameraControlSettings.rotationCenter === option} className={`rounded-md px-2 py-1.5 text-[8px] font-bold capitalize ${cameraControlSettings.rotationCenter === option ? 'bg-[#ff914d] text-white' : panelMuted}`}>{option === 'pointer' ? 'Mouse' : 'Room center'}</button>)}
            </div>
          </div>
        </>}
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" onClick={toggleCameraRotationLock} aria-pressed={cameraRotationLocked} className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[8px] font-bold ${cameraRotationLocked ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400' : panelField}`}>
            {cameraRotationLocked ? <Unlock className="h-3 w-3"/> : <Lock className="h-3 w-3"/>}{cameraRotationLocked ? 'Unlock rotation' : 'Lock rotation'}
          </button>
          <button type="button" onClick={toggleCameraMovementLock} aria-pressed={cameraMovementLocked} className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[8px] font-bold ${cameraMovementLocked ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400' : panelField}`}>
            {cameraMovementLocked ? <Unlock className="h-3 w-3"/> : <Lock className="h-3 w-3"/>}{cameraMovementLocked ? 'Unlock movement' : 'Lock movement'}
          </button>
        </div>
        <label className="block space-y-1">
          <span className={`flex justify-between text-[8px] ${panelMuted}`}><span>Movement speed</span><strong className="text-[#ff914d]">{cameraControlSettings.movementSpeed}%</strong></span>
          <input type="range" min="50" max="150" step="5" value={cameraControlSettings.movementSpeed} onChange={(event) => updateCameraControlSetting('movementSpeed', Number(event.target.value))} className="w-full accent-[#ff914d]"/>
        </label>
      </div>

      {isWalking ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className={`block text-[9px] font-bold ${panelMuted}`}>Room entry angle</span>
            <div className="grid grid-cols-2 gap-1">
              {ROOM_CAMERA_CORNERS.map((corner) => (
                <button key={`walk-${corner}`} type="button" onClick={() => applyWalkCorner(corner)} aria-pressed={walkSettings.viewPreset === corner} className={`rounded-lg border px-2 py-2 text-[9px] font-bold capitalize transition ${walkSettings.viewPreset === corner ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : `${panelField} hover:border-[#ff914d]/50`}`}>{corner.replace('-', ' ')}</button>
              ))}
            </div>
          </div>
          <label className="block space-y-1">
            <span className={`flex justify-between text-[9px] ${panelMuted}`}><span>Camera height</span><strong className="text-[#ff914d]">{walkSettings.heightCm} cm</strong></span>
            <input type="range" min="130" max="250" step="1" value={walkSettings.heightCm} onChange={(event) => setWalkSettings((value) => ({ ...value, heightCm: Number(event.target.value) }))} className="w-full accent-[#ff914d]"/>
          </label>
          <label className="block space-y-1">
            <span className={`flex justify-between text-[9px] ${panelMuted}`}><span>Look tilt</span><strong className="text-[#ff914d]">{walkSettings.pitchDegrees}°</strong></span>
            <input type="range" min="10" max="55" step="1" value={walkSettings.pitchDegrees} onChange={(event) => setWalkSettings((value) => ({ ...value, pitchDegrees: Number(event.target.value) }))} className="w-full accent-[#ff914d]"/>
          </label>
          <label className="block space-y-1">
            <span className={`flex justify-between text-[9px] ${panelMuted}`}><span>Field of view</span><strong className="text-[#ff914d]">{walkSettings.fov}°</strong></span>
            <input type="range" min="45" max="90" step="1" value={walkSettings.fov} onChange={(event) => setWalkSettings((value) => ({ ...value, fov: Number(event.target.value) }))} className="w-full accent-[#ff914d]"/>
          </label>
          <button type="button" onClick={() => applyWalkCameraSettings(walkSettings)} className="w-full rounded-lg bg-[#ff914d] px-3 py-2 text-[9px] font-extrabold text-white hover:bg-[#f47e36]">Apply walk camera</button>
          <p className={`text-[8px] leading-4 ${panelMuted}`}>Mouse controls looking. WASD moves inside this room; the camera is clamped to the room boundary.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className={`block text-[9px] font-bold ${panelMuted}`}>View projection</span>
            <div className="grid grid-cols-2 gap-1">
              <button type="button" onClick={() => changeCameraProjection('perspective')} aria-pressed={(cameraPose?.projection || 'perspective') === 'perspective'} className={`rounded-lg border px-2 py-1.5 text-[8px] font-bold ${(cameraPose?.projection || 'perspective') === 'perspective' ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : panelField}`}>Perspective</button>
              <button type="button" onClick={() => changeCameraProjection('ortho')} aria-pressed={cameraPose?.projection === 'ortho'} className={`rounded-lg border px-2 py-1.5 text-[8px] font-bold ${cameraPose?.projection === 'ortho' ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : panelField}`}>Orthogonal</button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {ROOM_CAMERA_CORNERS.map((corner) => {
              const selected = Math.abs((((cameraSettings.headingDegrees - CORNER_HEADINGS[corner]) % 360) + 540) % 360 - 180) < 2;
              return <button key={corner} type="button" onClick={() => applyCorner(corner)} aria-pressed={selected} className={`rounded-lg border px-2 py-2 text-[9px] font-bold capitalize transition ${selected ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : `${panelField} hover:border-[#ff914d]/50`}`}>{corner.replace('-', ' ')}</button>;
            })}
          </div>
          <label className="block space-y-1">
            <span className={`flex justify-between text-[9px] ${panelMuted}`}><span>Camera height</span><strong className="text-[#ff914d]">{cameraSettings.heightCm} cm</strong></span>
            <input type="range" min="160" max="280" step="5" value={cameraSettings.heightCm} onChange={(event) => updateCameraSetting('heightCm', Number(event.target.value))} className="w-full accent-[#ff914d]"/>
          </label>
          <label className="block space-y-1">
            <span className={`flex justify-between text-[9px] ${panelMuted}`}><span>Camera tilt</span><strong className="text-[#ff914d]">{cameraSettings.pitchDegrees}°</strong></span>
            <input type="range" min="10" max="55" step="1" value={cameraSettings.pitchDegrees} onChange={(event) => updateCameraSetting('pitchDegrees', Number(event.target.value))} className="w-full accent-[#ff914d]"/>
          </label>
          <div className="space-y-1.5">
            <div className={`flex justify-between text-[9px] ${panelMuted}`}><span>Field of view</span><strong className="text-[#ff914d]">{cameraSettings.fov === 'auto' ? 'Auto fit' : `${cameraSettings.fov}°`}</strong></div>
            <div className="grid grid-cols-2 gap-1">
              <button type="button" onClick={() => updateCameraSetting('fov', 'auto')} className={`rounded-lg border px-2 py-1.5 text-[8px] font-bold ${cameraSettings.fov === 'auto' ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : panelField}`}>Auto fit</button>
              <button type="button" onClick={() => updateCameraSetting('fov', cameraPose?.fov || 75)} className={`rounded-lg border px-2 py-1.5 text-[8px] font-bold ${cameraSettings.fov !== 'auto' ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : panelField}`}>Manual</button>
            </div>
            {cameraSettings.fov !== 'auto' && <input type="range" min="45" max="90" step="1" value={cameraSettings.fov} onChange={(event) => updateCameraSetting('fov', Number(event.target.value))} className="w-full accent-[#ff914d]"/>}
          </div>
          <label className="block space-y-1">
            <span className={`flex justify-between text-[9px] ${panelMuted}`}><span>Fine angle / heading</span><strong className="text-[#ff914d]">{Math.round(cameraSettings.headingDegrees)}°</strong></span>
            <input type="range" min="0" max="359" step="1" value={cameraSettings.headingDegrees} onChange={(event) => updateCameraSetting('headingDegrees', Number(event.target.value))} className="w-full accent-[#ff914d]"/>
          </label>
          <button type="button" onClick={() => applyRoomCameraSettings(cameraSettings)} className="w-full rounded-lg bg-[#ff914d] px-2 py-2 text-[8px] font-extrabold text-white hover:bg-[#f47e36]">Apply camera</button>
          <button type="button" onClick={() => applyRoomCameraSettings({ heightCm: 220, pitchDegrees: 30, fov: 'auto', corner: 'front-right', headingDegrees: 45, locked: false })} className={`flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[8px] font-bold ${panelField}`}><RotateCcw className="h-3 w-3"/> Reset room view</button>
        </div>
      )}
    </div>
  );

  const renderVisibilitySettings = () => (
    <div className={`mx-2.5 mt-2 w-auto shrink-0 rounded-xl border p-3 shadow-lg backdrop-blur-2xl ${mapShell}`} role="dialog" aria-label="Show and hide options">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#ff914d]/15 text-[#ff914d]"><Eye className="h-4 w-4"/></span>
          <div><div className="text-[10px] font-extrabold tracking-wide">SHOW / HIDE</div><div className={`text-[8px] ${panelMuted}`}>Room visibility options</div></div>
        </div>
        <button type="button" onClick={() => setShowVisibility(false)} className={`rounded-md p-1.5 ${panelMuted} hover:bg-white/10`} aria-label="Close visibility settings"><X className="h-3.5 w-3.5"/></button>
      </div>
      <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 ${panelField} ${!activeRoom ? 'opacity-45' : ''}`}>
        <span className="flex min-w-0 items-center gap-2"><EyeOff className="h-4 w-4 shrink-0 text-[#ff914d]"/><span><span className="block text-[9px] font-bold">Exterior wall</span><span className={`mt-0.5 block text-[8px] ${panelMuted}`}>Hide walls facing the camera</span></span></span>
        <input type="checkbox" disabled={!activeRoom} checked={roomVisibilityMode === 'room-cutaway'} onChange={(event) => changeVisibility(event.target.checked)} className="h-4 w-4 shrink-0 accent-[#ff914d]"/>
      </label>
      <p className={`mt-2 text-[8px] leading-4 ${panelMuted}`}>Only the camera-facing wall side is hidden. Opposite walls, doors, windows and room contents remain visible.</p>
      <button type="button" disabled={!activeRoom} onClick={() => changeVisibility(false)} className={`mt-2 w-full rounded-lg border px-2 py-2 text-[8px] font-bold disabled:opacity-40 ${panelField}`}>Show complete room shell</button>
    </div>
  );

  return (
    <section
      ref={panelRef}
      className={`absolute z-[120] flex max-h-[calc(100%-16px)] flex-col overflow-y-auto overscroll-contain rounded-xl border shadow-2xl backdrop-blur-2xl transition-[box-shadow,width] duration-200 ${panelLayout.mode === 'docked' && panelLayout.edge === 'right' ? `top-2 ${isRightPanelOpen ? 'right-[352px]' : 'right-2'}` : ''} ${panelLayout.mode === 'docked' && panelLayout.edge === 'left' ? 'left-2 top-2' : ''} ${panelLayout.mode === 'docked' && panelLayout.edge === 'top' ? 'left-1/2 top-2 -translate-x-1/2' : ''} ${panelLayout.mode === 'docked' && panelLayout.edge === 'bottom' ? 'bottom-2 left-1/2 -translate-x-1/2' : ''} ${collapsed ? 'w-[44px]' : 'w-[340px]'} ${mapShell}`}
      style={panelLayout.mode === 'floating' ? { left: `${panelLayout.left}px`, top: `${panelLayout.top}px`, right: 'auto', bottom: 'auto' } : undefined}
      aria-label="Room camera workspace"
    >
      {collapsed ? (
        <button type="button" onClick={() => setCollapsed(false)} className="flex h-11 w-11 items-center justify-center text-[#ff914d] hover:bg-white/5" aria-label="Expand room workspace" title="Open floor plan and camera"><Map className="h-5 w-5"/></button>
      ) : (
        <>
          <header
            onPointerDown={beginPanelDrag}
            onPointerMove={movePanelDrag}
            onPointerUp={endPanelDrag}
            onPointerCancel={endPanelDrag}
            onLostPointerCapture={endPanelDrag}
            className="flex touch-none select-none cursor-grab items-center justify-between gap-2 rounded-t-xl border-b border-slate-700/50 px-3 py-2 active:cursor-grabbing"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#ff914d]/15 text-[#ff914d]"><Camera className="h-3.5 w-3.5"/></span>
              <div className="min-w-0"><div className="text-[10px] font-extrabold tracking-wide">CAMERA & FLOOR PLAN</div><div className={`truncate text-[8px] ${panelMuted}`}>{activeRoom ? `${roomLabel(activeRoom, roomProperties)} · ${isWalking ? 'Walk mode' : 'Room edit'}` : 'Select a room from the floor plan'}</div></div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <div className={`rounded-md p-1.5 ${panelMuted}`} title="Drag panel to float or dock to any edge" aria-hidden="true"><GripVertical className="h-3.5 w-3.5"/></div>
              <button type="button" onClick={() => setPanelLayout({ mode: 'docked', edge: 'right', left: null, top: null })} className={`rounded-md p-1.5 ${panelMuted} hover:bg-white/10`} title="Dock beside the properties panel" aria-label="Dock camera workspace"><PanelRightOpen className="h-3.5 w-3.5"/></button>
              <button type="button" onClick={() => setCollapsed(true)} className={`rounded-md p-1.5 ${panelMuted} hover:bg-white/10`} title="Collapse room workspace" aria-label="Collapse room workspace"><ChevronDown className="h-3.5 w-3.5"/></button>
            </div>
          </header>

          <div className={`mx-2.5 mt-2 grid grid-cols-2 gap-1 rounded-xl border p-1 ${isDarkMode ? 'border-slate-700 bg-slate-950/65' : 'border-slate-200 bg-slate-100'}`} role="tablist" aria-label="Room preview">
            <button type="button" role="tab" onClick={() => setView('floor-plan')} aria-selected={view === 'floor-plan'} className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[9px] font-bold transition ${view === 'floor-plan' ? 'bg-[#ff914d] text-white shadow-sm' : isDarkMode ? 'text-slate-300 hover:bg-white/5' : 'text-slate-600 hover:bg-white'}`}><Map className="h-3 w-3"/> Floor plan</button>
            <button type="button" role="tab" onClick={() => setView('3d')} disabled={!activeRoom} aria-selected={view === '3d'} className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[9px] font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${view === '3d' ? 'bg-[#ff914d] text-white shadow-sm' : isDarkMode ? 'text-slate-300 hover:bg-white/5' : 'text-slate-600 hover:bg-white'}`}><Camera className="h-3 w-3"/> 3D view</button>
          </div>

          {usableLevels.length > 1 && (
            <div className="px-2.5 pt-2">
              <label className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${panelField}`}>
                <span className={`text-[8px] font-bold uppercase tracking-wide ${panelMuted}`}>Floor</span>
                <select value={resolvedLevelId} onChange={(event) => setSelectedLevelId(event.target.value)} className="min-w-0 flex-1 bg-transparent text-right text-[9px] font-semibold outline-none" aria-label="Floor plan level">{usableLevels.map((level) => <option key={level.id} value={level.id} className="text-slate-900">{level.label || level.name || 'Floor'}</option>)}</select>
                <ChevronDown className="h-3 w-3 opacity-50"/>
              </label>
            </div>
          )}

          <div className="flex items-center gap-1.5 px-2.5 pt-2">
            <button type="button" disabled={!activeRoom} onClick={() => { setShowCameraSettings((value) => !value); setShowVisibility(false); }} aria-expanded={showCameraSettings} className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[9px] font-bold transition disabled:opacity-40 ${showCameraSettings ? 'border-[#ff914d] bg-[#ff914d] text-white' : panelField}`}><Camera className="h-3.5 w-3.5"/> Camera</button>
            <button type="button" disabled={!activeRoom} onClick={() => { setShowVisibility((value) => !value); setShowCameraSettings(false); }} aria-expanded={showVisibility} className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[9px] font-bold transition disabled:opacity-40 ${showVisibility ? 'border-[#ff914d] bg-[#ff914d] text-white' : panelField}`}><Eye className="h-3.5 w-3.5"/> Show / Hide</button>
          </div>

          {showCameraSettings && renderCameraSettings()}
          {showVisibility && renderVisibilitySettings()}

          <div className="px-2.5 pt-2">
            <div className={`relative h-[220px] overflow-hidden rounded-lg border ${isDarkMode ? 'border-slate-700 bg-[#080f1b]' : 'border-slate-200 bg-slate-50'}`}>
              {view === '3d' ? (
                <div className="absolute inset-0" onDoubleClick={() => selectRoom(activeRoom, true)} title="Double-click to enter this room">
                  <RoomMini3DPreview
                    room={activeRoom}
                    cameraPose={cameraPose}
                    materialState={roomMaterialState}
                    isDarkMode={isDarkMode}
                    interactive={Boolean(activeRoom && !cameraSettings.locked && (isWalking || isRoomFocusEditing) && (!cameraRotationLocked || !cameraMovementLocked))}
                    onOrbitCamera={handleMiniPreviewOrbit}
                    onPanCamera={!isWalking && !cameraMovementLocked ? handleMiniPreviewPan : undefined}
                    onZoomCamera={!isWalking && !cameraMovementLocked ? handleMiniPreviewZoom : undefined}
                  />
                </div>
              ) : (
                <svg ref={svgRef} viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} className={`block h-full w-full select-none ${canDragCameraMarker ? 'cursor-crosshair' : 'cursor-pointer'}`} style={{ touchAction: 'none' }} role="img" aria-label="Floor plan with selectable rooms and camera direction" onPointerMove={handleMapPointerMove} onPointerUp={endMapCameraDrag} onPointerCancel={endMapCameraDrag} onLostPointerCapture={endMapCameraDrag}>
                  <defs>
                    <pattern id="hci-room-workspace-grid" width="14" height="14" patternUnits="userSpaceOnUse"><path d="M14 0H0V14" fill="none" stroke={isDarkMode ? '#25334a' : '#dbe3ee'} strokeWidth="0.6"/></pattern>
                  </defs>
                  <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill="url(#hci-room-workspace-grid)"/>
                  {!floorRooms.length && <text x={MAP_WIDTH / 2} y={MAP_HEIGHT / 2} textAnchor="middle" fill={isDarkMode ? '#94a3b8' : '#64748b'} fontSize="9">'No rooms detected on this floor'</text>}
                  {mapTransform && floorRooms.map((room) => {
                    const selected = String(room.id) === activeRoomIdValue;
                    const path = polygonPath(room, mapTransform);
                    const centerWorld = centroid(room?.boundary?.outer || []);
                    const center = centerWorld && mapTransform.project(centerWorld);
                    if (!path) return null;
                    return (
                      <g key={`map-room-${room.id}`}>
                        <path
                          d={path}
                          fill={selected ? '#ff914d' : '#60a5fa'}
                          fillOpacity={selected ? 0.27 : 0.09}
                          fillRule="evenodd"
                          stroke={selected ? '#ff914d' : (isDarkMode ? '#94a3b8' : '#64748b')}
                          strokeWidth={selected ? 2.2 : 1}
                          className="cursor-pointer transition-colors"
                          onClick={(event) => scheduleRoomSelection(room, event)}
                          onDoubleClick={(event) => { event.stopPropagation(); enterRoomFromMap(room); }}
                        ><title>{roomLabel(room, roomProperties)} · double-click to enter</title></path>
                        {center && <text x={center.x} y={center.y} textAnchor="middle" dominantBaseline="middle" fontSize="8.5" fontWeight={selected ? 800 : 600} fill={selected ? (isDarkMode ? '#fed7aa' : '#9a3412') : (isDarkMode ? '#dbeafe' : '#1e3a8a')} pointerEvents="none">{roomLabel(room, roomProperties).slice(0, 21)}</text>}
                      </g>
                    );
                  })}
                  {frustumPoints?.length === 3 && <polygon points={frustumPoints.map((point) => `${point.x},${point.y}`).join(' ')} fill="#38bdf8" fillOpacity="0.18" stroke="#38bdf8" strokeOpacity="0.9" strokeWidth="1.1" pointerEvents="none"/>}
                  {cameraPoint && (
                    <g>
                      {directionHandle && <line x1={cameraPoint.x} y1={cameraPoint.y} x2={directionHandle.x} y2={directionHandle.y} stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="3 2" pointerEvents="none"/>}
                      <circle cx={cameraPoint.x} cy={cameraPoint.y} r="10" fill="#0ea5e9" fillOpacity="0.2" pointerEvents="none"/>
                      <g transform={`translate(${cameraPoint.x} ${cameraPoint.y}) rotate(${Math.atan2(-(Number(cameraPose?.look?.[2]) - Number(cameraPose?.eye?.[2])), Number(cameraPose?.look?.[0]) - Number(cameraPose?.eye?.[0])) * 180 / Math.PI})`} onPointerDown={(event) => beginMapCameraDrag(event, 'move')} className={canDragCameraMarker ? 'cursor-grab active:cursor-grabbing' : ''}>
                        <path d="M 9 0 L -6 -6 L -4 0 L -6 6 Z" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1.2"/><circle r="3.2" fill="#f8fafc" stroke="#0284c7" strokeWidth="1"/><circle r="12" fill="transparent"/>
                      </g>
                      {directionHandle && <g onPointerDown={(event) => beginMapCameraDrag(event, 'rotate')} className={canDragCameraMarker ? 'cursor-crosshair' : ''}><circle cx={directionHandle.x} cy={directionHandle.y} r="5.5" fill="#ff914d" stroke="#fff7ed" strokeWidth="1.2"/><circle cx={directionHandle.x} cy={directionHandle.y} r="10" fill="transparent"/></g>}
                    </g>
                  )}
                </svg>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 px-2.5 pt-2">
            <div className={`min-w-0 truncate text-[8px] ${panelMuted}`}>
              {view === 'floor-plan'
                ? canDragCameraMarker ? 'Drag the blue marker to reposition · drag orange handle to aim' : isWalking ? 'Select another room to continue Walk there' : 'Select a room · double-click to enter Walk'
                : isWalking ? 'Drag to look around · WASD moves inside this room' : 'Drag to orbit · Shift/right drag to pan · scroll to zoom'}
            </div>
            {activeRoom && <span className={`shrink-0 rounded-md px-1.5 py-1 text-[8px] font-bold ${isWalking ? 'bg-emerald-500/15 text-emerald-400' : 'bg-sky-500/15 text-sky-400'}`}>{isWalking ? 'WALK' : isRoomFocusEditing ? `${Math.round(cameraHeading)}°` : 'ROOM'}</span>}
          </div>

          <div className="flex items-center gap-1.5 px-2.5 pb-2.5 pt-2">
            {!isWalking ? (
              <button type="button" onClick={enterActiveRoom} disabled={!activeRoom} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#ff914d] px-2.5 py-2 text-[9px] font-extrabold text-white transition hover:bg-[#f47e36] disabled:opacity-40"><Footprints className="h-3.5 w-3.5"/> Enter room</button>
            ) : (
              <button type="button" onClick={returnToRoomEdit} disabled={!activeRoom} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#ff914d] px-2.5 py-2 text-[9px] font-extrabold text-white transition hover:bg-[#f47e36] disabled:opacity-40"><DoorOpen className="h-3.5 w-3.5"/> Room edit</button>
            )}
            <button type="button" onClick={() => onFitRoom?.()} disabled={!activeRoom || isWalking} className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-2 text-[9px] font-bold disabled:opacity-40 ${panelField}`}><RotateCcw className="h-3.5 w-3.5"/> Reset view</button>
          </div>
        </>
      )}
    </section>
  );
};

export default RoomWorkspaceNavigator;
