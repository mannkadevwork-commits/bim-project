import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Check, CircleDot, Layers3, MousePointer2,
  Move, Redo2, Ruler, Save, Square, Trash2, Undo2, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { EditorViewSwitcher } from './EditorViewSwitcher';
import { loadCanonicalIfcFloorPlanPreview } from '../utils/ifcFloorPlanPreview';
import { API_BASE_URL } from '../engine/utils/constants';
import { getIfcPlanBounds, getIfcPlanForLevel, isPointInsideIfcPlan, snapPointToIfcWall } from '../utils/ifcSketchPlan.mjs';
import {
  createManualSketchRoom,
  createSketchDocumentFromDetectedRooms,
  deleteManualSketchRoom,
  getPolygonCentroid,
  getSketchBounds,
  normalizeSketchDocument,
  polygonArea,
  insertSketchRoomBoundaryPoint,
  removeSketchRoomBoundaryPoint,
  updateSketchRoomBoundary,
  updateSketchRoomMetadata,
  validateRoomBoundary,
} from '../utils/sketchDocument.mjs';

const ROOM_TYPES = [
  ['customized', 'Customized'],
  ['living-room', 'Living room'],
  ['dining-room', 'Dining room'],
  ['kitchen', 'Kitchen'],
  ['bedroom', 'Bedroom'],
  ['bathroom', 'Bathroom'],
  ['study', 'Study'],
  ['storage', 'Storage'],
  ['corridor', 'Corridor'],
  ['balcony', 'Balcony'],
  ['office', 'Office'],
];

const formatBoundaryArea = (boundary) => {
  const outerArea = polygonArea(boundary?.outer || []);
  const holesArea = (boundary?.holes || []).reduce((sum, ring) => sum + polygonArea(ring), 0);
  return `${Math.max(0, outerArea - holesArea).toFixed(2)} m²`;
};
const makePath = (boundary) => {
  const rings = [boundary?.outer || [], ...(boundary?.holes || [])].filter((ring) => ring.length >= 3);
  return rings.map((ring) => `${ring.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.z}`).join(' ')} Z`).join(' ');
};
const makeFootprintPath = (polygon = []) => (
  polygon.length >= 3
    ? `${polygon.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.z}`).join(' ')} Z`
    : ''
);
const makeIfcSectionPath = (path) => {
  const points = Array.isArray(path?.points) ? path.points : [];
  if (points.length < 2) return '';
  const commands = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.z}`).join(' ');
  return path.closed ? `${commands} Z` : commands;
};

export function SketchEditor({
  open,
  onClose,
  onSwitchTo3D,
  detectedRooms = [],
  levels = [],
  sketchDocument,
  roomProperties = {},
  onDocumentChange,
  saveStatus = 'saved',
  onSave,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  isDarkMode = true,
  jobId = null,
  expectedSourceSha256 = null,
}) {
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const finishDrawingRef = useRef(null);
  const createRoomRef = useRef(null);
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const [tool, setTool] = useState('select');
  const [drawPoints, setDrawPoints] = useState([]);
  const [drawTargetRoomId, setDrawTargetRoomId] = useState(null);
  const [activeVertexIndex, setActiveVertexIndex] = useState(null);
  const [drawLevelId, setDrawLevelId] = useState('');
  const [drawCursorPoint, setDrawCursorPoint] = useState(null);
  const [showAreaDetails, setShowAreaDetails] = useState(false);
  const [draftRoomName, setDraftRoomName] = useState('');
  const [draftRoomType, setDraftRoomType] = useState('customized');
  const [draftGenerateGeometry, setDraftGenerateGeometry] = useState(true);
  const [draftBoundary, setDraftBoundary] = useState(null);
  const [geometryDrafts, setGeometryDrafts] = useState({});
  const [zoom, setZoom] = useState(1);
  const [statusMessage, setStatusMessage] = useState('Select a room, redraw its boundary, or create a new room area.');
  const [validationMessage, setValidationMessage] = useState('');
  const [ifcPlanState, setIfcPlanState] = useState({ status: 'idle', plan: null, error: '' });
  const [showDetectedRooms, setShowDetectedRooms] = useState(false);
  const [snapToIfc, setSnapToIfc] = useState(true);
  const [drawCursorSnap, setDrawCursorSnap] = useState(false);

  const documentState = useMemo(() => normalizeSketchDocument(sketchDocument), [sketchDocument]);
  const activeLevelId = drawLevelId || documentState.levels[0]?.id || levels[0]?.id || 'level_0';
  const allRooms = documentState.rooms;
  const displayRooms = useMemo(() => allRooms.filter((room) => String(room.levelId) === String(activeLevelId)), [allRooms, activeLevelId]);
  const selectedRoom = allRooms.find((room) => room.id === selectedRoomId) || null;
  const fallbackBounds = useMemo(() => getSketchBounds(displayRooms), [displayRooms]);
  const activeLevelElevation = Number(documentState.levels.find((level) => String(level.id) === String(activeLevelId))?.elevationY) || 0;
  const activeIfcPlan = useMemo(() => getIfcPlanForLevel(ifcPlanState.plan, [{ id: activeLevelId, elevationY: activeLevelElevation }], activeLevelId), [ifcPlanState.plan, activeLevelId, activeLevelElevation]);
  const baseBounds = useMemo(() => getIfcPlanBounds(activeIfcPlan, fallbackBounds), [activeIfcPlan, fallbackBounds]);
  const planIsAligned = ifcPlanState.status === 'ready' && activeIfcPlan.hasPreciseWallSections;
  const viewBox = useMemo(() => {
    const centerX = (baseBounds.minX + baseBounds.maxX) / 2;
    const centerZ = (baseBounds.minZ + baseBounds.maxZ) / 2;
    const width = baseBounds.width / zoom;
    const height = baseBounds.height / zoom;
    return `${centerX - width / 2} ${centerZ - height / 2} ${width} ${height}`;
  }, [baseBounds, zoom]);

  useEffect(() => {
    if (!open) return undefined;
    if (!jobId) {
      setIfcPlanState({ status: 'unavailable', plan: null, error: 'The active project ID is unavailable; the canonical IFC cannot be read.' });
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setIfcPlanState({ status: 'loading', plan: null, error: '' });

    const loadCanonicalIfcPlan = async () => {
      const plan = await loadCanonicalIfcFloorPlanPreview({
        jobId,
        apiBaseUrl: API_BASE_URL,
        expectedSourceSha256,
        signal: controller.signal,
      });
      if (cancelled) return;
      if (plan.coordinateSystem !== 'hci-y-up-xz-horizontal') {
        throw new Error(`Unexpected IFC plan coordinate system: ${plan.coordinateSystem || 'missing'}`);
      }
      setIfcPlanState({ status: 'ready', plan, error: '' });
    };

    loadCanonicalIfcPlan().catch((error) => {
      if (cancelled || error?.name === 'AbortError') return;
      setIfcPlanState({ status: 'error', plan: null, error: error?.message || 'Could not extract the canonical IFC wall geometry.' });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, jobId, expectedSourceSha256]);


  useEffect(() => {
    if (open) setShowDetectedRooms(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const seeded = createSketchDocumentFromDetectedRooms(detectedRooms, levels, sketchDocument, roomProperties);
    if (JSON.stringify(seeded) !== JSON.stringify(normalizeSketchDocument(sketchDocument))) {
      onDocumentChange?.(seeded, { history: false, syncRoomProperties: true });
    }
    if (!selectedRoomId && seeded.rooms.length) setSelectedRoomId(seeded.rooms[0].id);
    if (!drawLevelId && seeded.levels.length) setDrawLevelId(seeded.levels[0].id);
  }, [open, detectedRooms, levels, sketchDocument, roomProperties, onDocumentChange, selectedRoomId, drawLevelId]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (tool === 'draw-room' && showAreaDetails) {
          setShowAreaDetails(false);
          setStatusMessage('Room details closed. Continue drawing or cancel the area.');
          return;
        }
        if (tool === 'draw-room' && drawPoints.length) {
          setDrawPoints([]);
          setDrawCursorPoint(null);
          setDrawTargetRoomId(null);
          setShowAreaDetails(false);
          setStatusMessage('Area drawing cancelled.');
          return;
        }
        if (tool !== 'select') {
          setTool('select');
          setDrawTargetRoomId(null);
          setDraftBoundary(null);
          setActiveVertexIndex(null);
          return;
        }
        onClose?.();
      }
      if (event.key === 'Enter' && tool === 'draw-room') {
        if (showAreaDetails) createRoomRef.current?.();
        else finishDrawingRef.current?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, tool, drawPoints, showAreaDetails, onClose]);

  const commitDocument = useCallback((nextDocument, options = {}) => {
    onDocumentChange?.(normalizeSketchDocument(nextDocument), options);
  }, [onDocumentChange]);

  const getWorldPoint = useCallback((event) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const matrix = svg.getScreenCTM?.();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(matrix.inverse());
    if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return null;
    const rawPoint = { x: local.x, z: local.y };
    let resolvedPoint = rawPoint;
    let snapped = false;
    let target = null;
    if (snapToIfc && activeIfcPlan.hasPreciseWallSections && activeIfcPlan.wallSegments?.length) {
      const rect = svg.getBoundingClientRect();
      const worldPerPixel = Math.max(baseBounds.width / Math.max(1, rect.width), baseBounds.height / Math.max(1, rect.height)) / zoom;
      const snapTolerance = Math.max(0.025, worldPerPixel * 10);
      const result = snapPointToIfcWall(rawPoint, activeIfcPlan.wallSegments, snapTolerance);
      resolvedPoint = result.point || rawPoint;
      snapped = result.snapped;
      target = result.target;
    }
    const withinIfcFootprint = !planIsAligned || isPointInsideIfcPlan(resolvedPoint, activeIfcPlan, 0.22);
    return { point: resolvedPoint, snapped, target, withinIfcFootprint };
  }, [snapToIfc, activeIfcPlan.hasPreciseWallSections, activeIfcPlan.wallSegments, activeIfcPlan, planIsAligned, baseBounds.width, baseBounds.height, zoom]);

  const startDrawing = (targetRoomId = null) => {
    if (jobId && !planIsAligned) {
      setStatusMessage('Wait until the original IFC wall layout is loaded and aligned before drawing an area.');
      return;
    }
    const targetRoom = targetRoomId ? allRooms.find((room) => room.id === targetRoomId) : null;
    setTool('draw-room');
    setDrawTargetRoomId(targetRoom?.id || null);
    setDrawPoints([]);
    setDrawCursorPoint(null);
    setDraftBoundary(null);
    setActiveVertexIndex(null);
    setShowAreaDetails(false);
    setDraftRoomName(targetRoom?.name || `Room ${documentState.rooms.length + 1}`);
    setDraftRoomType(targetRoom?.type || 'customized');
    // An imported IFC already owns its walls and floors. Room authoring changes
    // room boundaries/metadata only; it must not create duplicate 3D geometry.
    setDraftGenerateGeometry(false);
    setValidationMessage('');
    setStatusMessage(targetRoom
      ? `Redrawing ${targetRoom.name || 'the selected room'}. Trace a corrected boundary over the IFC walls.`
      : 'Click inside the IFC floor outline to place boundary points. Add at least three points, then finish the area.');
    if (!drawLevelId) setDrawLevelId(documentState.levels[0]?.id || levels[0]?.id || 'level_0');
  };

  const changeActiveLevel = (nextLevelId) => {
    setDrawLevelId(nextLevelId);
    setSelectedRoomId(null);
    setDrawPoints([]);
    setDrawCursorPoint(null);
    setDrawTargetRoomId(null);
    setActiveVertexIndex(null);
    setDraftBoundary(null);
    setShowAreaDetails(false);
    setTool('select');
    setZoom(1);
    setStatusMessage('Floor changed. The 2D canvas is fitted to the selected IFC level.');
  };

  const finishDrawing = useCallback(() => {
    if (tool !== 'draw-room' || showAreaDetails) return;
    const validation = validateRoomBoundary(drawPoints);
    if (!validation.valid) {
      setValidationMessage(validation.reason);
      setStatusMessage('Add or adjust points before finishing the area.');
      return;
    }
    if (planIsAligned && drawPoints.some((point) => !isPointInsideIfcPlan(point, activeIfcPlan, 0.22))) {
      setValidationMessage('One or more points are outside the selected IFC floor footprint. Move them onto the building plan.');
      setStatusMessage('Room boundary must stay inside the selected IFC floor footprint.');
      return;
    }
    setShowAreaDetails(true);
    setDrawCursorPoint(null);
    const targetRoom = drawTargetRoomId ? allRooms.find((room) => room.id === drawTargetRoomId) : null;
    setDraftRoomName(targetRoom?.name || `Room ${documentState.rooms.length + 1}`);
    setDraftRoomType(targetRoom?.type || 'customized');
    setValidationMessage('');
    setStatusMessage(targetRoom ? 'Corrected boundary validated. Confirm the room details to update this room.' : 'Boundary validated. Name this room and create the area.');
  }, [tool, showAreaDetails, drawPoints, documentState.rooms.length, planIsAligned, activeIfcPlan, drawTargetRoomId, allRooms]);

  const createRoom = useCallback(() => {
    if (tool !== 'draw-room' || !showAreaDetails) return;
    const roomName = draftRoomName.trim();
    if (!roomName) {
      setValidationMessage('Enter a room name before saving this boundary.');
      return;
    }
    if (planIsAligned && drawPoints.some((point) => !isPointInsideIfcPlan(point, activeIfcPlan, 0.22))) {
      setValidationMessage('The boundary extends outside the selected IFC floor footprint.');
      setShowAreaDetails(false);
      return;
    }

    if (drawTargetRoomId) {
      const boundaryResult = updateSketchRoomBoundary(documentState, drawTargetRoomId, drawPoints);
      if (!boundaryResult.validation.valid) {
        setValidationMessage(boundaryResult.validation.reason);
        setStatusMessage('The existing room boundary could not be updated.');
        setShowAreaDetails(false);
        return;
      }
      const nextDocument = updateSketchRoomMetadata(boundaryResult.document, drawTargetRoomId, {
        name: roomName,
        type: draftRoomType,
      });
      const updatedRoom = nextDocument.rooms.find((room) => room.id === drawTargetRoomId);
      const roomPropertiesUpdate = updatedRoom?.sourceRoomId
        ? { roomId: updatedRoom.sourceRoomId, patch: { name: roomName, type: draftRoomType } }
        : undefined;
      commitDocument(nextDocument, {
        coalesceKey: `sketch-redraw-room:${drawTargetRoomId}`,
        ...(roomPropertiesUpdate ? { roomPropertiesUpdate } : {}),
      });
      setSelectedRoomId(drawTargetRoomId);
      setStatusMessage(`Updated ${updatedRoom?.name || roomName} boundary · ${polygonArea(drawPoints).toFixed(2)} m². Room identity preserved.`);
    } else {
      const result = createManualSketchRoom(
        documentState,
        drawPoints,
        activeLevelId,
        { name: roomName, type: draftRoomType, generateGeometry: jobId ? false : draftGenerateGeometry },
      );
      if (!result.room) {
        setValidationMessage(result.validation.reason);
        setStatusMessage('The room boundary could not be created.');
        setShowAreaDetails(false);
        return;
      }
      commitDocument(result.document, { coalesceKey: 'sketch-create-room' });
      setSelectedRoomId(result.room.id);
      setStatusMessage(`Created ${result.room.name} · ${polygonArea(result.room.boundary.outer).toFixed(2)} m².`);
    }

    setDrawPoints([]);
    setDrawCursorPoint(null);
    setDrawTargetRoomId(null);
    setShowAreaDetails(false);
    setTool('select');
    setValidationMessage('');
  }, [tool, showAreaDetails, draftRoomName, draftRoomType, draftGenerateGeometry, documentState, drawPoints, activeLevelId, commitDocument, drawTargetRoomId, planIsAligned, activeIfcPlan, jobId]);

  const handleCanvasClick = (event) => {
    if (tool !== 'draw-room' || showAreaDetails || event.detail > 1) return;
    const resolved = getWorldPoint(event);
    if (!resolved?.point) return;
    if (!resolved.withinIfcFootprint) {
      setValidationMessage('This point is outside the selected IFC floor footprint. Place it over the building plan.');
      setStatusMessage('Point rejected: stay inside the IFC floor outline.');
      return;
    }
    setDrawPoints((previous) => [...previous, resolved.point]);
    setDrawCursorPoint(null);
    setDrawCursorSnap(false);
    setValidationMessage('');
    setStatusMessage(resolved.snapped
      ? `Point ${drawPoints.length + 1} snapped to IFC wall geometry.`
      : `Point ${drawPoints.length + 1} added. Continue placing corners or finish the area.`);
  };

  const handleRoomBoundaryPointerDown = (event, room, pointIndex) => {
    if (tool !== 'edit-boundary' || selectedRoomId !== room.id) return;
    event.stopPropagation();
    event.preventDefault();
    const svg = svgRef.current;
    try { svg?.setPointerCapture?.(event.pointerId); } catch (_) { /* pointer capture is optional */ }
    dragRef.current = { roomId: room.id, pointIndex, pointerId: event.pointerId };
    setActiveVertexIndex(pointIndex);
    setDraftBoundary(room.boundary.outer.map((point) => ({ ...point })));
  };

  const handleCanvasPointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) {
      if (tool === 'draw-room' && !showAreaDetails) {
        const resolved = getWorldPoint(event);
        setDrawCursorPoint(resolved?.withinIfcFootprint === false ? null : (resolved?.point || null));
        setDrawCursorSnap(Boolean(resolved?.snapped && resolved?.withinIfcFootprint));
      }
      return;
    }
    if (drag.pointerId !== event.pointerId) return;
    const resolved = getWorldPoint(event);
    if (!resolved?.point || !resolved.withinIfcFootprint) return;
    setDraftBoundary((previous) => {
      if (!previous) return previous;
      return previous.map((item, index) => index === drag.pointIndex ? resolved.point : item);
    });
  };

  const finishVertexDrag = () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (!draftBoundary) return;
    const result = updateSketchRoomBoundary(documentState, drag.roomId, draftBoundary);
    if (!result.validation.valid) {
      setValidationMessage(result.validation.reason);
      setStatusMessage('Boundary edit was rejected; the previous valid boundary is preserved.');
    } else {
      commitDocument(result.document, { coalesceKey: `sketch-boundary:${drag.roomId}` });
      setValidationMessage('');
      setStatusMessage('Room boundary updated. Select a + edge handle to add detail or remove the selected point.');
    }
    setDraftBoundary(null);
  };

  const insertBoundaryPoint = (segmentIndex) => {
    if (!selectedRoom || tool !== 'edit-boundary') return;
    const result = insertSketchRoomBoundaryPoint(documentState, selectedRoom.id, segmentIndex);
    if (!result.validation.valid) {
      setValidationMessage(result.validation.reason);
      return;
    }
    commitDocument(result.document, { coalesceKey: `sketch-insert-point:${selectedRoom.id}` });
    setActiveVertexIndex(result.insertedIndex);
    setValidationMessage('');
    setStatusMessage('Boundary point added. Drag the new handle to refine the room edge.');
  };

  const removeSelectedBoundaryPoint = () => {
    if (!selectedRoom || activeVertexIndex === null || tool !== 'edit-boundary') return;
    const result = removeSketchRoomBoundaryPoint(documentState, selectedRoom.id, activeVertexIndex);
    if (!result.validation.valid) {
      setValidationMessage(result.validation.reason);
      setStatusMessage('Point was not removed.');
      return;
    }
    commitDocument(result.document, { coalesceKey: `sketch-remove-point:${selectedRoom.id}` });
    setActiveVertexIndex(null);
    setValidationMessage('');
    setStatusMessage('Boundary point removed.');
  };

  useEffect(() => {
    finishDrawingRef.current = finishDrawing;
    createRoomRef.current = createRoom;
  }, [finishDrawing, createRoom]);

  const updateSelectedMetadata = (patch) => {
    if (!selectedRoom) return;
    const next = updateSketchRoomMetadata(documentState, selectedRoom.id, patch);
    commitDocument(next, {
      coalesceKey: `sketch-room-metadata:${selectedRoom.id}`,
      ...(selectedRoom.sourceRoomId ? { roomPropertiesUpdate: { roomId: selectedRoom.sourceRoomId, patch } } : {}),
    });
  };

  const removeSelectedRoom = () => {
    if (!selectedRoom || selectedRoom.source !== 'manual') return;
    const next = deleteManualSketchRoom(documentState, selectedRoom.id);
    commitDocument(next, { coalesceKey: 'sketch-delete-room' });
    setSelectedRoomId(next.rooms.find((room) => String(room.levelId) === String(activeLevelId))?.id || null);
    setStatusMessage('Manual room removed.');
  };

  const selectedLevelLabel = (room) => documentState.levels.find((level) => level.id === room?.levelId)?.label || 'Floor';
  const saveLabel = saveStatus === 'saving' ? 'Saving…' : saveStatus === 'error' ? 'Save failed' : saveStatus === 'unsaved' ? 'Unsaved changes' : 'All changes saved';
  const dark = isDarkMode;
  const panelClass = dark ? 'bg-[#101827] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800';
  const mutedClass = dark ? 'text-slate-400' : 'text-slate-500';
  const fieldClass = dark
    ? 'w-full rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-2 text-sm text-slate-100 outline-none focus:border-orange-400'
    : 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-orange-400';
  const buttonBase = 'inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 disabled:cursor-not-allowed disabled:opacity-40';
  const idleButton = dark ? 'border-slate-700 bg-slate-900/70 text-slate-300 hover:bg-slate-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50';
  const activeButton = 'border-orange-400 bg-orange-500 text-white shadow-sm shadow-orange-500/20';

  if (!open) return null;

  return (
    <div className="absolute inset-0 z-[120] flex flex-col bg-[#0b1220] text-slate-100" role="dialog" aria-modal="true" aria-label="2D floor plan sketch editor">
      <header className="flex min-h-[64px] items-center justify-between gap-3 border-b border-slate-800 bg-[#111a2a] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={onSwitchTo3D || onClose} className="rounded-lg p-2 text-slate-300 hover:bg-white/10" title="Back to 3D editor" aria-label="Back to 3D editor"><ArrowLeft size={18} /></button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold"><Layers3 size={16} className="text-orange-400" /> 2D Floor Plan Editor</div>
            <div className="truncate text-[11px] text-slate-400">{ifcPlanState.status === 'ready' ? `IFC geometry · ${activeIfcPlan.wallCount} walls on ${documentState.levels.find((level) => String(level.id) === String(activeLevelId))?.label || 'selected floor'}` : `Sketch workspace · ${documentState.rooms.length} rooms · ${documentState.walls.length} authored walls`}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={`hidden rounded-full border px-2.5 py-1 text-[11px] sm:inline-flex ${saveStatus === 'error' ? 'border-rose-500/40 bg-rose-500/10 text-rose-300' : saveStatus === 'saved' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/30 bg-amber-500/10 text-amber-300'}`}>{saveLabel}</span>
          <button type="button" className={`${buttonBase} ${idleButton}`} onClick={onUndo} disabled={!canUndo} title="Undo"><Undo2 size={14} /> Undo</button>
          <button type="button" className={`${buttonBase} ${idleButton}`} onClick={onRedo} disabled={!canRedo} title="Redo"><Redo2 size={14} /> Redo</button>
          <button type="button" className={`${buttonBase} border-orange-400 bg-orange-500 text-white hover:bg-orange-400`} onClick={async () => { try { await onSave?.(); setStatusMessage('Sketch changes saved.'); } catch (error) { setStatusMessage(error?.message || 'Could not save sketch changes.'); } }}><Save size={14} /> Save</button>
          <button type="button" onClick={onSwitchTo3D || onClose} className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Return to 3D editor"><X size={18} /></button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className={`flex w-[248px] shrink-0 flex-col border-r ${panelClass}`}>
          <div className="border-b border-inherit p-3">
            <div className={`mb-2 text-[10px] font-bold uppercase tracking-[0.16em] ${mutedClass}`}>Drawing tools</div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setTool('select'); setDrawPoints([]); setDrawTargetRoomId(null); setDrawCursorPoint(null); setShowAreaDetails(false); setDraftBoundary(null); setActiveVertexIndex(null); }} className={`${buttonBase} ${tool === 'select' ? activeButton : idleButton}`}><MousePointer2 size={14} /> Select</button>
              <button type="button" onClick={() => startDrawing()} disabled={Boolean(jobId) && !planIsAligned} title={jobId && !planIsAligned ? 'Wait for the IFC wall projection to load before drawing.' : 'Create a new room boundary on this IFC floor'} className={`${buttonBase} ${tool === 'draw-room' && !drawTargetRoomId ? activeButton : idleButton}`}><Square size={14} /> Draw area</button>
              <button type="button" onClick={() => selectedRoom && startDrawing(selectedRoom.id)} disabled={!selectedRoom || (Boolean(jobId) && !planIsAligned)} title="Replace the selected room boundary while preserving its room identity" className={`${buttonBase} col-span-2 ${tool === 'draw-room' && Boolean(drawTargetRoomId) ? activeButton : idleButton}`}><Ruler size={14} /> Redraw selected room</button>
              <button type="button" onClick={() => { if (!selectedRoom) return; setTool('edit-boundary'); setDrawPoints([]); setDrawTargetRoomId(null); setDraftBoundary(null); setActiveVertexIndex(null); setStatusMessage('Drag a boundary point. Click a + handle to insert another point.'); }} disabled={!selectedRoom} className={`${buttonBase} col-span-2 ${tool === 'edit-boundary' ? activeButton : idleButton}`}><Move size={14} /> Edit boundary points</button>
            </div>
            {tool === 'edit-boundary' && selectedRoom && (
              <div className="mt-2 flex items-center justify-between rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-2.5 py-2">
                <span className="text-[10px] text-cyan-200">{selectedRoom.boundary.outer.length} points · {activeVertexIndex === null ? 'Select a handle' : `Point ${activeVertexIndex + 1} selected`}</span>
                <button type="button" onClick={removeSelectedBoundaryPoint} disabled={activeVertexIndex === null || selectedRoom.boundary.outer.length <= 3} className="text-[10px] font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-40">Remove point</button>
              </div>
            )}
            <div className="mt-3 space-y-2">
              <label className="block text-[11px] font-semibold text-slate-300">Floor plan level</label>
              <select value={activeLevelId} onChange={(event) => changeActiveLevel(event.target.value)} className={fieldClass} disabled={showAreaDetails}>
                {(documentState.levels.length ? documentState.levels : [{ id: 'level_0', label: 'Current floor' }]).map((level) => <option key={level.id} value={level.id}>{level.label}</option>)}
              </select>
              <label className="flex items-center gap-2 rounded-lg border border-slate-700/70 px-2.5 py-2 text-[10px] text-slate-300">
                <input type="checkbox" checked={showDetectedRooms} onChange={(event) => setShowDetectedRooms(event.target.checked)} className="accent-sky-500" />
                Show detected-room diagnostics
              </label>
              <label className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[10px] ${snapToIfc ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200' : 'border-slate-700/70 text-slate-400'}`}>
                <input type="checkbox" checked={snapToIfc} onChange={(event) => setSnapToIfc(event.target.checked)} className="accent-cyan-500" disabled={!planIsAligned} />
                Snap points to IFC wall faces
              </label>
            </div>
            {tool === 'draw-room' && (
              <div className="mt-3 space-y-2 rounded-lg border border-orange-500/30 bg-orange-500/5 p-2.5">
                <div className="rounded-md bg-slate-950/50 px-2.5 py-2 text-[10px] leading-4 text-slate-300">
                  {showAreaDetails
                    ? (drawTargetRoomId ? 'Boundary is valid. Confirm the room name and type to replace its existing boundary.' : 'Boundary is valid. Add a room name and type to save this new area.')
                    : 'Click inside the IFC floor to add corners. Snap points to wall faces, then finish the area.'}
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>Points placed</span>
                  <strong className="text-orange-300 tabular-nums">{drawPoints.length}</strong>
                </div>
                {!showAreaDetails && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setDrawPoints((previous) => previous.slice(0, -1))} disabled={!drawPoints.length} className={`${buttonBase} flex-1 ${idleButton}`}><Undo2 size={13} /> Undo point</button>
                    <button type="button" onClick={finishDrawing} disabled={drawPoints.length < 3} className={`${buttonBase} flex-1 ${activeButton}`}><Check size={13} /> Finish area</button>
                  </div>
                )}
                <button type="button" onClick={() => { setDrawPoints([]); setDrawCursorPoint(null); setDrawTargetRoomId(null); setShowAreaDetails(false); setTool('select'); setStatusMessage('Area drawing cancelled.'); }} className={`${buttonBase} w-full ${idleButton}`}>Cancel drawing</button>
              </div>
            )}
          </div>

          <div className="px-3 pt-3">
            {ifcPlanState.status === 'loading' && (
              <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 px-2.5 py-2 text-[10px] leading-4 text-sky-200">Reading original IFC wall geometry to align the 2D plan with the 3D model…</div>
            )}
            {ifcPlanState.status === 'error' && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-[10px] leading-4 text-amber-200">IFC linework unavailable: {ifcPlanState.error} Drawing remains disabled until the source IFC linework is loaded.</div>
            )}
            {ifcPlanState.status === 'unavailable' && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-[10px] leading-4 text-amber-200">{ifcPlanState.error}</div>
            )}
            {planIsAligned && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-2 text-[10px] leading-4 text-emerald-200">Precise IFC mesh sections loaded · source X/Z coordinates · {activeIfcPlan.wallCount} walls</div>
            )}
            {ifcPlanState.status === 'ready' && !activeIfcPlan.hasPreciseWallSections && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-[10px] leading-4 text-amber-200">This floor has no usable horizontal IFC wall sections at the current 1 m cut. Precision drawing and snapping are disabled rather than using approximate convex-hull walls.</div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className={`text-[10px] font-bold uppercase tracking-[0.16em] ${mutedClass}`}>Rooms</div>
              <span className="text-[10px] text-slate-500">{displayRooms.length}</span>
            </div>
            <div className="space-y-1.5">
              {displayRooms.map((room, index) => {
                const selected = room.id === selectedRoomId;
                const label = room.name && room.name !== 'Unnamed' ? room.name : room.sourceRoomId ? `Detected room ${index + 1}` : 'New room';
                return (
                  <button key={room.id} type="button" onClick={() => { setSelectedRoomId(room.id); setTool('select'); setDrawPoints([]); setDrawTargetRoomId(null); setDrawCursorPoint(null); setActiveVertexIndex(null); setShowAreaDetails(false); setDraftBoundary(null); }} className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${selected ? 'border-orange-400/70 bg-orange-500/10' : dark ? 'border-transparent hover:bg-white/5' : 'border-transparent hover:bg-slate-100'}`}>
                    <span className="min-w-0">
                      <span className={`block truncate text-xs font-semibold ${selected ? 'text-orange-300' : ''}`}>{label}</span>
                      <span className="block text-[10px] text-slate-500">{selectedLevelLabel(room)} · {formatBoundaryArea(room.boundary)}</span>
                    </span>
                    <span className={`h-2 w-2 shrink-0 rounded-full ${room.source === 'manual' ? 'bg-orange-400' : 'bg-sky-400'}`} title={room.source === 'manual' ? 'Manually drawn' : 'Detected from IFC'} />
                  </button>
                );
              })}
              {!displayRooms.length && <div className={`rounded-lg border border-dashed p-3 text-center text-xs ${mutedClass}`}>No room regions yet. Use Draw area to place boundary points and create the first room.</div>}
            </div>
          </div>
          <div className="border-t border-inherit p-3 text-[10px] leading-4 text-slate-500">IFC walls are the source layout. The selected room always stays visible; other detected boundaries are optional diagnostics. Redraw selected room to replace a poor detection.</div>
        </aside>

        <main className="relative min-w-0 flex-1 bg-[#e9edf2]">
          <div className="absolute left-3 top-3 z-10 flex items-center gap-1 rounded-xl border border-slate-300 bg-white/95 p-1.5 text-slate-700 shadow-lg">
            <button type="button" onClick={() => setZoom((value) => Math.min(4, value * 1.2))} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Zoom in"><ZoomIn size={15} /></button>
            <span className="min-w-[42px] text-center text-[11px] font-semibold tabular-nums">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoom((value) => Math.max(0.35, value / 1.2))} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Zoom out"><ZoomOut size={15} /></button>
            <span className="mx-1 h-5 w-px bg-slate-200" />
            <button type="button" onClick={() => setZoom(1)} className="rounded-lg px-2 py-1 text-[11px] font-semibold hover:bg-slate-100">Fit</button>
          </div>

          <svg
            ref={svgRef}
            className={`h-full w-full touch-none ${tool === 'draw-room' ? 'cursor-crosshair' : tool === 'edit-boundary' ? 'cursor-move' : 'cursor-default'}`}
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid meet"
            onClick={handleCanvasClick}
            onDoubleClick={(event) => { if (tool === 'draw-room') { event.preventDefault(); finishDrawing(); } }}
            onPointerMove={handleCanvasPointerMove}
            onPointerLeave={() => { setDrawCursorPoint(null); setDrawCursorSnap(false); }}
            onPointerUp={finishVertexDrag}
            onPointerCancel={finishVertexDrag}
          >
            <defs>
              <pattern id="hci-sketch-grid-small" width="0.25" height="0.25" patternUnits="userSpaceOnUse">
                <path d="M 0.25 0 L 0 0 0 0.25" fill="none" stroke="#d8dee7" strokeWidth="0.012" />
              </pattern>
              <pattern id="hci-sketch-grid-large" width="1" height="1" patternUnits="userSpaceOnUse">
                <rect width="1" height="1" fill="url(#hci-sketch-grid-small)" />
                <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#c4ccd7" strokeWidth="0.018" />
              </pattern>
            </defs>
            <rect x={baseBounds.minX - 1000} y={baseBounds.minZ - 1000} width={baseBounds.width + 2000} height={baseBounds.height + 2000} fill="url(#hci-sketch-grid-large)" />
            {planIsAligned && (
              <g aria-label="Original IFC horizontal mesh sections" pointerEvents="none">
                {activeIfcPlan.slabSections.map((section) => section.paths.map((path, index) => (
                  <path key={`ifc-slab-${section.globalId || section.expressId}-${index}`} d={makeIfcSectionPath(path)} fill={path.closed ? '#cbd5e1' : 'none'} fillOpacity="0.22" fillRule="evenodd" stroke="#94a3b8" strokeOpacity="0.65" strokeWidth="0.025" vectorEffect="non-scaling-stroke" />
                )))}
                {activeIfcPlan.wallSections.map((section) => section.paths.map((path, index) => (
                  <path key={`ifc-wall-${section.globalId || section.expressId}-${index}`} d={makeIfcSectionPath(path)} fill={path.closed ? '#475569' : 'none'} fillOpacity="0.94" fillRule="evenodd" stroke="#1e293b" strokeWidth="0.035" vectorEffect="non-scaling-stroke">
                    <title>{section.name || section.ifcType || `IFC wall ${section.expressId || ''}`}</title>
                  </path>
                )))}
                {!activeIfcPlan.wallSections.length && activeIfcPlan.wallFootprints.map((item) => (
                  <path key={`ifc-wall-fallback-${item.globalId || item.expressId || item.id}`} d={makeFootprintPath(item.polygon)} fill="#475569" fillOpacity="0.92" stroke="#1e293b" strokeWidth="0.035" vectorEffect="non-scaling-stroke" />
                ))}
              </g>
            )}
            {displayRooms.filter((room) => room.source === 'manual' || showDetectedRooms || room.id === selectedRoomId).map((room) => {
              const selected = room.id === selectedRoomId;
              const boundary = selected && draftBoundary ? { ...room.boundary, outer: draftBoundary } : room.boundary;
              const centroid = getPolygonCentroid(boundary.outer);
              const label = room.name && room.name !== 'Unnamed' ? room.name : 'Unnamed';
              const isManual = room.source === 'manual';
              return (
                <g key={room.id}>
                  <path
                    d={makePath(boundary)}
                    fill={isManual ? '#fdba74' : selected ? '#38bdf8' : 'none'}
                    fillOpacity={selected ? (isManual ? 0.30 : 0.18) : isManual ? 0.24 : 0}
                    fillRule="evenodd"
                    stroke={selected ? '#ea580c' : isManual ? '#c2410c' : '#60a5fa'}
                    strokeOpacity={!isManual && !selected ? 0.72 : 1}
                    strokeDasharray={!isManual && !selected ? '0.14 0.10' : undefined}
                    strokeWidth={selected ? 0.075 : 0.045}
                    vectorEffect="non-scaling-stroke"
                    onClick={(event) => { if (tool === 'select') { event.stopPropagation(); setSelectedRoomId(room.id); } }}
                    className={tool === 'select' ? 'cursor-pointer' : ''}
                  >
                    {!isManual && <title>Approximate room boundary reconstructed from IFC analysis</title>}
                  </path>
                  <text x={centroid.x} y={centroid.z} textAnchor="middle" dominantBaseline="middle" fontSize={0.19} fontWeight="700" fill="#172033" stroke="#f8fafc" strokeWidth="0.045" paintOrder="stroke" pointerEvents="none">{label.length > 24 ? `${label.slice(0, 22)}…` : label}</text>
                  <text x={centroid.x} y={centroid.z + 0.25} textAnchor="middle" dominantBaseline="middle" fontSize={0.15} fontWeight="600" fill="#334155" stroke="#f8fafc" strokeWidth="0.04" paintOrder="stroke" pointerEvents="none">{formatBoundaryArea(boundary)}</text>
                  {selected && tool === 'edit-boundary' && boundary.outer.map((point, pointIndex) => (
                    <circle
                      key={`${room.id}-point-${pointIndex}`}
                      cx={point.x}
                      cy={point.z}
                      r={0.12}
                      fill={activeVertexIndex === pointIndex ? '#fb923c' : '#fff'}
                      stroke="#ea580c"
                      strokeWidth={0.055}
                      vectorEffect="non-scaling-stroke"
                      className="cursor-grab active:cursor-grabbing"
                      onPointerDown={(event) => handleRoomBoundaryPointerDown(event, room, pointIndex)}
                    />
                  ))}
                  {selected && tool === 'edit-boundary' && boundary.outer.map((point, pointIndex) => {
                    const next = boundary.outer[(pointIndex + 1) % boundary.outer.length];
                    const midpoint = { x: (point.x + next.x) / 2, z: (point.z + next.z) / 2 };
                    return (
                      <g key={`${room.id}-edge-${pointIndex}`} className="cursor-pointer" onClick={(event) => { event.stopPropagation(); insertBoundaryPoint(pointIndex); }}>
                        <circle cx={midpoint.x} cy={midpoint.z} r="0.105" fill="#0891b2" stroke="#ecfeff" strokeWidth="0.04" vectorEffect="non-scaling-stroke" />
                        <text x={midpoint.x} y={midpoint.z + 0.035} textAnchor="middle" fontSize="0.14" fontWeight="900" fill="#fff" pointerEvents="none">+</text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
            {tool === 'draw-room' && drawPoints.length > 0 && (
              <g pointerEvents="none">
                {showAreaDetails && <polygon points={drawPoints.map((point) => `${point.x},${point.z}`).join(' ')} fill="#fb923c" fillOpacity="0.22" stroke="none" />}
                <polyline
                  points={[...drawPoints, ...(!showAreaDetails && drawCursorPoint ? [drawCursorPoint] : [])].map((point) => `${point.x},${point.z}`).join(' ')}
                  fill="none"
                  stroke="#ea580c"
                  strokeWidth="0.06"
                  strokeDasharray="0.18 0.1"
                  vectorEffect="non-scaling-stroke"
                />
                {drawPoints.map((point, index) => (
                  <g key={`draw-${index}`}>
                    <circle
                      cx={point.x}
                      cy={point.z}
                      r={index === 0 ? 0.17 : 0.11}
                      fill={index === 0 ? '#ea580c' : '#fff'}
                      stroke="#ea580c"
                      strokeWidth="0.06"
                      vectorEffect="non-scaling-stroke"
                      pointerEvents={index === 0 && drawPoints.length >= 3 && !showAreaDetails ? 'all' : 'none'}
                      className={index === 0 && drawPoints.length >= 3 && !showAreaDetails ? 'cursor-pointer' : ''}
                      onClick={(event) => {
                        if (index !== 0 || drawPoints.length < 3 || showAreaDetails) return;
                        event.stopPropagation();
                        finishDrawing();
                      }}
                    />
                    <text x={point.x} y={point.z - 0.2} textAnchor="middle" fontSize="0.12" fontWeight="700" fill="#9a3412" stroke="#fff7ed" strokeWidth="0.035" paintOrder="stroke">{index === 0 ? 'START' : index + 1}</text>
                  </g>
                ))}
                {!showAreaDetails && drawCursorPoint && <circle cx={drawCursorPoint.x} cy={drawCursorPoint.z} r={drawCursorSnap ? '0.13' : '0.08'} fill={drawCursorSnap ? '#0891b2' : '#ea580c'} fillOpacity="0.72" stroke={drawCursorSnap ? '#ecfeff' : 'none'} strokeWidth="0.025" />}
              </g>
            )}
          </svg>

          {showAreaDetails && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[2px]">
              <section className="w-full max-w-[360px] rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-2xl" aria-label="Name new room area">
                <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-orange-600">{drawTargetRoomId ? 'Existing room boundary corrected' : 'New area boundary complete'}</div>
                <h3 className="mt-1 text-lg font-bold">{drawTargetRoomId ? 'Update room definition' : 'Name this room'}</h3>
                <p className="mt-1 text-xs leading-5 text-slate-500">{drawTargetRoomId ? 'This updates the selected IFC room boundary in place. Its room identity is retained and the original IFC geometry is untouched.' : 'Your selected points form an enclosed area. Add a room name and type before saving it.'}</p>
                <div className="mt-4 space-y-3">
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-slate-600">Room name</span>
                    <input autoFocus value={draftRoomName} onChange={(event) => { setDraftRoomName(event.target.value); setValidationMessage(''); }} maxLength={120} placeholder="e.g. Living Room" className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100" />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-[11px] font-semibold text-slate-600">Room type</span>
                    <select value={draftRoomType} onChange={(event) => setDraftRoomType(event.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-400">
                      {ROOM_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  {!jobId && !drawTargetRoomId && (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                      <input type="checkbox" checked={draftGenerateGeometry} onChange={(event) => setDraftGenerateGeometry(event.target.checked)} className="mt-0.5 accent-orange-500" />
                      <span>
                        <span className="block text-xs font-semibold text-slate-700">Generate 3D walls and floor</span>
                        <span className="mt-0.5 block text-[10px] leading-4 text-slate-500">Only for a new standalone sketch. Imported IFC room editing never generates duplicate building geometry.</span>
                      </span>
                    </label>
                  )}
                  {(jobId || drawTargetRoomId) && <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[10px] leading-4 text-sky-800">This saves a room-definition override only. The existing IFC walls, slabs and openings remain unchanged.</div>}
                  <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <span className="text-slate-500">Calculated area</span>
                    <strong className="tabular-nums text-slate-800">{polygonArea(drawPoints).toFixed(2)} m²</strong>
                  </div>
                </div>
                {validationMessage && <div className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{validationMessage}</div>}
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => { setShowAreaDetails(false); setStatusMessage('Continue placing points or finish the area again.'); }} className="flex-1 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Back to points</button>
                  <button type="button" onClick={createRoom} disabled={!draftRoomName.trim()} className="flex-1 rounded-lg bg-orange-500 px-3 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-40"><Check size={13} className="mr-1 inline" /> {drawTargetRoomId ? 'Update room' : 'Create room'}</button>
                </div>
              </section>
            </div>
          )}

          <div className="absolute bottom-[58px] left-1/2 z-10 -translate-x-1/2">
            <EditorViewSwitcher mode="2d" onChange={(mode) => { if (mode === '3d') onSwitchTo3D?.(); }} isDarkMode={false} />
          </div>

          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white/95 px-3 py-2 text-[11px] text-slate-600 shadow-lg">
            <span className="flex items-center gap-2"><Ruler size={13} /> {statusMessage}</span>
            <span className="font-semibold">{planIsAligned ? (snapToIfc ? 'IFC mesh sections · wall snapping on' : 'IFC mesh sections · wall snapping off') : 'Room-boundary fallback · metres'}</span>
          </div>
        </main>

        <aside className={`flex w-[280px] shrink-0 flex-col border-l ${panelClass}`}>
          <div className="border-b border-inherit px-4 py-3">
            <div className={`text-[10px] font-bold uppercase tracking-[0.16em] ${mutedClass}`}>Properties</div>
            <div className="mt-1 text-sm font-semibold">{selectedRoom ? 'Room region' : 'No selection'}</div>
          </div>
          {selectedRoom ? (
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              <div className="space-y-1.5">
                <label className={`text-[11px] font-semibold ${mutedClass}`}>Room name</label>
                <input className={fieldClass} value={selectedRoom.name} maxLength={120} onChange={(event) => updateSelectedMetadata({ name: event.target.value })} placeholder="Enter room name" />
              </div>
              <div className="space-y-1.5">
                <label className={`text-[11px] font-semibold ${mutedClass}`}>Room type</label>
                <select className={fieldClass} value={ROOM_TYPES.some(([value]) => value === selectedRoom.type) ? selectedRoom.type : 'customized'} onChange={(event) => updateSelectedMetadata({ type: event.target.value })}>
                  {ROOM_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className={`rounded-xl border p-3 ${dark ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
                  <div className={`text-[10px] ${mutedClass}`}>Area</div>
                  <div className="mt-1 text-sm font-bold tabular-nums">{formatBoundaryArea(selectedRoom.boundary)}</div>
                </div>
                <div className={`rounded-xl border p-3 ${dark ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
                  <div className={`text-[10px] ${mutedClass}`}>Vertices</div>
                  <div className="mt-1 text-sm font-bold tabular-nums">{selectedRoom.boundary.outer.length}</div>
                </div>
              </div>
              <div className={`rounded-xl border p-3 ${dark ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
                <div className={`text-[10px] font-bold uppercase tracking-wider ${mutedClass}`}>Source</div>
                <div className="mt-1 flex items-center gap-2 text-xs font-semibold">
                  <CircleDot size={13} className={selectedRoom.source === 'manual' ? 'text-orange-400' : 'text-sky-400'} />
                  {selectedRoom.source === 'manual' ? 'Manually drawn' : 'Detected from IFC'}
                </div>
                <div className={`mt-1 text-[10px] ${mutedClass}`}>{selectedLevelLabel(selectedRoom)} · Revision {selectedRoom.revision}</div>
                {selectedRoom.isBoundaryOverride && <div className="mt-2 rounded-md bg-orange-500/10 px-2 py-1.5 text-[10px] text-orange-300">User boundary override is saved for this room.</div>}
              </div>
              {selectedRoom.source === 'manual' && (
                <>
                  <div className={`space-y-3 rounded-xl border p-3 ${dark ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
                    <div>
                      <div className="text-xs font-semibold">3D geometry</div>
                      <p className={`mt-1 text-[10px] leading-4 ${mutedClass}`}>Changes regenerate the room's floor slab and perimeter walls in the 3D scene.</p>
                    </div>
                    <label className="flex items-center justify-between gap-3 text-xs">
                      <span>Generate walls and floor</span>
                      <input type="checkbox" checked={selectedRoom.generateGeometry !== false} onChange={(event) => updateSelectedMetadata({ generateGeometry: event.target.checked })} className="h-4 w-4 accent-orange-500" />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        ['wallHeight', 'Wall height (m)', 0.5, 20, 0.1],
                        ['wallThickness', 'Wall thickness (m)', 0.05, 1, 0.01],
                        ['floorThickness', 'Floor thickness (m)', 0.02, 0.5, 0.01],
                      ].map(([field, label, min, max, step]) => {
                        const draftKey = `${selectedRoom.id}:${field}`;
                        const committedValue = selectedRoom[field] ?? (field === 'wallHeight' ? 3 : field === 'wallThickness' ? 0.15 : 0.12);
                        const inputValue = Object.prototype.hasOwnProperty.call(geometryDrafts, draftKey)
                          ? geometryDrafts[draftKey]
                          : committedValue;
                        return (
                          <label key={field} className={`space-y-1 text-[10px] ${field === 'floorThickness' ? 'col-span-2' : ''}`}>
                            <span className={mutedClass}>{label}</span>
                            <input
                              type="number"
                              min={min}
                              max={max}
                              step={step}
                              value={inputValue}
                              onChange={(event) => {
                                const raw = event.target.value;
                                setGeometryDrafts((previous) => ({ ...previous, [draftKey]: raw }));
                                if (raw !== '' && raw !== '-' && !raw.endsWith('.') && Number.isFinite(Number(raw))) {
                                  updateSelectedMetadata({ [field]: Number(raw) });
                                }
                              }}
                              onBlur={() => setGeometryDrafts((previous) => ({ ...previous, [draftKey]: String(selectedRoom[field] ?? committedValue) }))}
                              disabled={selectedRoom.generateGeometry === false}
                              className={fieldClass}
                            />
                          </label>
                        );
                      })}
                    </div>
                    <div className={`rounded-lg px-2.5 py-2 text-[10px] leading-4 ${selectedRoom.generateGeometry === false ? 'bg-slate-500/10 text-slate-400' : 'bg-emerald-500/10 text-emerald-300'}`}>
                      {selectedRoom.generateGeometry === false ? 'Room region only. The imported 3D model remains unchanged.' : '3D floor and perimeter walls are generated from this boundary.'}
                    </div>
                  </div>
                  <button type="button" onClick={removeSelectedRoom} className={`${buttonBase} w-full border-rose-500/30 text-rose-300 hover:bg-rose-500/10`}><Trash2 size={14} /> Delete manual room</button>
                </>
              )}
              {selectedRoom.source !== 'manual' && (
                <div className={`rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-[10px] leading-4 ${dark ? 'text-sky-200/80' : 'text-sky-800'}`}>
                  <strong className="mb-1 block">Imported IFC room</strong>
                  Its original IFC geometry remains untouched. Use Redraw selected room to replace an inaccurate detected boundary with points snapped to the real IFC wall layout.
                </div>
              )}
            </div>
          ) : (
            <div className={`p-4 text-xs leading-5 ${mutedClass}`}>Choose a detected room or draw an enclosed area by placing points on the plan.</div>
          )}
          {validationMessage && <div className="border-t border-rose-500/20 bg-rose-500/5 px-4 py-3 text-[11px] text-rose-300">{validationMessage}</div>}
          <div className="border-t border-inherit p-3 text-[10px] text-slate-500">Sketch document v{documentState.schemaVersion} · Revision {documentState.revision}</div>
        </aside>
      </div>
    </div>
  );
}
