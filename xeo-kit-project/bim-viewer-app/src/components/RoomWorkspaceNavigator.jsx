import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ChevronDown, DoorOpen, Footprints, List, Search, Settings2, MousePointerClick, LocateFixed, Lock, Layers3, Map, Maximize2, Minimize2, Move, Scan, Unlock, } from 'lucide-react';
import { createRoomMapTransform, getCameraFrustumMapPoints, getCameraMapDirection, getCameraMapHeadingDegrees, } from '../engine/roomWorkspaceMap.mjs';
import { API_BASE_URL } from '../engine/utils/constants';
import { RoomMini3DPreview } from './RoomMini3DPreview';
import { RoomVisibilityControls } from './RoomVisibilityControls';
import { loadCanonicalIfcFloorPlanPreview } from '../utils/ifcFloorPlanPreview';
import { buildIfcFloorMapModel, getIfcPlanForLevel } from '../utils/ifcSketchPlan.mjs';
import { normalizeRoomEditCameraSettings, ROOM_CAMERA_CORNERS } from '../engine/roomEditCamera.mjs';
import { dispatchCameraCommand } from '../engine/cameraCommandBus.mjs';
import '../engine/installRoomVisibilityGuard.mjs';
import { getRoomMaterialPreviewSnapshot, subscribeRoomMaterialPreview } from '../engine/roomMaterialPreviewStore.mjs';
const WIDTH = 280;
const HEIGHT = 176;
const roomLabel = (room, properties = {}) => (room?.label
    || room?.name
    || properties?.[room?.id]?.name
    || room?.semanticSpace?.name
    || 'Room');
const toPath = (ring, transform) => {
    if (!Array.isArray(ring) || ring.length < 3 || !transform)
        return '';
    const points = ring.map((point) => transform.project(point)).filter(Boolean);
    if (points.length < 3)
        return '';
    return `M ${points.map((point) => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' L ')} Z`;
};
const polygonPath = (room, transform) => [
    toPath(room?.boundary?.outer, transform),
    ...(Array.isArray(room?.boundary?.holes) ? room.boundary.holes.map((hole) => toPath(hole, transform)) : []),
].filter(Boolean).join(' ');
const centroid = (ring = []) => {
    if (!Array.isArray(ring) || ring.length < 3)
        return null;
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
export const RoomWorkspaceNavigator = ({ rooms = [], levels = [], activeRoom = null, activeRoomId = null, jobId = null, expectedSourceSha256 = null, roomProperties = {}, getCameraPose, getOrbitLocked, onMoveCamera, onRotateCamera, onOrbitCamera, onSetOrbitLock, onSelectRoom, onWalk, onOpenFloorPlan, isWalking = false, isPlanView = false, isRoomFocusEditing = false, isRightPanelOpen = true, isFocusLayout = false, onToggleFocusLayout, roomVisibilityMode = 'room-cutaway', onRoomVisibilityModeChange, roomPickMode = false, onRoomPickModeChange, isDarkMode = true, }) => {
    const [view, setView] = useState('3d');
    const [collapsed, setCollapsed] = useState(false);
    const [showRooms, setShowRooms] = useState(false);
    const [showViewOptions, setShowViewOptions] = useState(false);
    const [roomSearch, setRoomSearch] = useState('');
    const [selectedLevelId, setSelectedLevelId] = useState(activeRoom?.levelId || '');
    const [cameraPose, setCameraPose] = useState(null);
    const [floorPlanState, setFloorPlanState] = useState({ status: 'idle', plan: null, error: '' });
    const [dragMode, setDragMode] = useState(null);
    const [orbitLocked, setOrbitLocked] = useState(false);
    const [showCameraSettings, setShowCameraSettings] = useState(false);
    const [roomMaterialState, setRoomMaterialState] = useState(() => getRoomMaterialPreviewSnapshot());
    const [cameraSettings, setCameraSettings] = useState(() => normalizeRoomEditCameraSettings());
    const cameraSettingsRef = useRef(cameraSettings);
    const miniOrbitRef = useRef({ timer: null });
    const svgRef = useRef(null);
    const dragModeRef = useRef(null);
    const activeRoomIdValue = String(activeRoomId || activeRoom?.id || '');
    useEffect(() => subscribeRoomMaterialPreview(setRoomMaterialState), []);
    useEffect(() => {
        setSelectedLevelId(activeRoom?.levelId || '');
        const nextSettings = normalizeRoomEditCameraSettings(activeRoom?.cameraSettings || activeRoom?.__hciCameraSettings || {});
        setCameraSettings(nextSettings);
        cameraSettingsRef.current = nextSettings;
    }, [activeRoom?.id, activeRoom?.levelId]);
    useEffect(() => {
        if (!isRoomFocusEditing || isWalking || isPlanView)
            setShowCameraSettings(false);
    }, [isRoomFocusEditing, isWalking, isPlanView, activeRoomIdValue]);
    useEffect(() => {
        if (!jobId) {
            setFloorPlanState({ status: 'unavailable', plan: null, error: 'The active IFC is unavailable.' });
            return undefined;
        }
        let cancelled = false;
        const controller = new AbortController();
        setFloorPlanState({ status: 'loading', plan: null, error: '' });
        loadCanonicalIfcFloorPlanPreview({
            jobId,
            apiBaseUrl: API_BASE_URL,
            expectedSourceSha256,
            signal: controller.signal,
        }).then((plan) => {
            if (!cancelled)
                setFloorPlanState({ status: 'ready', plan, error: '' });
        }).catch((error) => {
            if (cancelled || error?.name === 'AbortError')
                return;
            setFloorPlanState({ status: 'error', plan: null, error: error?.message || 'Could not load the IFC floor plan.' });
        });
        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [jobId, expectedSourceSha256]);
    useEffect(() => {
        const updatePose = () => {
            try {
                const pose = getCameraPose?.();
                if (pose?.eye && pose?.look) {
                    setCameraPose((previous) => {
                        if (!previous)
                            return pose;
                        const moved = [...pose.eye, ...pose.look].some((value, index) => Math.abs(Number(value) - Number([...previous.eye, ...previous.look][index])) > 0.002);
                        return moved || pose.projection !== previous.projection || pose.fov !== previous.fov ? pose : previous;
                    });
                }
                const locked = getOrbitLocked?.();
                if (typeof locked === 'boolean')
                    setOrbitLocked(locked);
            }
            catch (error) {
                return undefined;
            }
            return undefined;
        };
        updatePose();
        const timer = window.setInterval(updatePose, 140);
        return () => window.clearInterval(timer);
    }, [getCameraPose, getOrbitLocked, activeRoomIdValue]);
    const usableLevels = useMemo(() => levels.filter((level) => (level?.id && rooms.some((room) => String(room.levelId) === String(level.id)))), [levels, rooms]);
    const resolvedLevelId = selectedLevelId
        || activeRoom?.levelId
        || usableLevels[0]?.id
        || '';
    const floorRooms = useMemo(() => rooms.filter((room) => (!resolvedLevelId || String(room.levelId) === String(resolvedLevelId))), [rooms, resolvedLevelId]);
    const filteredFloorRooms = useMemo(() => {
        const query = roomSearch.trim().toLowerCase();
        if (!query)
            return floorRooms;
        return floorRooms.filter((room) => roomLabel(room, roomProperties).toLowerCase().includes(query));
    }, [floorRooms, roomSearch, roomProperties]);
    const selectedPlan = useMemo(() => getIfcPlanForLevel(floorPlanState.plan, levels, resolvedLevelId), [floorPlanState.plan, levels, resolvedLevelId]);
    const floorMapGeometry = useMemo(() => buildIfcFloorMapModel(selectedPlan, WIDTH, HEIGHT, 12), [selectedPlan]);
    const mapWorldPoints = useMemo(() => [
        ...floorRooms.flatMap((room) => [
            ...(room?.boundary?.outer || []),
            ...(room?.boundary?.holes || []).flat(),
        ]),
        ...floorMapGeometry.walls.flatMap((item) => (item.paths || []).flatMap((path) => path.points || [])),
        ...floorMapGeometry.slabs.flatMap((item) => (item.paths || []).flatMap((path) => path.points || [])),
    ], [floorRooms, floorMapGeometry]);
    const mapTransform = useMemo(() => createRoomMapTransform(floorRooms, WIDTH, HEIGHT, 18, mapWorldPoints, view === 'rooms' ? 0.48 : 0.20), [floorRooms, mapWorldPoints, view]);
    const cameraEyePoint = cameraPose?.eye
        ? { x: Number(cameraPose.eye[0]), z: Number(cameraPose.eye[2]) }
        : null;
    const cameraPoint = cameraEyePoint && mapTransform?.project(cameraEyePoint);
    const frustumPoints = view !== '3d'
        ? getCameraFrustumMapPoints(cameraPose, mapTransform, 3.6, Math.PI / 7)
        : null;
    const mapShell = isDarkMode
        ? 'border-slate-700/80 bg-[#0b1423]/95 text-slate-100 shadow-black/35'
        : 'border-slate-200 bg-white/96 text-slate-800 shadow-slate-900/15';
    const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
    const cameraDirection = getCameraMapDirection(cameraPose);
    const cameraHeading = getCameraMapHeadingDegrees(cameraPose);
    const canDragCameraMarker = Boolean(activeRoom && isRoomFocusEditing && !isWalking && !isPlanView && cameraPose && !cameraSettings.locked);
    const directionHandleWorld = cameraPose?.eye && cameraDirection
        ? {
            x: Number(cameraPose.eye[0]) + cameraDirection.x * 1.25,
            z: Number(cameraPose.eye[2]) + cameraDirection.z * 1.25,
        }
        : null;
    const directionHandle = directionHandleWorld && mapTransform?.project(directionHandleWorld);
    const eventToPlanPoint = (event) => {
        const svg = svgRef.current;
        if (!svg || !mapTransform)
            return null;
        const rect = svg.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0))
            return null;
        const point = {
            x: ((event.clientX - rect.left) / rect.width) * WIDTH,
            y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
        };
        return mapTransform.unproject(point);
    };
    const beginDrag = (event, mode) => {
        if (view === '3d' || !canDragCameraMarker)
            return;
        event.preventDefault();
        event.stopPropagation();
        dragModeRef.current = mode;
        setDragMode(mode);
        try {
            svgRef.current?.setPointerCapture(event.pointerId);
        }
        catch (error) { }
    };
    const handlePointerMove = (event) => {
        const mode = dragModeRef.current;
        if (!mode)
            return;
        const world = eventToPlanPoint(event);
        if (!world)
            return;
        if (mode === 'move') {
            onMoveCamera?.(world);
        }
        else if (mode === 'rotate' && cameraPose?.eye) {
            const heading = Math.atan2(world.z - Number(cameraPose.eye[2]), world.x - Number(cameraPose.eye[0]));
            onRotateCamera?.(heading);
        }
    };
    const endDrag = (event) => {
        dragModeRef.current = null;
        setDragMode(null);
        try {
            if (svgRef.current?.hasPointerCapture?.(event.pointerId))
                svgRef.current.releasePointerCapture(event.pointerId);
        }
        catch (error) { }
    };
    const applyCameraSettings = (nextSettings = cameraSettings, duration = 0.72, options = {}) => {
        if (!activeRoom?.id)
            return false;
        const normalized = normalizeRoomEditCameraSettings(nextSettings);
        const roomWithSettings = {
            ...activeRoom,
            cameraSettings: normalized,
            __hciCameraSettings: normalized,
        };
        setCameraSettings(normalized);
        cameraSettingsRef.current = normalized;
        return dispatchCameraCommand({
            type: 'room-edit-settings',
            roomId: activeRoom.id,
            room: roomWithSettings,
            settings: normalized,
            duration,
            lockOnly: options.lockOnly === true,
        });
    };
    const handleMiniPreviewOrbit = (delta = {}) => {
        if (!isRoomFocusEditing || cameraSettingsRef.current.locked)
            return;
        const deltaX = Number(delta.deltaX) || 0;
        const deltaY = Number(delta.deltaY) || 0;
        const current = cameraSettingsRef.current;
        const next = normalizeRoomEditCameraSettings({
            ...current,
            corner: 'custom',
            headingDegrees: current.headingDegrees + deltaX * 0.458,
            pitchDegrees: current.pitchDegrees - deltaY * 0.344,
        });
        cameraSettingsRef.current = next;
        setCameraSettings(next);
        const pending = miniOrbitRef.current;
        if (pending.timer)
            window.clearTimeout(pending.timer);
        pending.timer = window.setTimeout(() => {
            pending.timer = null;
            applyCameraSettings(cameraSettingsRef.current, 0.36);
        }, 180);
    };
    useEffect(() => () => {
        if (miniOrbitRef.current.timer)
            window.clearTimeout(miniOrbitRef.current.timer);
    }, []);
    const chooseRoom = (room) => {
        if (!room?.id)
            return;
        setView('rooms');
        setShowRooms(false);
        setShowCameraSettings(false);
        setRoomSearch('');
        const settings = normalizeRoomEditCameraSettings({ ...cameraSettingsRef.current, ...(room.cameraSettings || {}), locked: false });
        onSelectRoom?.({ ...room, cameraSettings: settings, __hciCameraSettings: settings }, { cameraMode: 'focus' });
    };
    const updateCameraSetting = (key, value) => {
        const next = normalizeRoomEditCameraSettings({ ...cameraSettingsRef.current, [key]: value });
        cameraSettingsRef.current = next;
        setCameraSettings(next);
    };
    return (<section className={`absolute top-[68px] z-[75] flex max-h-[calc(100vh-108px)] flex-col overflow-hidden rounded-xl border shadow-2xl backdrop-blur-xl transition-all duration-200 ${isRightPanelOpen ? 'right-[332px]' : 'right-3'} ${collapsed ? 'w-[44px]' : 'w-[304px]'} ${mapShell}`} aria-label="Room camera and floor map navigator">
      {collapsed ? (<button type="button" onClick={() => setCollapsed(false)} className="flex h-11 w-11 items-center justify-center text-[#ff914d] hover:bg-white/5" aria-label="Expand room navigator" title="Open camera and floor map">
          <Map className="h-5 w-5"/>
        </button>) : (<>
          <header className="flex items-center justify-between gap-2 border-b border-slate-700/50 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#ff914d]/15 text-[#ff914d]">
                {view === '3d' ? <Camera className="h-3.5 w-3.5"/> : <Map className="h-3.5 w-3.5"/>}
              </span>
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold tracking-wide">CAMERA & FLOOR PLAN</div>
                <div className={`truncate text-[9px] ${muted}`}>{activeRoom ? `${roomLabel(activeRoom, roomProperties)} · ${rooms.length} rooms` : `Select a room · ${rooms.length} rooms`}</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => { setShowRooms((value) => !value); setShowViewOptions(false); }} aria-expanded={showRooms} aria-label="Browse rooms" title="Browse rooms" className={`rounded-md p-1.5 ${showRooms ? 'bg-[#ff914d]/15 text-[#ff914d]' : `${muted} hover:bg-white/10`}`}>
                <List className="h-3.5 w-3.5"/>
              </button>
              <button type="button" onClick={onToggleFocusLayout} className={`rounded-md p-1.5 ${isFocusLayout ? 'bg-[#ff914d]/15 text-[#ff914d]' : `${muted} hover:bg-white/10`}`} title={isFocusLayout ? 'Restore editor panels' : 'Expand canvas and hide side panels'} aria-label={isFocusLayout ? 'Restore editor panels' : 'Enter focus layout'} aria-pressed={isFocusLayout}>
                {isFocusLayout ? <Minimize2 className="h-3.5 w-3.5"/> : <Maximize2 className="h-3.5 w-3.5"/>}
              </button>
              <button type="button" onClick={() => setCollapsed(true)} className={`rounded-md p-1.5 ${muted} hover:bg-white/10`} title="Minimize navigator" aria-label="Minimize navigator">
                <ChevronDown className="h-3.5 w-3.5"/>
              </button>
            </div>
          </header>

          {showRooms && (<div className={`mx-2.5 mt-2 rounded-lg border p-2 ${isDarkMode ? 'border-slate-700 bg-slate-950/90' : 'border-slate-200 bg-slate-50'}`}>
              <label className={`flex items-center gap-2 rounded-md border px-2 py-1.5 ${isDarkMode ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}>
                <Search className="h-3 w-3 shrink-0 opacity-60"/>
                <input value={roomSearch} onChange={(event) => setRoomSearch(event.target.value)} placeholder="Find a room…" aria-label="Search rooms" className="min-w-0 flex-1 bg-transparent text-[9px] outline-none placeholder:text-slate-500"/>
                <span className={`text-[8px] tabular-nums ${muted}`}>{filteredFloorRooms.length}</span>
              </label>
              <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto">
                {filteredFloorRooms.length ? filteredFloorRooms.map((room) => {
                    const selected = String(room.id) === activeRoomIdValue;
                    return (<button key={room.id} type="button" onClick={() => chooseRoom(room)} className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[9px] font-semibold transition ${selected ? 'bg-[#ff914d]/15 text-[#ff914d]' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`}>
                      <span className="min-w-0 truncate">{roomLabel(room, roomProperties)}</span>
                      <span className="shrink-0 text-[8px] opacity-65">{Number(room.areaM2 || 0) > 0 ? `${Number(room.areaM2).toFixed(1)} m²` : ''}</span>
                    </button>);
                }) : <p className={`px-2 py-3 text-center text-[9px] ${muted}`}>No rooms match your search.</p>}
              </div>
            </div>)}

          <div className={`mx-2.5 mt-2 grid grid-cols-3 gap-1 rounded-xl border p-1 ${isDarkMode ? 'border-slate-700 bg-slate-950/65' : 'border-slate-200 bg-slate-100'}`} role="tablist" aria-label="Room navigator preview">
            <button type="button" role="tab" onClick={() => setView('3d')} disabled={!activeRoom} aria-selected={view === '3d'} title="Show a miniature 3D room shell" className={`flex h-8 items-center justify-center gap-1 rounded-lg px-1.5 text-[9px] font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${view === '3d' ? 'bg-[#ff914d] text-white shadow-sm' : isDarkMode ? 'text-slate-300 hover:bg-white/5' : 'text-slate-600 hover:bg-white'}`}>
              <Camera className="h-3 w-3"/> 3D
            </button>
            <button type="button" role="tab" onClick={() => setView('rooms')} aria-selected={view === 'rooms'} title="Browse and select rooms on the floor map" className={`flex h-8 items-center justify-center gap-1 rounded-lg px-1.5 text-[9px] font-bold transition ${view === 'rooms' ? 'bg-[#ff914d] text-white shadow-sm' : isDarkMode ? 'text-slate-300 hover:bg-white/5' : 'text-slate-600 hover:bg-white'}`}>
              <DoorOpen className="h-3 w-3"/> Rooms
            </button>
            <button type="button" role="tab" onClick={() => setView('drawing')} aria-selected={view === 'drawing'} title="Show the source IFC drawing and wall linework" className={`flex h-8 items-center justify-center gap-1 rounded-lg px-1.5 text-[9px] font-bold transition ${view === 'drawing' ? 'bg-[#ff914d] text-white shadow-sm' : isDarkMode ? 'text-slate-300 hover:bg-white/5' : 'text-slate-600 hover:bg-white'}`}>
              <Scan className="h-3 w-3"/> Drawing
            </button>
          </div>

          {usableLevels.length > 1 && (<div className="px-2.5 pt-2">
              <label className={`flex items-center gap-2 rounded-lg border px-2 py-1 ${isDarkMode ? 'border-slate-700 bg-slate-950/70' : 'border-slate-200 bg-slate-50'}`}>
                <LayersIcon />
                <select value={resolvedLevelId} onChange={(event) => setSelectedLevelId(event.target.value)} className="w-full bg-transparent text-[9px] outline-none" aria-label="Navigator floor level">
                  {usableLevels.map((level) => <option key={level.id} value={level.id} className="text-slate-900">{level.label || level.name || 'Floor'}</option>)}
                </select>
                <ChevronDown className="h-3 w-3 opacity-50"/>
              </label>
            </div>)}

          <div className="flex items-center gap-1.5 px-2.5 pt-2">
            <button type="button" onClick={() => { setShowViewOptions((value) => !value); setShowCameraSettings(false); setShowRooms(false); }} aria-expanded={showViewOptions} className={`inline-flex flex-1 items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-[8px] font-bold ${isDarkMode ? 'border-slate-700 bg-slate-900/70 text-slate-300' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
              <span className="inline-flex min-w-0 items-center gap-1.5"><Settings2 className="h-3 w-3 text-[#ff914d]"/> <span>View context</span><span className="truncate opacity-60">· {({ 'room-cutaway': 'Cutaway', 'room-only': 'Room', 'ghost-surroundings': 'Context', 'full-building': 'Building' })[roomVisibilityMode] || 'Room'}</span></span>
              <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${showViewOptions ? 'rotate-180' : ''}`}/>
            </button>
            {isRoomFocusEditing && activeRoom && (<button type="button" onClick={() => { setShowCameraSettings((value) => !value); setShowViewOptions(false); setShowRooms(false); }} aria-expanded={showCameraSettings} aria-pressed={showCameraSettings} className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[8px] font-bold ${showCameraSettings ? 'border-[#ff914d] bg-[#ff914d] text-white' : isDarkMode ? 'border-slate-700 text-slate-300 hover:border-[#ff914d]/50' : 'border-slate-200 text-slate-600'}`} title="Configure room edit camera"><Camera className="h-3 w-3"/> Camera</button>)}
            <button type="button" onClick={() => onRoomPickModeChange?.(!roomPickMode)} aria-pressed={roomPickMode} aria-label={roomPickMode ? 'Stop picking rooms' : 'Pick a room in the model'} className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[8px] font-bold ${roomPickMode ? 'border-[#ff914d] bg-[#ff914d] text-white' : isDarkMode ? 'border-slate-700 text-slate-300 hover:border-[#ff914d]/50' : 'border-slate-200 text-slate-600'}`} title="Pick a room directly in the 3D model">
              <MousePointerClick className="h-3 w-3"/> {roomPickMode ? 'Stop picking' : 'Pick room'}
            </button>
          </div>
          {showViewOptions && (<div className="px-2.5 pt-2">
              <RoomVisibilityControls mode={roomVisibilityMode} onChange={onRoomVisibilityModeChange} compact isDarkMode={isDarkMode}/>
            </div>)}

          {showCameraSettings && activeRoom && isRoomFocusEditing && !isWalking && !isPlanView && (<div className={`mx-2.5 mt-2 max-h-64 space-y-2 overflow-y-auto rounded-lg border p-2.5 ${isDarkMode ? 'border-slate-700 bg-slate-950/90' : 'border-slate-200 bg-slate-50'}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-[9px] font-extrabold tracking-wide">ROOM EDIT CAMERA</div>
                <button type="button" onClick={() => applyCameraSettings({ ...cameraSettings, heightCm: 220, pitchDegrees: 30, fov: 'auto', corner: 'front-right', headingDegrees: 45, locked: false })} className={`text-[8px] font-bold ${muted} hover:text-[#ff914d]`}>Reset smart view</button>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {ROOM_CAMERA_CORNERS.map((corner) => {
                    const heading = ({ 'front-right': 45, 'front-left': 135, 'back-left': 225, 'back-right': 315 })[corner];
                    const selected = Math.abs((((cameraSettings.headingDegrees - heading) % 360) + 540) % 360 - 180) < 2;
                    const label = corner.replace('-', ' ');
                    return (<button key={corner} type="button" onClick={() => applyCameraSettings({ ...cameraSettings, corner, headingDegrees: heading }, 0.42)} aria-pressed={selected} className={`rounded-md border px-2 py-1.5 text-[8px] font-bold capitalize ${selected ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : isDarkMode ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 text-slate-600'}`}>{label}</button>);
                })}
              </div>
              <label className="block space-y-1">
                <span className={`flex items-center justify-between text-[8px] ${muted}`}><span>Camera height</span><strong className="text-[#ff914d]">{cameraSettings.heightCm} cm</strong></span>
                <input type="range" min="160" max="280" step="5" value={cameraSettings.heightCm} onChange={(event) => updateCameraSetting('heightCm', Number(event.target.value))} className="w-full accent-[#ff914d]"/>
                <span className={`flex justify-between text-[7px] ${muted}`}><span>160 cm</span><span>280 cm</span></span>
              </label>
              <label className="block space-y-1">
                <span className={`flex items-center justify-between text-[8px] ${muted}`}><span>Camera tilt</span><strong className="text-[#ff914d]">{cameraSettings.pitchDegrees}°</strong></span>
                <input type="range" min="10" max="55" step="1" value={cameraSettings.pitchDegrees} onChange={(event) => updateCameraSetting('pitchDegrees', Number(event.target.value))} className="w-full accent-[#ff914d]"/>
                <span className={`flex justify-between text-[7px] ${muted}`}><span>Low angle</span><span>Top-down angle</span></span>
              </label>
              <div className="space-y-1">
                <span className={`flex items-center justify-between text-[8px] ${muted}`}><span>Field of view</span><strong className="text-[#ff914d]">{cameraSettings.fov === 'auto' ? 'Auto fit' : `${cameraSettings.fov}°`}</strong></span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => updateCameraSetting('fov', 'auto')} className={`flex-1 rounded-md border px-2 py-1 text-[8px] font-bold ${cameraSettings.fov === 'auto' ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : isDarkMode ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>Auto fit</button>
                  <button type="button" onClick={() => updateCameraSetting('fov', cameraPose?.fov || 75)} className={`flex-1 rounded-md border px-2 py-1 text-[8px] font-bold ${cameraSettings.fov !== 'auto' ? 'border-[#ff914d] bg-[#ff914d]/15 text-[#ff914d]' : isDarkMode ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>Manual</button>
                </div>
                {cameraSettings.fov !== 'auto' && (<input type="range" min="45" max="90" step="1" value={cameraSettings.fov} onChange={(event) => updateCameraSetting('fov', Number(event.target.value))} className="w-full accent-[#ff914d]"/>)}
              </div>
              <label className="block space-y-1">
                <span className={`flex items-center justify-between text-[8px] ${muted}`}><span>Fine angle / heading</span><strong className="text-[#ff914d]">{Math.round(cameraSettings.headingDegrees)}°</strong></span>
                <input type="range" min="0" max="359" step="1" value={cameraSettings.headingDegrees} onChange={(event) => updateCameraSetting('headingDegrees', Number(event.target.value))} className="w-full accent-[#ff914d]"/>
              </label>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => applyCameraSettings({ ...cameraSettings, locked: !cameraSettings.locked }, 0, { lockOnly: true })} aria-pressed={cameraSettings.locked} className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-[8px] font-bold ${cameraSettings.locked ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-400' : isDarkMode ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 text-slate-600'}`}>{cameraSettings.locked ? <Unlock className="h-3 w-3"/> : <Lock className="h-3 w-3"/>}{cameraSettings.locked ? 'Unlock view' : 'Lock view'}</button>
                <button type="button" onClick={() => applyCameraSettings(cameraSettings)} className="flex-1 rounded-md bg-[#ff914d] px-2 py-1.5 text-[8px] font-extrabold text-white hover:bg-[#f47e36]">Apply camera</button>
              </div>
              <div className={`text-[7px] leading-3 ${muted}`}>Room edit uses an elevated corner camera. Lock view stops camera movement while you select and edit objects. Walkthrough remains a separate first-person mode.</div>
            </div>)}

          <div className="px-2.5 pt-2">
            <div className={`h-[176px] overflow-hidden rounded-lg border ${isDarkMode ? 'border-slate-700 bg-[#080f1b]' : 'border-slate-200 bg-slate-50'}`}>
              {view === '3d' ? (<RoomMini3DPreview room={activeRoom} cameraPose={cameraPose} materialState={roomMaterialState} isDarkMode={isDarkMode} interactive={isRoomFocusEditing && !isWalking && !isPlanView && !cameraSettings.locked} onOrbitCamera={handleMiniPreviewOrbit} onOpenCameraSettings={isRoomFocusEditing && !isWalking && !isPlanView ? () => {
                    setView('3d');
                    setShowCameraSettings(true);
                    setShowViewOptions(false);
                    setShowRooms(false);
                } : null}/>) : (<svg ref={svgRef} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className={`block h-[176px] w-full select-none ${view !== '3d' && canDragCameraMarker ? 'cursor-crosshair' : 'cursor-pointer'}`} style={{ touchAction: 'none' }} role="img" aria-label={view === 'rooms' ? 'Room map with selectable room areas and camera position' : 'IFC floor drawing with camera position'} onPointerMove={handlePointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
                <defs>
                  <pattern id="hci-room-navigator-grid" width="14" height="14" patternUnits="userSpaceOnUse">
                    <path d="M14 0H0V14" fill="none" stroke={isDarkMode ? '#25334a' : '#dbe3ee'} strokeWidth="0.6"/>
                  </pattern>
                </defs>
                <rect width={WIDTH} height={HEIGHT} fill="url(#hci-room-navigator-grid)"/>
                {!rooms.length && !floorMapGeometry.walls.length && !floorMapGeometry.slabs.length && (<text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" fill={isDarkMode ? '#94a3b8' : '#64748b'} fontSize="9">
                    Load room analysis to build the floor map
                  </text>)}
                {!rooms.length && !floorMapGeometry.walls.length && !floorMapGeometry.slabs.length && (<text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" fill={isDarkMode ? '#94a3b8' : '#64748b'} fontSize="9">
                    Load room analysis to build the floor map
                  </text>)}
                {view === 'drawing' && mapTransform && (<g aria-label="IFC wall and slab floor geometry" pointerEvents="none">
                    {floorMapGeometry.slabs.map((item) => (item.paths || []).map((path, index) => (<path key={`slab-${item.id}-${index}`} d={toPath(path.points, mapTransform)} fill={path.closed ? (isDarkMode ? '#94a3b8' : '#cbd5e1') : 'none'} fillOpacity={path.closed ? 0.10 : 0} stroke={isDarkMode ? '#64748b' : '#94a3b8'} strokeOpacity="0.50" strokeWidth="0.65"/>)))}
                    {floorMapGeometry.walls.map((item) => (item.paths || []).map((path, index) => (<path key={`wall-${item.id}-${index}`} d={toPath(path.points, mapTransform)} fill={path.closed ? (isDarkMode ? '#94a3b8' : '#64748b') : 'none'} fillOpacity={path.closed ? 0.82 : 0} stroke={isDarkMode ? '#cbd5e1' : '#334155'} strokeWidth="1.1"/>)))}
                  </g>)}
                {mapTransform && floorRooms.map((room) => {
                    const selected = String(room.id) === activeRoomIdValue;
                    const path = polygonPath(room, mapTransform);
                    const centerWorld = centroid(room?.boundary?.outer || []);
                    const center = centerWorld && mapTransform.project(centerWorld);
                    if (!path)
                        return null;
                    return (<g key={`map-room-${room.id}`}>
                      <path d={path} fill={selected ? '#ff914d' : '#60a5fa'} fillOpacity={selected ? (view === 'rooms' ? 0.30 : 0.035) : (view === 'rooms' ? 0.12 : 0.015)} fillRule="evenodd" stroke={selected ? '#ff914d' : (isDarkMode ? '#94a3b8' : '#64748b')} strokeWidth={selected ? 2 : 1} className="cursor-pointer" onClick={() => chooseRoom(room)}>
                        <title>{roomLabel(room, roomProperties)}</title>
                      </path>
                      {view === 'rooms' && center && (<text x={center.x} y={center.y} textAnchor="middle" dominantBaseline="middle" fontSize="8" fontWeight={selected ? 800 : 600} fill={selected ? '#7c2d12' : (isDarkMode ? '#dbeafe' : '#1e3a8a')} pointerEvents="none">
                          {roomLabel(room, roomProperties).slice(0, 16)}
                        </text>)}
                    </g>);
                })}

                {view !== '3d' && frustumPoints?.length === 3 && (<polygon points={frustumPoints.map((point) => `${point.x},${point.y}`).join(' ')} fill="#38bdf8" fillOpacity="0.20" stroke="#38bdf8" strokeOpacity="0.85" strokeWidth="1.1" pointerEvents="none"/>)}

                {view !== '3d' && cameraPoint && (<g>
                    {directionHandle && (<line x1={cameraPoint.x} y1={cameraPoint.y} x2={directionHandle.x} y2={directionHandle.y} stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="3 2" pointerEvents="none"/>)}
                    <circle cx={cameraPoint.x} cy={cameraPoint.y} r="10" fill="#0ea5e9" fillOpacity="0.20" pointerEvents="none"/>
                    <g transform={`translate(${cameraPoint.x} ${cameraPoint.y}) rotate(${Math.atan2(-(Number(cameraPose?.look?.[2]) - Number(cameraPose?.eye?.[2])), Number(cameraPose?.look?.[0]) - Number(cameraPose?.eye?.[0])) * 180 / Math.PI})`} onPointerDown={(event) => beginDrag(event, 'move')} className={isRoomFocusEditing && !isWalking ? 'cursor-grab active:cursor-grabbing' : ''}>
                      <path d="M 9 0 L -6 -6 L -4 0 L -6 6 Z" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1.2"/>
                      <circle r="3.2" fill="#f8fafc" stroke="#0284c7" strokeWidth="1"/>
                      <circle r="12" fill="transparent"/>
                    </g>
                    {directionHandle && (<g onPointerDown={(event) => beginDrag(event, 'rotate')} className={isRoomFocusEditing && !isWalking ? 'cursor-crosshair' : ''}>
                        <circle cx={directionHandle.x} cy={directionHandle.y} r="5.5" fill="#ff914d" stroke="#fff7ed" strokeWidth="1.2"/>
                        <circle cx={directionHandle.x} cy={directionHandle.y} r="10" fill="transparent"/>
                      </g>)}
                  </g>)}
              </svg>)}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 px-2.5 pt-2">
            <div className={`flex min-w-0 items-center gap-1 text-[8px] ${muted}`}>
              {view !== '3d' ? (canDragCameraMarker ? <><Move className="h-3 w-3 shrink-0 text-sky-400"/> <span className="truncate">Drag blue camera · orange handle aims view</span></> : cameraSettings.locked ? <><Lock className="h-3 w-3 shrink-0 text-emerald-400"/> <span className="truncate">Camera locked · unlock to reposition</span></> : <><MousePointerClick className="h-3 w-3 shrink-0 text-sky-400"/> <span className="truncate">Select a room to enable camera controls</span></>) : (<><Camera className="h-3 w-3 shrink-0 text-sky-400"/> <span className="truncate">Room shell · camera preview</span></>)}
            </div>
            {view !== '3d' && (<span className={`shrink-0 rounded px-1.5 py-0.5 text-[8px] font-bold ${dragMode ? 'bg-sky-500/15 text-sky-400' : isWalking ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-500/15 text-slate-400'}`}>
                {dragMode === 'move' ? 'MOVING' : dragMode === 'rotate' ? 'AIMING' : isWalking ? 'WALK' : `${Math.round(cameraHeading)}°`}
              </span>)}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5 pt-2">
            <button type="button" onClick={() => applyCameraSettings({ ...cameraSettings, locked: false }, 0.72)} disabled={!activeRoom} className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#ff914d] px-2 py-1.5 text-[9px] font-bold text-white hover:bg-[#f47e36] disabled:opacity-40">
              <LocateFixed className="h-3 w-3"/> Room edit
            </button>
            <button type="button" onClick={onOpenFloorPlan} disabled={!activeRoom} className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-bold disabled:opacity-40 ${isDarkMode ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 text-slate-600'}`}>
              <Scan className="h-3 w-3"/> Open plan
            </button>
            <button type="button" onClick={onWalk} disabled={!activeRoom || isWalking || isPlanView} className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-bold disabled:opacity-40 ${isDarkMode ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 text-slate-600'}`}>
              <Footprints className="h-3 w-3"/> Enter room
            </button>
            <button type="button" onClick={() => onSetOrbitLock?.(!orbitLocked)} title="Keep the orbit pivot inside the selected room boundary" aria-pressed={orbitLocked} disabled={!isRoomFocusEditing || isWalking} className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-bold disabled:opacity-40 ${orbitLocked ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' : isDarkMode ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 text-slate-600'}`}>
              {orbitLocked ? <Lock className="h-3 w-3"/> : <Unlock className="h-3 w-3"/>} Bounds
            </button>
          </div>
        </>)}
    </section>);
};
const LayersIcon = () => <Layers3 className="h-3 w-3 shrink-0 opacity-50"/>;
export default RoomWorkspaceNavigator;
