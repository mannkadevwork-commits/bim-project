import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  Footprints,
  List,
  Search,
  Settings2,
  MousePointerClick,
  LocateFixed,
  Lock,
  Layers3,
  Map,
  Maximize2,
  Minimize2,
  Move,
  Scan,
  Unlock,
} from 'lucide-react';
import {
  createRoomMapTransform,
  getCameraFrustumMapPoints,
  getCameraMapDirection,
  getCameraMapHeadingDegrees,
} from '../engine/roomWorkspaceMap.mjs';
import { API_BASE_URL } from '../engine/utils/constants';
import { RoomMini3DPreview } from './RoomMini3DPreview';
import { RoomVisibilityControls } from './RoomVisibilityControls';
import { loadCanonicalIfcFloorPlanPreview } from '../utils/ifcFloorPlanPreview';
import { buildIfcFloorMapModel, getIfcPlanForLevel } from '../utils/ifcSketchPlan.mjs';

const WIDTH = 280;
const HEIGHT = 176;

const roomLabel = (room, properties = {}) => (
  room?.label
  || room?.name
  || properties?.[room?.id]?.name
  || room?.semanticSpace?.name
  || 'Room'
);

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
  jobId = null,
  expectedSourceSha256 = null,
  roomProperties = {},
  getCameraPose,
  getOrbitLocked,
  onMoveCamera,
  onRotateCamera,
  onOrbitCamera,
  onSetOrbitLock,
  onSelectRoom,
  onFitRoom,
  onWalk,
  onOpenFloorPlan,
  isWalking = false,
  isPlanView = false,
  isRoomFocusEditing = false,
  isRightPanelOpen = true,
  isFocusLayout = false,
  onToggleFocusLayout,
  roomVisibilityMode = 'room-cutaway',
  onRoomVisibilityModeChange,
  roomPickMode = false,
  onRoomPickModeChange,
  isDarkMode = true,
}) => {
  const [view, setView] = useState('floor');
  const [collapsed, setCollapsed] = useState(false);
  const [showRooms, setShowRooms] = useState(false);
  const [showViewOptions, setShowViewOptions] = useState(false);
  const [roomSearch, setRoomSearch] = useState('');
  const [selectedLevelId, setSelectedLevelId] = useState(activeRoom?.levelId || '');
  const [cameraPose, setCameraPose] = useState(null);
  const [floorPlanState, setFloorPlanState] = useState({ status: 'idle', plan: null, error: '' });
  const [dragMode, setDragMode] = useState(null);
  const [orbitLocked, setOrbitLocked] = useState(false);
  const svgRef = useRef(null);
  const dragModeRef = useRef(null);
  const activeRoomIdValue = String(activeRoomId || activeRoom?.id || '');

  useEffect(() => {
    setSelectedLevelId(activeRoom?.levelId || '');
  }, [activeRoom?.id, activeRoom?.levelId]);

  useEffect(() => {
    setView(isPlanView ? '3d' : 'floor');
  }, [isPlanView, activeRoomIdValue]);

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
      if (!cancelled) setFloorPlanState({ status: 'ready', plan, error: '' });
    }).catch((error) => {
      if (cancelled || error?.name === 'AbortError') return;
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
            if (!previous) return pose;
            const moved = [...pose.eye, ...pose.look].some((value, index) => Math.abs(Number(value) - Number([...previous.eye, ...previous.look][index])) > 0.002);
            return moved || pose.projection !== previous.projection ? pose : previous;
          });
        }
        const locked = getOrbitLocked?.();
        if (typeof locked === 'boolean') setOrbitLocked(locked);
      } catch (error) {
        // A disposed viewer can briefly be observed while switching projects.
      }
    };
    updatePose();
    const timer = window.setInterval(updatePose, 140);
    return () => window.clearInterval(timer);
  }, [getCameraPose, getOrbitLocked, activeRoomIdValue]);

  const usableLevels = useMemo(() => levels.filter((level) => (
    level?.id && rooms.some((room) => String(room.levelId) === String(level.id))
  )), [levels, rooms]);
  const resolvedLevelId = selectedLevelId
    || activeRoom?.levelId
    || usableLevels[0]?.id
    || '';
  const floorRooms = useMemo(() => rooms.filter((room) => (
    !resolvedLevelId || String(room.levelId) === String(resolvedLevelId)
  )), [rooms, resolvedLevelId]);
  const filteredFloorRooms = useMemo(() => {
    const query = roomSearch.trim().toLowerCase();
    if (!query) return floorRooms;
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
  const mapTransform = useMemo(() => createRoomMapTransform(
    floorRooms,
    WIDTH,
    HEIGHT,
    18,
    mapWorldPoints,
    view === 'floor' ? 0.48 : 0.20,
  ), [floorRooms, mapWorldPoints, view]);
  const cameraEyePoint = cameraPose?.eye
    ? { x: Number(cameraPose.eye[0]), z: Number(cameraPose.eye[2]) }
    : null;
  const cameraPoint = cameraEyePoint && mapTransform?.project(cameraEyePoint);
  const frustumPoints = view === 'floor'
    ? getCameraFrustumMapPoints(cameraPose, mapTransform, 3.6, Math.PI / 7)
    : null;
  const mapShell = isDarkMode
    ? 'border-slate-700/80 bg-[#0b1423]/95 text-slate-100 shadow-black/35'
    : 'border-slate-200 bg-white/96 text-slate-800 shadow-slate-900/15';
  const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const cameraDirection = getCameraMapDirection(cameraPose);
  const cameraHeading = getCameraMapHeadingDegrees(cameraPose);
  const canDragCameraMarker = Boolean(activeRoom && isRoomFocusEditing && !isWalking && !isPlanView && cameraPose);
  const directionHandleWorld = cameraPose?.eye && cameraDirection
    ? {
      x: Number(cameraPose.eye[0]) + cameraDirection.x * 1.25,
      z: Number(cameraPose.eye[2]) + cameraDirection.z * 1.25,
    }
    : null;
  const directionHandle = directionHandleWorld && mapTransform?.project(directionHandleWorld);

  const eventToPlanPoint = (event) => {
    const svg = svgRef.current;
    if (!svg || !mapTransform) return null;
    const rect = svg.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    const point = {
      x: ((event.clientX - rect.left) / rect.width) * WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
    };
    return mapTransform.unproject(point);
  };

  const beginDrag = (event, mode) => {
    if (view !== 'floor' || !canDragCameraMarker) return;
    event.preventDefault();
    event.stopPropagation();
    dragModeRef.current = mode;
    setDragMode(mode);
    try { svgRef.current?.setPointerCapture(event.pointerId); } catch (error) { /* pointer capture may be unavailable */ }
  };

  const handlePointerMove = (event) => {
    const mode = dragModeRef.current;
    if (!mode) return;
    const world = eventToPlanPoint(event);
    if (!world) return;
    if (mode === 'move') {
      onMoveCamera?.(world);
    } else if (mode === 'rotate' && cameraPose?.eye) {
      const heading = Math.atan2(world.z - Number(cameraPose.eye[2]), world.x - Number(cameraPose.eye[0]));
      onRotateCamera?.(heading);
    }
  };

  const endDrag = (event) => {
    dragModeRef.current = null;
    setDragMode(null);
    try {
      if (svgRef.current?.hasPointerCapture?.(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    } catch (error) { /* ignore a pointer already released by the browser */ }
  };

  const chooseRoom = (room) => {
    if (!room?.id) return;
    setView('floor');
    setShowRooms(false);
    setRoomSearch('');
    onSelectRoom?.(room, { cameraMode: 'focus' });
  };

  return (
    <section
      className={`absolute top-[68px] z-[75] flex max-h-[calc(100vh-108px)] flex-col overflow-hidden rounded-xl border shadow-2xl backdrop-blur-xl transition-all duration-200 ${isRightPanelOpen ? 'right-[332px]' : 'right-3'} ${collapsed ? 'w-[44px]' : 'w-[304px]'} ${mapShell}`}
      aria-label="Room camera and floor map navigator"
    >
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="flex h-11 w-11 items-center justify-center text-[#ff914d] hover:bg-white/5"
          aria-label="Expand room navigator"
          title="Open camera and floor map"
        >
          <Map className="h-5 w-5" />
        </button>
      ) : (
        <>
          <header className="flex items-center justify-between gap-2 border-b border-slate-700/50 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#ff914d]/15 text-[#ff914d]">
                {view === '3d' ? <Camera className="h-3.5 w-3.5" /> : <Map className="h-3.5 w-3.5" />}
              </span>
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold tracking-wide">CAMERA & FLOOR PLAN</div>
                <div className={`truncate text-[9px] ${muted}`}>{activeRoom ? `${roomLabel(activeRoom, roomProperties)} · ${rooms.length} rooms` : `Select a room · ${rooms.length} rooms`}</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => { setShowRooms((value) => !value); setShowViewOptions(false); }} aria-expanded={showRooms} aria-label="Browse rooms" title="Browse rooms" className={`rounded-md p-1.5 ${showRooms ? 'bg-[#ff914d]/15 text-[#ff914d]' : `${muted} hover:bg-white/10`}`}>
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onToggleFocusLayout}
                className={`rounded-md p-1.5 ${isFocusLayout ? 'bg-[#ff914d]/15 text-[#ff914d]' : `${muted} hover:bg-white/10`}`}
                title={isFocusLayout ? 'Restore editor panels' : 'Expand canvas and hide side panels'}
                aria-label={isFocusLayout ? 'Restore editor panels' : 'Enter focus layout'}
                aria-pressed={isFocusLayout}
              >
                {isFocusLayout ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              </button>
              <button type="button" onClick={() => setCollapsed(true)} className={`rounded-md p-1.5 ${muted} hover:bg-white/10`} title="Minimize navigator" aria-label="Minimize navigator">
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </header>

          {showRooms && (
            <div className={`mx-2.5 mt-2 rounded-lg border p-2 ${isDarkMode ? 'border-slate-700 bg-slate-950/90' : 'border-slate-200 bg-slate-50'}`}>
              <label className={`flex items-center gap-2 rounded-md border px-2 py-1.5 ${isDarkMode ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}>
                <Search className="h-3 w-3 shrink-0 opacity-60" />
                <input value={roomSearch} onChange={(event) => setRoomSearch(event.target.value)} placeholder="Find a room…" aria-label="Search rooms" className="min-w-0 flex-1 bg-transparent text-[9px] outline-none placeholder:text-slate-500" />
                <span className={`text-[8px] tabular-nums ${muted}`}>{filteredFloorRooms.length}</span>
              </label>
              <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto">
                {filteredFloorRooms.length ? filteredFloorRooms.map((room) => {
                  const selected = String(room.id) === activeRoomIdValue;
                  return (
                    <button key={room.id} type="button" onClick={() => chooseRoom(room)} className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[9px] font-semibold transition ${selected ? 'bg-[#ff914d]/15 text-[#ff914d]' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`}>
                      <span className="min-w-0 truncate">{roomLabel(room, roomProperties)}</span>
                      <span className="shrink-0 text-[8px] opacity-65">{Number(room.areaM2 || 0) > 0 ? `${Number(room.areaM2).toFixed(1)} m²` : ''}</span>
                    </button>
                  );
                }) : <p className={`px-2 py-3 text-center text-[9px] ${muted}`}>No rooms match your search.</p>}
              </div>
            </div>
          )}

          <div className="flex gap-1 px-2.5 pt-2">
            <button type="button" onClick={() => setView('3d')} disabled={!activeRoom} aria-pressed={view === '3d'} title={activeRoom ? 'Preview the selected room in 3D' : 'Select a room to open its 3D preview'} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[9px] font-bold transition ${view === '3d' ? 'bg-[#ff914d] text-white' : isDarkMode ? 'bg-slate-800/70 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'} disabled:cursor-not-allowed disabled:opacity-40`}>
              <Camera className="h-3 w-3" /> 3D view
            </button>
            <button type="button" onClick={() => setView('floor')} aria-pressed={view === 'floor'} className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[9px] font-bold transition ${view === 'floor' ? 'bg-[#ff914d] text-white' : isDarkMode ? 'bg-slate-800/70 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
              <Scan className="h-3 w-3" /> Floor plan
            </button>
          </div>

          {usableLevels.length > 1 && (
            <div className="px-2.5 pt-2">
              <label className={`flex items-center gap-2 rounded-lg border px-2 py-1 ${isDarkMode ? 'border-slate-700 bg-slate-950/70' : 'border-slate-200 bg-slate-50'}`}>
                <LayersIcon />
                <select value={resolvedLevelId} onChange={(event) => setSelectedLevelId(event.target.value)} className="w-full bg-transparent text-[9px] outline-none" aria-label="Navigator floor level">
                  {usableLevels.map((level) => <option key={level.id} value={level.id} className="text-slate-900">{level.label || level.name || 'Floor'}</option>)}
                </select>
                <ChevronDown className="h-3 w-3 opacity-50" />
              </label>
            </div>
          )}

          <div className="flex items-center gap-1.5 px-2.5 pt-2">
            <button type="button" onClick={() => { setShowViewOptions((value) => !value); setShowRooms(false); }} aria-expanded={showViewOptions} className={`inline-flex flex-1 items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-[8px] font-bold ${isDarkMode ? 'border-slate-700 bg-slate-900/70 text-slate-300' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
              <span className="inline-flex min-w-0 items-center gap-1.5"><Settings2 className="h-3 w-3 text-[#ff914d]" /> <span>View context</span><span className="truncate opacity-60">· {({ 'room-cutaway': 'Cutaway', 'room-only': 'Room', 'ghost-surroundings': 'Ghost', 'full-building': 'Building' })[roomVisibilityMode] || 'Room'}</span></span>
              <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${showViewOptions ? 'rotate-180' : ''}`} />
            </button>
            <button type="button" onClick={() => onRoomPickModeChange?.(!roomPickMode)} aria-pressed={roomPickMode} aria-label={roomPickMode ? 'Stop picking rooms' : 'Pick a room in the model'} className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[8px] font-bold ${roomPickMode ? 'border-[#ff914d] bg-[#ff914d] text-white' : isDarkMode ? 'border-slate-700 text-slate-300 hover:border-[#ff914d]/50' : 'border-slate-200 text-slate-600'}`} title="Pick a room directly in the 3D model">
              <MousePointerClick className="h-3 w-3" /> {roomPickMode ? 'Stop picking' : 'Pick room'}
            </button>
          </div>
          {showViewOptions && (
            <div className="px-2.5 pt-2">
              <RoomVisibilityControls mode={roomVisibilityMode} onChange={onRoomVisibilityModeChange} compact isDarkMode={isDarkMode} />
            </div>
          )}

          <div className="px-2.5 pt-2">
            <div className={`h-[176px] overflow-hidden rounded-lg border ${isDarkMode ? 'border-slate-700 bg-[#080f1b]' : 'border-slate-200 bg-slate-50'}`}>
              {view === '3d' ? (
                <RoomMini3DPreview
                  room={activeRoom}
                  cameraPose={cameraPose}
                  isDarkMode={isDarkMode}
                  interactive={isRoomFocusEditing && !isWalking && !isPlanView}
                  onOrbitCamera={onOrbitCamera}
                />
              ) : (
              <svg
                ref={svgRef}
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                className={`block h-[176px] w-full select-none ${view === 'floor' && isRoomFocusEditing && !isWalking ? 'cursor-crosshair' : 'cursor-pointer'}`}
                style={{ touchAction: 'none' }}
                role="img"
                aria-label={view === 'floor' ? 'Floor map with selectable rooms and draggable camera position' : '3D room preview'}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={endDrag}
              >
                <defs>
                  <pattern id="hci-room-navigator-grid" width="14" height="14" patternUnits="userSpaceOnUse">
                    <path d="M14 0H0V14" fill="none" stroke={isDarkMode ? '#25334a' : '#dbe3ee'} strokeWidth="0.6" />
                  </pattern>
                </defs>
                <rect width={WIDTH} height={HEIGHT} fill="url(#hci-room-navigator-grid)" />
                {!rooms.length && !floorMapGeometry.walls.length && !floorMapGeometry.slabs.length && (
                  <text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" fill={isDarkMode ? '#94a3b8' : '#64748b'} fontSize="9">
                    Load room analysis to build the floor map
                  </text>
                )}
                {!rooms.length && !floorMapGeometry.walls.length && !floorMapGeometry.slabs.length && (
                  <text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" fill={isDarkMode ? '#94a3b8' : '#64748b'} fontSize="9">
                    Load room analysis to build the floor map
                  </text>
                )}
                {mapTransform && (
                  <g aria-label="IFC wall and slab floor geometry" pointerEvents="none">
                    {floorMapGeometry.slabs.map((item) => (item.paths || []).map((path, index) => (
                      <path key={`slab-${item.id}-${index}`} d={toPath(path.points, mapTransform)} fill={path.closed ? (isDarkMode ? '#94a3b8' : '#cbd5e1') : 'none'} fillOpacity={path.closed ? 0.10 : 0} stroke={isDarkMode ? '#64748b' : '#94a3b8'} strokeOpacity="0.50" strokeWidth="0.65" />
                    )))}
                    {floorMapGeometry.walls.map((item) => (item.paths || []).map((path, index) => (
                      <path key={`wall-${item.id}-${index}`} d={toPath(path.points, mapTransform)} fill={path.closed ? (isDarkMode ? '#94a3b8' : '#64748b') : 'none'} fillOpacity={path.closed ? 0.82 : 0} stroke={isDarkMode ? '#cbd5e1' : '#334155'} strokeWidth="1.1" />
                    )))}
                  </g>
                )}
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
                        fillOpacity={selected ? (view === 'floor' ? 0.28 : 0.20) : 0.12}
                        fillRule="evenodd"
                        stroke={selected ? '#ff914d' : (isDarkMode ? '#94a3b8' : '#64748b')}
                        strokeWidth={selected ? 2 : 1}
                        className={view === 'floor' ? 'cursor-pointer' : ''}
                        onClick={() => { if (view === 'floor') chooseRoom(room); }}
                      >
                        <title>{roomLabel(room, roomProperties)}</title>
                      </path>
                      {view === 'floor' && center && (
                        <text x={center.x} y={center.y} textAnchor="middle" dominantBaseline="middle" fontSize="8" fontWeight={selected ? 800 : 600} fill={selected ? '#7c2d12' : (isDarkMode ? '#dbeafe' : '#1e3a8a')} pointerEvents="none">
                          {roomLabel(room, roomProperties).slice(0, 16)}
                        </text>
                      )}
                    </g>
                  );
                })}

                {view === 'floor' && frustumPoints?.length === 3 && (
                  <polygon points={frustumPoints.map((point) => `${point.x},${point.y}`).join(' ')} fill="#38bdf8" fillOpacity="0.20" stroke="#38bdf8" strokeOpacity="0.85" strokeWidth="1.1" pointerEvents="none" />
                )}

                {view === 'floor' && cameraPoint && (
                  <g>
                    {directionHandle && (
                      <line x1={cameraPoint.x} y1={cameraPoint.y} x2={directionHandle.x} y2={directionHandle.y} stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="3 2" pointerEvents="none" />
                    )}
                    <circle cx={cameraPoint.x} cy={cameraPoint.y} r="10" fill="#0ea5e9" fillOpacity="0.20" pointerEvents="none" />
                    <g
                      transform={`translate(${cameraPoint.x} ${cameraPoint.y}) rotate(${Math.atan2(-(Number(cameraPose?.look?.[2]) - Number(cameraPose?.eye?.[2])), Number(cameraPose?.look?.[0]) - Number(cameraPose?.eye?.[0])) * 180 / Math.PI})`}
                      onPointerDown={(event) => beginDrag(event, 'move')}
                      className={isRoomFocusEditing && !isWalking ? 'cursor-grab active:cursor-grabbing' : ''}
                    >
                      <path d="M 9 0 L -6 -6 L -4 0 L -6 6 Z" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="1.2" />
                      <circle r="3.2" fill="#f8fafc" stroke="#0284c7" strokeWidth="1" />
                      <circle r="12" fill="transparent" />
                    </g>
                    {directionHandle && (
                      <g
                        onPointerDown={(event) => beginDrag(event, 'rotate')}
                        className={isRoomFocusEditing && !isWalking ? 'cursor-crosshair' : ''}
                      >
                        <circle cx={directionHandle.x} cy={directionHandle.y} r="5.5" fill="#ff914d" stroke="#fff7ed" strokeWidth="1.2" />
                        <circle cx={directionHandle.x} cy={directionHandle.y} r="10" fill="transparent" />
                      </g>
                    )}
                  </g>
                )}
              </svg>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 px-2.5 pt-2">
            <div className={`flex min-w-0 items-center gap-1 text-[8px] ${muted}`}>
              {view === 'floor' ? (
                canDragCameraMarker ? <><Move className="h-3 w-3 shrink-0 text-sky-400" /> <span className="truncate">Drag blue camera · orange handle aims view</span></> : <><MousePointerClick className="h-3 w-3 shrink-0 text-sky-400" /> <span className="truncate">Select a room to enable camera controls</span></>
              ) : (
                <><Camera className="h-3 w-3 shrink-0 text-sky-400" /> <span className="truncate">Room shell · camera preview</span></>
              )}
            </div>
            {view === 'floor' && (
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[8px] font-bold ${dragMode ? 'bg-sky-500/15 text-sky-400' : isWalking ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-500/15 text-slate-400'}`}>
                {dragMode === 'move' ? 'MOVING' : dragMode === 'rotate' ? 'AIMING' : isWalking ? 'WALK' : `${Math.round(cameraHeading)}°`}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5 pt-2">
            {view === 'floor' ? (
              <>
                <button type="button" onClick={() => { setView('3d'); onOpenFloorPlan?.(activeRoom); }} disabled={!activeRoom} className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#ff914d] px-2 py-1.5 text-[9px] font-bold text-white hover:bg-[#f47e36] disabled:opacity-40">
                  <Scan className="h-3 w-3" /> Edit 2D plan
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => { if (isPlanView) setView('floor'); onFitRoom?.(); }} disabled={!activeRoom} className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#ff914d] px-2 py-1.5 text-[9px] font-bold text-white hover:bg-[#f47e36] disabled:opacity-40">
                  <LocateFixed className="h-3 w-3" /> {isPlanView ? 'Return to 3D' : 'Fit room'}
                </button>
                <button type="button" onClick={() => onSetOrbitLock?.(!orbitLocked)} title="Keep the orbit pivot inside the selected room" aria-pressed={orbitLocked} disabled={!isRoomFocusEditing || isWalking} className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-bold disabled:opacity-40 ${orbitLocked ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' : isDarkMode ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 text-slate-600'}`}>
                  {orbitLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />} Bounds {orbitLocked ? 'on' : 'off'}
                </button>
                <button type="button" onClick={onWalk} disabled={!activeRoom || isWalking || isPlanView} className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[9px] font-bold disabled:opacity-40 ${isDarkMode ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 text-slate-600'}`}>
                  <Footprints className="h-3 w-3" /> Walk
                </button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
};

const LayersIcon = () => <Layers3 className="h-3 w-3 shrink-0 opacity-50" />;

export default RoomWorkspaceNavigator;
