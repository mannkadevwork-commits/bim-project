import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Footprints, Loader2, MapPinned, MousePointerClick, Orbit, RefreshCw, Scan, Search, Unlock } from 'lucide-react';
import { API_BASE_URL } from '../engine/utils/constants';
import { loadCanonicalIfcFloorPlanPreview } from '../utils/ifcFloorPlanPreview';
import { buildIfcFloorMapModel, getIfcPlanForLevel, projectIfcFloorMapPoint } from '../utils/ifcSketchPlan.mjs';

const MAP_WIDTH = 304;
const MAP_HEIGHT = 150;

const roomName = (room, roomProperties, index = 0) => (
  room?.name
  || room?.label
  || roomProperties?.[room?.id]?.name
  || roomProperties?.[room?.navigationRoomId]?.name
  || roomProperties?.[room?.sourceRoomId]?.name
  || room?.semanticSpace?.name
  || `Room ${index + 1}`
);

const isTwoDAuthoredRoom = (room) => (
  room?.navigationSource === '2d-authored'
  || room?.source === 'manual'
  || room?.metadata?.authoringMode === 'split-area'
);

const ringPath = (points = []) => {
  if (!Array.isArray(points) || points.length < 3) return '';
  return `M ${points.map((point) => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' L ')} Z`;
};

const getRoomLabelPoint = (points = []) => {
  if (!Array.isArray(points) || points.length < 3) return null;
  let area = 0;
  let x = 0;
  let y = 0;
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    const cross = point.x * next.y - next.x * point.y;
    area += cross;
    x += (point.x + next.x) * cross;
    y += (point.y + next.y) * cross;
  });
  if (Math.abs(area) < 1e-6) return points.reduce((center, point) => ({ x: center.x + point.x / points.length, y: center.y + point.y / points.length }), { x: 0, y: 0 });
  return { x: x / (3 * area), y: y / (3 * area) };
};

const buildRoomMapOverlay = (room, mapModel) => {
  const outer = (room?.boundary?.outer || []).map((point) => projectIfcFloorMapPoint(point, mapModel)).filter(Boolean);
  if (outer.length < 3) return null;
  const holes = (room?.boundary?.holes || []).map((ring) => ring.map((point) => projectIfcFloorMapPoint(point, mapModel)).filter(Boolean)).filter((ring) => ring.length >= 3);
  const path = [ringPath(outer), ...holes.map(ringPath)].filter(Boolean).join(' ');
  return { id: String(room.id), room, path, center: getRoomLabelPoint(outer) };
};

export const RoomMapNavigator = ({
  rooms = [],
  levels = [],
  jobId = null,
  expectedSourceSha256 = null,
  activeRoomId = null,
  roomProperties = {},
  onSelectRoom,
  onPlanRoom,
  roomCameraMode = 'free',
  onRoomCameraModeChange,
  roomPickMode = false,
  onRoomPickModeChange,
  isDarkMode = true,
}) => {
  const [manualLevelId, setManualLevelId] = useState('');
  const [hoveredRoomId, setHoveredRoomId] = useState(null);
  const [roomSearch, setRoomSearch] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [planState, setPlanState] = useState({ status: 'idle', plan: null, error: '' });

  const activeRoom = rooms.find((room) => String(room.id) === String(activeRoomId)) || null;
  const availableLevels = useMemo(() => levels.filter((level) => (
    level?.id && (
      Number.isFinite(Number(level?.elevationY))
      || rooms.some((room) => String(room.levelId) === String(level.id))
    )
  )), [levels, rooms]);
  const selectedLevelId = manualLevelId
    || activeRoom?.levelId
    || availableLevels[0]?.id
    || null;
  const visibleRooms = useMemo(() => rooms.filter((room) => (
    !selectedLevelId || String(room.levelId) === String(selectedLevelId)
  )), [rooms, selectedLevelId]);
  const filteredRooms = useMemo(() => {
    const query = roomSearch.trim().toLowerCase();
    if (!query) return visibleRooms;
    return visibleRooms.filter((room) => (
      roomName(room, roomProperties).toLowerCase().includes(query)
      || String(room?.navigationSource || '').toLowerCase().includes(query)
      || String(room?.semanticSpace?.name || '').toLowerCase().includes(query)
    ));
  }, [visibleRooms, roomSearch, roomProperties]);
  const importedRooms = useMemo(() => filteredRooms.filter((room) => !isTwoDAuthoredRoom(room)), [filteredRooms]);
  const authoredRooms = useMemo(() => filteredRooms.filter(isTwoDAuthoredRoom), [filteredRooms]);
  const planForLevel = useMemo(() => (
    getIfcPlanForLevel(planState.plan, levels, selectedLevelId)
  ), [planState.plan, levels, selectedLevelId]);
  const roomWorldPoints = useMemo(() => visibleRooms.flatMap((room) => [
    ...(room?.boundary?.outer || []),
    ...(room?.boundary?.holes || []).flat(),
  ]), [visibleRooms]);
  const mapModel = useMemo(() => (
    buildIfcFloorMapModel(planForLevel, MAP_WIDTH, MAP_HEIGHT, 12, roomWorldPoints)
  ), [planForLevel, roomWorldPoints]);
  const roomOverlays = useMemo(() => visibleRooms
    .map((room) => buildRoomMapOverlay(room, mapModel))
    .filter(Boolean), [visibleRooms, mapModel]);

  useEffect(() => {
    if (!jobId) {
      setPlanState({ status: 'unavailable', plan: null, error: 'The active project IFC is not available.' });
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setPlanState({ status: 'loading', plan: null, error: '' });
    loadCanonicalIfcFloorPlanPreview({
      jobId,
      apiBaseUrl: API_BASE_URL,
      expectedSourceSha256,
      signal: controller.signal,
    }).then((plan) => {
      if (!cancelled) setPlanState({ status: 'ready', plan, error: '' });
    }).catch((error) => {
      if (cancelled || error?.name === 'AbortError') return;
      setPlanState({ status: 'error', plan: null, error: error?.message || 'Could not read IFC floor geometry.' });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [jobId, expectedSourceSha256, refreshVersion]);

  // Selecting a room opens its editing workspace first. Walking is an explicit
  // action from the room workspace, so map selection never unexpectedly drops
  // the user into first-person navigation.
  const enterRoomWithCamera = (room) => onSelectRoom?.(room, { cameraMode: 'focus' });
  const activeName = activeRoom ? roomName(activeRoom, roomProperties) : 'Choose a room';
  const shell = isDarkMode
    ? 'border-slate-700/80 bg-[#101a2b] text-slate-100'
    : 'border-slate-200 bg-white text-slate-800';
  const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';

  return (
    <section className={`mx-3 mt-3 shrink-0 overflow-hidden rounded-xl border ${shell}`} aria-label="IFC floor map">
      <header className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#ff914d]/15 text-[#ff914d]"><MapPinned className="h-4 w-4" /></span>
          <div className="min-w-0">
            <h3 className="text-[11px] font-bold">IFC floor map</h3>
            <p className={`truncate text-[9px] ${muted}`}>
              {planState.status === 'ready'
                ? `${mapModel.wallCount} IFC wall sections · ${visibleRooms.filter((room) => !isTwoDAuthoredRoom(room)).length} IFC rooms · ${visibleRooms.filter(isTwoDAuthoredRoom).length} 2D regions`
                : 'Original model geometry'}
            </p>
          </div>
        </div>
        {availableLevels.length > 1 && (
          <select
            value={selectedLevelId || ''}
            onChange={(event) => setManualLevelId(event.target.value)}
            className={`max-w-[112px] rounded-lg border px-2 py-1 text-[9px] outline-none ${isDarkMode ? 'border-slate-700 bg-slate-950 text-slate-200' : 'border-slate-200 bg-slate-50 text-slate-700'}`}
            aria-label="Floor map level"
          >
            {availableLevels.map((level) => <option key={level.id} value={level.id}>{level.label || level.name || 'Floor'}</option>)}
          </select>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onRoomPickModeChange?.(!roomPickMode)}
            aria-pressed={roomPickMode}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-[8px] font-bold transition ${roomPickMode
              ? 'border-[#ff914d] bg-[#ff914d] text-white shadow-sm'
              : isDarkMode ? 'border-slate-700 bg-slate-950/50 text-slate-400 hover:border-[#ff914d]/60 hover:text-[#ff914d]' : 'border-slate-200 bg-white text-slate-500 hover:border-orange-300 hover:text-orange-600'}`}
            title={roomPickMode ? 'Room picking is on. Click a room footprint in the 3D view.' : 'Turn on to select room footprints in the 3D view. Normal clicks select real IFC surfaces.'}
            aria-label={roomPickMode ? 'Turn off 3D room picking' : 'Turn on 3D room picking'}
          >
            <MousePointerClick className="h-3 w-3" />
            {roomPickMode ? 'Pick room: ON' : 'Pick room'}
          </button>
          <button
            type="button"
            onClick={() => setRefreshVersion((value) => value + 1)}
            disabled={planState.status === 'loading'}
            className={`rounded-md border p-1.5 disabled:opacity-40 ${isDarkMode ? 'border-slate-700 text-slate-400 hover:text-[#ff914d]' : 'border-slate-200 text-slate-500 hover:text-orange-600'}`}
            title="Refresh source IFC floor map"
            aria-label="Refresh source IFC floor map"
          >
            <RefreshCw className={`h-3 w-3 ${planState.status === 'loading' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      <p className={`px-3 pb-2 text-[8px] leading-3 ${muted}`}>
        {roomPickMode
          ? 'Room picking is active: click a room footprint in the 3D model. It turns off after one room is selected.'
          : '3D clicks select actual IFC surfaces, including floors and slabs. Use the map to switch rooms, or turn on Pick room for 3D room selection.'}
      </p>

      <div className={`mx-2 overflow-hidden rounded-lg border ${isDarkMode ? 'border-slate-700 bg-[#0a1220]' : 'border-slate-200 bg-slate-50'}`}>
        {planState.status === 'loading' ? (
          <div className={`flex h-[150px] flex-col items-center justify-center gap-2 px-5 text-center text-[10px] ${muted}`}>
            <Loader2 className="h-5 w-5 animate-spin text-[#ff914d]" />
            <span>Reading original IFC geometry…</span>
          </div>
        ) : planState.status !== 'ready' ? (
          <div className={`flex h-[150px] flex-col items-center justify-center gap-2 px-5 text-center text-[10px] ${muted}`}>
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            <span className="font-semibold">IFC floor map unavailable</span>
            <span className="line-clamp-3 text-[9px]">{planState.error || 'Open a project containing an IFC model to display its source geometry.'}</span>
            <button type="button" onClick={() => setRefreshVersion((value) => value + 1)} className="inline-flex items-center gap-1 rounded-md bg-[#ff914d] px-2.5 py-1.5 text-[9px] font-bold text-white"><RefreshCw className="h-3 w-3" /> Retry</button>
          </div>
        ) : mapModel.empty ? (
          <div className={`flex h-[150px] items-center justify-center px-5 text-center text-[10px] ${muted}`}>
            No wall or slab geometry was found on this floor. Room reconstruction is intentionally not used as a substitute.
          </div>
        ) : (
          <svg viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} className="block h-[150px] w-full" role="img" aria-label="Floor map drawn from original IFC wall and slab geometry">
            <defs>
              <pattern id="hci-ifc-floor-map-grid" width="16" height="16" patternUnits="userSpaceOnUse">
                <path d="M 16 0 L 0 0 0 16" fill="none" stroke={isDarkMode ? '#223149' : '#e2e8f0'} strokeWidth="0.7" />
              </pattern>
            </defs>
            <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill="url(#hci-ifc-floor-map-grid)" />
            <g aria-label="Original IFC slab mesh sections" pointerEvents="none">
              {mapModel.slabs.map((item) => (
                <g key={`slab-${item.id}`}>
                  {item.closedPath && <path d={item.closedPath} fill={isDarkMode ? '#94a3b8' : '#cbd5e1'} fillOpacity="0.12" fillRule="evenodd" stroke={isDarkMode ? '#64748b' : '#94a3b8'} strokeOpacity="0.55" strokeWidth="0.65" />}
                  {item.openPath && <path d={item.openPath} fill="none" stroke={isDarkMode ? '#64748b' : '#94a3b8'} strokeOpacity="0.55" strokeWidth="0.65" />}
                </g>
              ))}
            </g>
            <g aria-label="2D room regions">
              {roomOverlays.map((overlay) => {
                const selected = String(overlay.id) === String(activeRoomId);
                const isManual = overlay.room?.navigationSource === '2d-authored'
                  || overlay.room?.source === 'manual'
                  || overlay.room?.isBoundaryOverride === true;
                return (
                  <g key={`room-region-${overlay.id}`}>
                    <path
                      d={overlay.path}
                      fill={selected ? '#ff914d' : (isManual ? '#38bdf8' : '#60a5fa')}
                      fillOpacity={selected ? 0.34 : (isManual ? 0.18 : 0.11)}
                      fillRule="evenodd"
                      stroke={selected ? '#ff914d' : (isManual ? '#38bdf8' : '#60a5fa')}
                      strokeWidth={selected ? 1.55 : 0.9}
                      strokeDasharray={isManual ? '3 1.5' : undefined}
                      className="cursor-pointer"
                      role="button"
                      tabIndex={0}
                      aria-label={`Focus ${roomName(overlay.room, roomProperties)}`}
                      onClick={() => enterRoomWithCamera(overlay.room)}
                      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); enterRoomWithCamera(overlay.room); } }}
                      onMouseEnter={() => setHoveredRoomId(overlay.id)}
                      onMouseLeave={() => setHoveredRoomId(null)}
                    >
                      <title>{roomName(overlay.room, roomProperties)} · {Number(overlay.room?.areaM2 || 0).toFixed(2)} m²</title>
                    </path>
                    {overlay.center && (
                      <text x={overlay.center.x} y={overlay.center.y} textAnchor="middle" dominantBaseline="middle" fontSize="7" fontWeight={selected ? '700' : '500'} fill={selected ? '#7c2d12' : (isDarkMode ? '#dbeafe' : '#1e3a8a')} pointerEvents="none">
                        {roomName(overlay.room, roomProperties).slice(0, 18)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
            <g aria-label="Original IFC wall mesh sections" pointerEvents="none">
              {mapModel.walls.map((item) => (
                <g key={`wall-${item.id}`}>
                  {item.closedPath && <path d={item.closedPath} fill={isDarkMode ? '#64748b' : '#475569'} fillOpacity="0.96" fillRule="evenodd" stroke={isDarkMode ? '#cbd5e1' : '#334155'} strokeWidth="0.7"><title>{item.name}</title></path>}
                  {item.openPath && <path d={item.openPath} fill="none" stroke={isDarkMode ? '#cbd5e1' : '#334155'} strokeWidth="0.7"><title>{item.name}</title></path>}
                </g>
              ))}
            </g>
          </svg>
        )}
      </div>

      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[8px] ${muted}`}>
        <span>{mapModel.exact ? 'Precise IFC mesh sections · reconstructed fills hidden' : 'Approximate IFC footprint fallback · not precision-editable'}</span>
        <span>{planState.status === 'ready' ? `${mapModel.wallCount} walls · ${mapModel.slabCount} slabs` : ' '}</span>
      </div>

      <div className={`border-t px-2.5 py-2 ${isDarkMode ? 'border-slate-700/70' : 'border-slate-200'}`}>
        <label className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${isDarkMode ? 'border-slate-700 bg-slate-950/70 text-slate-400' : 'border-slate-200 bg-white text-slate-500'}`}>
          <Search className="h-3 w-3 shrink-0" />
          <input
            value={roomSearch}
            onChange={(event) => setRoomSearch(event.target.value)}
            placeholder="Search all rooms on this floor…"
            className={`min-w-0 flex-1 bg-transparent text-[9px] outline-none ${isDarkMode ? 'text-slate-100 placeholder:text-slate-500' : 'text-slate-800 placeholder:text-slate-400'}`}
            aria-label="Search rooms on selected floor"
          />
          <span className="text-[8px] tabular-nums">{filteredRooms.length}/{visibleRooms.length}</span>
        </label>
        <div className="mt-2 max-h-[180px] space-y-2 overflow-y-auto pr-1">
          {[
            { title: 'Imported IFC rooms', rooms: importedRooms, color: 'sky' },
            { title: '2D-authored regions', rooms: authoredRooms, color: 'orange' },
          ].map((group) => (
            <section key={group.title} aria-label={group.title}>
              <div className={`mb-1 flex items-center justify-between text-[8px] font-bold uppercase tracking-wide ${muted}`}>
                <span>{group.title}</span><span>{group.rooms.length}</span>
              </div>
              {group.rooms.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {group.rooms.map((room, index) => {
                    const selected = String(room.id) === String(activeRoomId);
                    const hovered = String(room.id) === String(hoveredRoomId);
                    const label = roomName(room, roomProperties, index);
                    return (
                      <button
                        key={`${room.id}:${room.levelId || 'level'}`}
                        type="button"
                        onClick={() => enterRoomWithCamera(room)}
                        onMouseEnter={() => setHoveredRoomId(String(room.id))}
                        onMouseLeave={() => setHoveredRoomId(null)}
                        className={`max-w-full truncate rounded-md border px-2 py-1 text-[9px] font-semibold transition ${selected ? 'border-[#ff914d] bg-[#ff914d] text-white' : hovered ? 'border-sky-400 bg-sky-500/10 text-sky-500' : isDarkMode ? 'border-slate-700 bg-slate-900/80 text-slate-300 hover:border-[#ff914d]/70' : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'}`}
                        title={`${label} · ${Number(room.areaM2 || 0).toFixed(2)} m²`}
                        aria-label={`Edit ${label}${isTwoDAuthoredRoom(room) ? ', 2D region' : ', imported IFC room'}`}
                      >
                        {label}<span className="ml-1 opacity-60">· {Number(room.areaM2 || 0).toFixed(1)} m²</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className={`py-1 text-[9px] ${muted}`}>{roomSearch ? 'No matching rooms.' : 'No rooms in this group on the selected floor.'}</p>
              )}
            </section>
          ))}
          {!filteredRooms.length && <p className={`py-2 text-[9px] ${muted}`}>No rooms match this search.</p>}
        </div>
      </div>

      <div className={`border-t px-2.5 py-2 ${isDarkMode ? 'border-slate-700/70' : 'border-slate-200'}`}>
        <div className="mb-2 flex min-w-0 items-center justify-between gap-2">
          <div className="min-w-0">
            <p className={`truncate text-[9px] font-semibold ${isDarkMode ? 'text-slate-200' : 'text-slate-700'}`}>{activeName}</p>
            <p className={`text-[8px] ${muted}`}>
              {activeRoom
                ? (roomCameraMode === 'locked'
                  ? `${Number(activeRoom.areaM2 || 0).toFixed(2)} m² · Walk · camera stays inside the room boundary`
                  : roomCameraMode === 'focus'
                    ? `${Number(activeRoom.areaM2 || 0).toFixed(2)} m² · Room focus · orbit target and zoom stay room-scoped`
                    : `${Number(activeRoom.areaM2 || 0).toFixed(2)} m² · Free camera · orbit, pan and zoom are unrestricted`)
                : (visibleRooms.length ? 'Choose any imported IFC room or 2D region to edit it' : 'No rooms detected on this floor')}
            </p>
          </div>
          {onPlanRoom && (
            <button type="button" onClick={() => activeRoom && onPlanRoom(activeRoom)} disabled={!activeRoom} className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1.5 text-[9px] font-semibold disabled:opacity-40 ${isDarkMode ? 'border-slate-700 text-slate-300 hover:border-[#ff914d]' : 'border-slate-200 text-slate-600 hover:border-orange-300'}`} title="Switch to 2D plan view"><Scan className="h-3.5 w-3.5" /><span>2D</span></button>
          )}
        </div>
        <div className={`grid grid-cols-3 gap-1 rounded-lg p-1 ${isDarkMode ? 'bg-slate-950/70' : 'bg-slate-100'}`}>
          <button type="button" onClick={() => onRoomCameraModeChange?.('focus')} disabled={!activeRoom} aria-pressed={roomCameraMode === 'focus'} className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[9px] font-bold disabled:opacity-40 ${roomCameraMode === 'focus' ? 'bg-[#ff914d] text-white' : isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-white'}`} title="Room-scoped orbit camera. Pan target and zoom range stay within a comfortable room scale"><Orbit className="h-3.5 w-3.5" /> Focus</button>
          <button type="button" onClick={() => onRoomCameraModeChange?.('free')} disabled={!activeRoom} aria-pressed={roomCameraMode === 'free'} className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[9px] font-bold disabled:opacity-40 ${roomCameraMode === 'free' ? 'bg-emerald-600 text-white' : isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-white'}`} title="Unlock room camera constraints. Orbit, pan and zoom freely without leaving the room workspace"><Unlock className="h-3.5 w-3.5" /> Free</button>
          <button type="button" onClick={() => onRoomCameraModeChange?.('locked')} disabled={!activeRoom} aria-pressed={roomCameraMode === 'locked'} className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-[9px] font-bold disabled:opacity-40 ${roomCameraMode === 'locked' ? 'bg-[#ff914d] text-white' : isDarkMode ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-white'}`} title="Enter first-person Walk mode with movement constrained to the selected room"><Footprints className="h-3.5 w-3.5" /> Walk</button>
        </div>
      </div>
    </section>
  );
};
