import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, DoorClosed, Grid3X3, MousePointer2, Move, Redo2, Ruler, Save,
  Trash2, Undo2, AppWindow as WindowIcon, ZoomIn, ZoomOut, X, Spline, RectangleHorizontal, Eye, EyeOff, Lock, Unlock,
} from 'lucide-react';
import { EditorViewSwitcher } from './EditorViewSwitcher';
import { loadCanonicalIfcFloorPlanPreview } from '../utils/ifcFloorPlanPreview';
import { API_BASE_URL } from '../engine/utils/constants';
import {
  getIfcPlanBounds, getIfcPlanForLevel, snapPointToIfcWall, isPointInsideIfcPlan, getNearestIfcWallDisplayStyle,
} from '../utils/ifcSketchPlan.mjs';
import {
  adoptCompatibleIfcWallsIntoSketchDocument, adoptIfcWallIntoSketchDocument,
  buildIfcWallAdoptionReport, inspectIfcWallAdoption,
} from '../utils/ifcWallAdoption.mjs';
import {
  createSketchDocumentFromDetectedRooms,
  getPolygonCentroid,
  getRoomBoundaryDraftPoints,
  getSketchBounds,
  normalizeSketchDocument,
  polygonArea,
  validateRoomBoundary,
  createManualSketchRoom,
  updateSketchRoomMetadata,
  updateSketchRoomBoundary,
  insertSketchRoomBoundaryPoint,
  removeSketchRoomBoundaryPoint,
} from '../utils/sketchDocument.mjs';
import { deriveRoomBoundaryFromIfcWalls } from '../utils/ifcWallRoomLoop.mjs';
import { getRoomPolygonCoverageRatio } from '../utils/roomNavigationModel.mjs';
import {
  createArcWall,
  createHostedOpening,
  createParametricWall,
  createRectangleWalls,
  deleteHostedOpening,
  deleteParametricWall,
  deriveClosedFacesFromWalls,
  distanceToParametricWall,
  moveParametricWall,
  resolvePlanPoint,
  syncWallDerivedRooms,
  tessellateWall,
  updateHostedOpening,
  updateParametricWall,
  wallLength,
  wallOutlinePolygon,
  wallPointAt,
  splitParametricWall,
  mergeParametricWalls,
  alignParametricWallDirection,
  flipParametricFloorPlan,
  splitRoomRegionByLine,
} from '../utils/parametricFloorPlan.mjs';

const TOOL_ITEMS = [
  ['select', 'Select', MousePointer2],
  ['defineRoom', 'Define room', Grid3X3],
  ['area', 'Room region', Grid3X3],
  ['wall', 'Straight wall', Ruler],
  ['rectangle', 'Rectangular room', RectangleHorizontal],
  ['arc', 'Arc wall', Spline],
  ['door', 'Door', DoorClosed],
  ['window', 'Window', WindowIcon],
  ['opening', 'Opening', DoorClosed],
  ['splitWall', 'Split wall', Spline],
  ['mergeWall', 'Merge walls', Grid3X3],
  ['alignWall', 'Align wall', Move],
  ['measure', 'Measure', Ruler],
  ['splitArea', 'Split area', RectangleHorizontal],
];
const WALL_TYPES = [
  ['interior', 'Interior wall'], ['exterior', 'Exterior wall'], ['partition', 'Partition'],
  ['structural', 'Structural wall'], ['custom', 'Custom wall'],
];
const ROOM_TYPES = [
  ['customized', 'Customized'], ['living-room', 'Living room'], ['dining-room', 'Dining room'],
  ['kitchen', 'Kitchen'], ['bedroom', 'Bedroom'], ['bathroom', 'Bathroom'], ['study', 'Study'],
  ['storage', 'Storage'], ['corridor', 'Corridor'], ['balcony', 'Balcony'], ['office', 'Office'],
];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const num = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const fmt = (value) => Number(value || 0).toFixed(2);
const pathFromPoints = (points, close = false) => {
  if (!Array.isArray(points) || points.length < 2) return '';
  return `${points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.z}`).join(' ')}${close ? ' Z' : ''}`;
};
const pathFromIfcSection = (sectionPath) => pathFromPoints(sectionPath?.points || [], Boolean(sectionPath?.closed));
const pointInPolygon = (point, ring) => {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    const crossRay = ((a.z > point.z) !== (b.z > point.z)) &&
      point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x;
    if (crossRay) inside = !inside;
  }
  return inside;
};
const pointInOrOnPolygon = (point, ring, tolerance = 0.06) => {
  if (pointInPolygon(point, ring)) return true;
  if (!Array.isArray(ring) || ring.length < 3) return false;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length2 = dx * dx + dz * dz;
    const ratio = length2 > 1e-10 ? clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / length2, 0, 1) : 0;
    const projected = { x: a.x + dx * ratio, z: a.z + dz * ratio };
    if (Math.hypot(point.x - projected.x, point.z - projected.z) <= tolerance) return true;
  }
  return false;
};

function findDetectedRoomByInteriorPoint(point, detectedRooms = [], levelId) {
  if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.z))) return null;
  const candidates = (Array.isArray(detectedRooms) ? detectedRooms : [])
    .filter((room) => String(room?.levelId || '') === String(levelId || '')
      && room?.regionKind !== 'semantic-zone'
      && pointInPolygon(point, room?.boundary?.outer || [])
      && !(Array.isArray(room?.boundary?.holes) ? room.boundary.holes : []).some((hole) => pointInPolygon(point, hole)))
    .sort((a, b) => Number(a.areaM2 || Infinity) - Number(b.areaM2 || Infinity));
  return candidates[0] || null;
}


function findRoomInteriorPoint(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const centroid = getPolygonCentroid(ring);
  if (centroid && pointInPolygon(centroid, ring)) return centroid;

  let minX = Infinity; let maxX = -Infinity;
  let minZ = Infinity; let maxZ = -Infinity;
  ring.forEach((point) => {
    minX = Math.min(minX, Number(point.x)); maxX = Math.max(maxX, Number(point.x));
    minZ = Math.min(minZ, Number(point.z)); maxZ = Math.max(maxZ, Number(point.z));
  });
  let best = null;
  let bestClearance = -1;
  const count = 36;
  for (let ix = 0; ix < count; ix += 1) {
    for (let iz = 0; iz < count; iz += 1) {
      const point = {
        x: minX + ((ix + 0.5) / count) * (maxX - minX),
        z: minZ + ((iz + 0.5) / count) * (maxZ - minZ),
      };
      if (!pointInPolygon(point, ring)) continue;
      let clearance = Infinity;
      for (let index = 0; index < ring.length; index += 1) {
        const a = ring[index]; const b = ring[(index + 1) % ring.length];
        const dx = b.x - a.x; const dz = b.z - a.z;
        const length2 = dx * dx + dz * dz;
        const t = length2 > 1e-12
          ? clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / length2, 0, 1)
          : 0;
        clearance = Math.min(clearance, Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t)));
      }
      if (clearance > bestClearance) {
        best = point;
        bestClearance = clearance;
      }
    }
  }
  return best;
}

function findDetectedRoomByBoundaryOverlap(boundary, detectedRooms = [], levelId) {
  const ring = boundary?.outer || boundary;
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const candidates = (Array.isArray(detectedRooms) ? detectedRooms : [])
    .filter((room) => String(room?.levelId || '') === String(levelId || '')
      && room?.regionKind !== 'semantic-zone'
      && Array.isArray(room?.boundary?.outer)
      && room.boundary.outer.length >= 3)
    .map((room) => {
      const detectedInAuthored = getRoomPolygonCoverageRatio(room.boundary.outer, ring);
      const authoredInDetected = getRoomPolygonCoverageRatio(ring, room.boundary.outer);
      return { room, score: Math.max(detectedInAuthored, authoredInDetected), detectedInAuthored, authoredInDetected };
    })
    .filter((candidate) => candidate.score >= 0.58)
    .sort((a, b) => b.score - a.score
      || Math.abs(Number(a.room.areaM2 || 0) - polygonArea(ring)) - Math.abs(Number(b.room.areaM2 || 0) - polygonArea(ring)));
  return candidates[0]?.room || null;
}

function findDetectedRoomByBoundaryWalls(wallGlobalIds, detectedRooms = [], levelId) {
  const selected = new Set((Array.isArray(wallGlobalIds) ? wallGlobalIds : []).map((id) => String(id || '')).filter(Boolean));
  if (selected.size < 3) return null;
  const candidates = (Array.isArray(detectedRooms) ? detectedRooms : [])
    .filter((room) => String(room?.levelId || '') === String(levelId || '') && room?.regionKind !== 'semantic-zone')
    .map((room) => {
      const sourceIds = new Set((room?.boundaryWallGlobalIds || []).map((id) => String(id || '')).filter(Boolean));
      const matches = [...selected].filter((id) => sourceIds.has(id)).length;
      return { room, matches, sourceSize: sourceIds.size };
    })
    .filter((candidate) => {
      const denominator = Math.min(selected.size, candidate.sourceSize);
      return candidate.matches >= Math.min(3, denominator) && denominator > 0 && candidate.matches / denominator >= 0.5;
    })
    .sort((a, b) => {
      const scoreA = a.matches / Math.min(selected.size, a.sourceSize);
      const scoreB = b.matches / Math.min(selected.size, b.sourceSize);
      return scoreB - scoreA || b.matches - a.matches;
    });
  if (!candidates.length) return null;
  if (candidates.length > 1) {
    const firstScore = candidates[0].matches / Math.min(selected.size, candidates[0].sourceSize);
    const secondScore = candidates[1].matches / Math.min(selected.size, candidates[1].sourceSize);
    if (Math.abs(firstScore - secondScore) < 1e-6 && candidates[0].matches === candidates[1].matches) return null;
  }
  return candidates[0].room;
}

const resolvePhysicalRoomMetadata = (room, detectedRooms = []) => {
  const existing = room?.metadata || {};
  if (Array.isArray(existing.physicalRoomBoundary?.outer) && existing.physicalRoomBoundary.outer.length >= 3) {
    return {
      physicalRoomId: existing.physicalRoomId || existing.parentRoomId || room?.id || null,
      physicalRoomSourceId: existing.physicalRoomSourceId || room?.sourceRoomId || null,
      physicalRoomBoundary: existing.physicalRoomBoundary,
      physicalRoomBoundaryWallGlobalIds: existing.physicalRoomBoundaryWallGlobalIds || room?.boundaryWallGlobalIds || [],
      physicalRoomFloorY: existing.physicalRoomFloorY ?? room?.floorY ?? null,
      physicalRoomCeilingY: existing.physicalRoomCeilingY ?? room?.recommendedCeilingY ?? null,
    };
  }

  const directSourceId = String(room?.sourceRoomId || '').trim();
  let host = directSourceId ? detectedRooms.find((candidate) => (
    String(candidate?.id || '') === directSourceId
    || String(candidate?.navigationRoomId || '') === directSourceId
  )) : null;

  if (!host && Array.isArray(room?.boundary?.outer) && room.boundary.outer.length >= 3) {
    const center = getPolygonCentroid(room.boundary.outer);
    const candidates = detectedRooms.filter((candidate) => {
      if (String(candidate?.levelId || '') !== String(room?.levelId || '')) return false;
      if (!Array.isArray(candidate?.boundary?.outer) || candidate.boundary.outer.length < 3) return false;
      if (candidate.regionKind === 'semantic-zone') return false;
      if (!pointInPolygon(center, candidate.boundary.outer)) return false;
      // Do not assign one physical host when a newly drawn region crosses
      // multiple IFC room boundaries. The user can still edit that region,
      // but room-only visibility will use its own outline until partitioning.
      return room.boundary.outer.every((point) => pointInOrOnPolygon(point, candidate.boundary.outer, 0.10));
    });
    candidates.sort((a, b) => Number(a.areaM2 || a.area || Infinity) - Number(b.areaM2 || b.area || Infinity));
    host = candidates[0] || null;
  }

  if (!host || !Array.isArray(host.boundary?.outer) || host.boundary.outer.length < 3) return {};
  return {
    physicalRoomId: String(host.id || host.navigationRoomId),
    physicalRoomSourceId: String(host.id || host.navigationRoomId),
    physicalRoomBoundary: host.boundary,
    physicalRoomBoundaryWallGlobalIds: host.boundaryWallGlobalIds || [],
    physicalRoomFloorY: host.floorY ?? host.floorElevation ?? null,
    physicalRoomCeilingY: host.recommendedCeilingY ?? host.ceilingElevation ?? null,
  };
};
const wallBoundsPath = (wall) => pathFromPoints(wallOutlinePolygon(wall), true);

function findWallHit(point, walls, tolerance) {
  let best = null;
  for (const wall of walls) {
    const hit = distanceToParametricWall(point, wall);
    if (hit.distance <= tolerance && (!best || hit.distance < best.hit.distance)) best = { wall, hit };
  }
  return best;
}

function distanceToSectionSegment(point, segment) {
  const dx = segment.b.x - segment.a.x;
  const dz = segment.b.z - segment.a.z;
  const length2 = dx * dx + dz * dz;
  if (length2 < 1e-10) return { distance: Math.hypot(point.x - segment.a.x, point.z - segment.a.z), offset: 0 };
  const ratio = clamp(((point.x - segment.a.x) * dx + (point.z - segment.a.z) * dz) / length2, 0, 1);
  const projected = { x: segment.a.x + dx * ratio, z: segment.a.z + dz * ratio };
  return { distance: Math.hypot(point.x - projected.x, point.z - projected.z), offset: ratio * Math.sqrt(length2) };
}

function findIfcWallSectionHit(point, sections = [], tolerance = 0.2) {
  let best = null;
  for (const section of sections) {
    if (!section?.globalId) continue;
    for (const segment of section.segments || []) {
      const hit = distanceToSectionSegment(point, segment);
      if (hit.distance <= tolerance && (!best || hit.distance < best.distance)) best = { section, ...hit };
    }
  }
  return best;
}

function worldBoundsFromPlan(plan, fallback) {
  if (plan?.geometryBounds) {
    const { minX, maxX, minZ, maxZ } = plan.geometryBounds;
    const width = Math.max(2, maxX - minX);
    const height = Math.max(2, maxZ - minZ);
    const padding = Math.max(width, height) * 0.1 + 0.5;
    return { minX: minX - padding, maxX: maxX + padding, minZ: minZ - padding, maxZ: maxZ + padding, width: width + padding * 2, height: height + padding * 2 };
  }
  return fallback;
}

export function ParametricFloorPlanEditor({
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
  const [tool, setTool] = useState('select');
  const [selectedWallId, setSelectedWallId] = useState(null);
  const [selectedIfcWallGlobalId, setSelectedIfcWallGlobalId] = useState(null);
  const [selectedIfcRoomWallIds, setSelectedIfcRoomWallIds] = useState([]);
  const [roomPromptMode, setRoomPromptMode] = useState(null);
  const roomPromptSignatureRef = useRef('');
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const [roomBoundaryEditMode, setRoomBoundaryEditMode] = useState(false);
  const [roomBoundaryDraft, setRoomBoundaryDraft] = useState(null);
  const [selectedBoundaryPointIndex, setSelectedBoundaryPointIndex] = useState(null);
  const [selectedOpeningId, setSelectedOpeningId] = useState(null);
  const [activeLevelId, setActiveLevelId] = useState('');
  const [draftPoints, setDraftPoints] = useState([]);
  const [cursorPoint, setCursorPoint] = useState(null);
  const [cursorSnap, setCursorSnap] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [gridSnap, setGridSnap] = useState(true);
  const [wallSnap, setWallSnap] = useState(true);
  const [showIfcReference, setShowIfcReference] = useState(true);
  const [ifcReferenceTemporarilyHidden, setIfcReferenceTemporarilyHidden] = useState(false);
  const [ifcReferenceOpacity, setIfcReferenceOpacity] = useState(0.92);
  const [showExistingRooms, setShowExistingRooms] = useState(false);
  const [showHiddenWalls, setShowHiddenWalls] = useState(false);
  const [unitSystem, setUnitSystem] = useState('m');
  const [mergeSourceWallId, setMergeSourceWallId] = useState(null);
  const [alignTargetWallId, setAlignTargetWallId] = useState(null);
  const [measureResult, setMeasureResult] = useState(null);
  const [splitDistanceDraft, setSplitDistanceDraft] = useState('');
  const [status, setStatus] = useState('Choose a wall tool to start authoring a parametric floor plan.');
  const [error, setError] = useState('');
  const [ifcState, setIfcState] = useState({ status: 'idle', plan: null, error: '' });
  const [wallDraft, setWallDraft] = useState({ wallType: 'interior', thickness: 0.12, height: 3 });
  const [openingDraft, setOpeningDraft] = useState({ width: 0.9, height: 2.1, sillHeight: 0.9 });
  const [draftProperties, setDraftProperties] = useState({});
  const [roomDraft, setRoomDraft] = useState({ name: 'New Room', type: 'customized' });
  const [adoptionFeedback, setAdoptionFeedback] = useState(null);

  const documentState = useMemo(() => normalizeSketchDocument(sketchDocument), [sketchDocument]);
  const floorList = useMemo(() => {
    const source = documentState.levels.length ? documentState.levels : levels;
    return source.length ? source : [{ id: 'level_0', label: 'Level 1', elevationY: 0 }];
  }, [documentState.levels, levels]);
  const levelId = activeLevelId || floorList[0]?.id || 'level_0';
  const level = floorList.find((item) => String(item.id) === String(levelId)) || floorList[0];
  const levelElevation = num(level?.elevationY);
  const displayWalls = useMemo(() => documentState.walls.filter((wall) => String(wall.levelId) === String(levelId) && wall.deleted !== true), [documentState.walls, levelId]);
  const canvasWalls = useMemo(() => displayWalls.filter((wall) => wall.visible !== false || showHiddenWalls), [displayWalls, showHiddenWalls]);
  const displayOpenings = useMemo(() => documentState.openings.filter((opening) => canvasWalls.some((wall) => wall.id === opening.hostWallId)), [documentState.openings, canvasWalls]);
  const displayRooms = useMemo(() => documentState.rooms.filter((room) => String(room.levelId) === String(levelId)), [documentState.rooms, levelId]);
  const derivedFaces = useMemo(() => deriveClosedFacesFromWalls(canvasWalls, levelId), [canvasWalls, levelId]);
  const selectedWall = displayWalls.find((wall) => wall.id === selectedWallId) || null;
  const selectedRoom = displayRooms.find((room) => room.id === selectedRoomId) || null;
  // The editor's first render has no selected room and no boundary draft.
  // Optional chaining alone is not enough here: undefined === undefined is
  // true, which previously dereferenced roomBoundaryDraft.points on null.
  const selectedRoomBoundaryPoints = getRoomBoundaryDraftPoints(selectedRoom, roomBoundaryDraft);
  const selectedOpening = displayOpenings.find((opening) => opening.id === selectedOpeningId) || null;
  useEffect(() => {
    setRoomBoundaryEditMode(false);
    setRoomBoundaryDraft(null);
    setSelectedBoundaryPointIndex(null);
  }, [selectedRoomId]);
  const dimensionFactor = unitSystem === 'mm' ? 1000 : 1;
  const dimensionUnit = unitSystem === 'mm' ? 'mm' : 'm';
  const toDimension = (metres) => unitSystem === 'mm' ? Math.round(Number(metres || 0) * 1000) : Number(Number(metres || 0).toFixed(3));
  const fromDimension = (value) => num(value) / dimensionFactor;
  const fallbackBounds = useMemo(() => getSketchBounds(displayRooms), [displayRooms]);
  const activeIfcPlan = useMemo(() => getIfcPlanForLevel(ifcState.plan, floorList, levelId), [ifcState.plan, floorList, levelId]);
  const roomDefinitionWallSections = useMemo(() => ([
    ...activeIfcPlan.wallSections.map((section) => ({ ...section, source: 'ifc' })),
    ...canvasWalls.filter((wall) => wall.kind === 'line').map((wall) => ({
      globalId: `parametric:${wall.id}`,
      name: `${wall.wallType || 'Authored'} wall`,
      ifcType: 'ParametricWall',
      source: 'parametric',
      paths: [{ closed: true, points: wallOutlinePolygon(wall) }],
    })),
  ]), [activeIfcPlan.wallSections, canvasWalls]);
  const sourceWallMeshes = ifcState.plan?.wallMeshes || [];
  const selectedIfcWallSection = activeIfcPlan.wallSections.find((section) => String(section.globalId) === String(selectedIfcWallGlobalId)) || null;
  const selectedIfcWallAdoptionSection = selectedIfcWallSection
    ? activeIfcPlan.wallAdoptionSections.find((section) => String(section.globalId) === String(selectedIfcWallSection.globalId)) || selectedIfcWallSection
    : null;
  const selectedIfcWallMesh = selectedIfcWallAdoptionSection ? sourceWallMeshes.find((mesh) => String(mesh.globalId) === String(selectedIfcWallAdoptionSection.globalId)) || null : null;
  const selectedIfcWallInspection = selectedIfcWallAdoptionSection ? inspectIfcWallAdoption(selectedIfcWallAdoptionSection, selectedIfcWallMesh, levelElevation) : null;
  const wallAdoptionReport = useMemo(
    () => buildIfcWallAdoptionReport(activeIfcPlan.wallAdoptionSections, sourceWallMeshes, documentState, levelElevation),
    [activeIfcPlan.wallAdoptionSections, sourceWallMeshes, documentState, levelElevation],
  );
  const editedIfcWallIds = useMemo(() => new Set(documentState.walls.filter((wall) => wall.source === 'ifc' && wall.adopted && (wall.geometryEdited || wall.deleted || wall.visible === false)).map((wall) => String(wall.sourceGlobalId))), [documentState.walls]);
  const baseBounds = useMemo(() => worldBoundsFromPlan(activeIfcPlan, fallbackBounds) || getIfcPlanBounds(activeIfcPlan, fallbackBounds), [activeIfcPlan, fallbackBounds]);
  const viewBox = useMemo(() => {
    const cx = (baseBounds.minX + baseBounds.maxX) / 2;
    const cz = (baseBounds.minZ + baseBounds.maxZ) / 2;
    const width = baseBounds.width / zoom;
    const height = baseBounds.height / zoom;
    return `${cx - width / 2} ${cz - height / 2} ${width} ${height}`;
  }, [baseBounds, zoom]);
  const isIfcReady = ifcState.status === 'ready' && activeIfcPlan.hasPreciseWallSections;
  const wallRoomPreview = useMemo(() => (
    selectedIfcRoomWallIds.length > 0
      ? deriveRoomBoundaryFromIfcWalls(roomDefinitionWallSections, selectedIfcRoomWallIds)
      : null
  ), [roomDefinitionWallSections, selectedIfcRoomWallIds]);
  // Key the prompt to the actual proposed polygon, not the selected IFC IDs.
  // While the user chooses "Continue selecting walls", extra fragments that
  // do not change the current room outline must not reopen the modal repeatedly.
  const roomBoundarySignature = useMemo(
    () => Array.isArray(wallRoomPreview?.boundary)
      ? `${levelId}|${wallRoomPreview.boundary.map((point) => `${Number(point.x).toFixed(3)},${Number(point.z).toFixed(3)}`).join(';')}`
      : '',
    [levelId, wallRoomPreview?.boundary],
  );

  useEffect(() => {
    if (!open || tool !== 'defineRoom' || !wallRoomPreview?.boundary || !roomBoundarySignature) {
      if (!wallRoomPreview?.boundary || tool !== 'defineRoom') setRoomPromptMode(null);
      return;
    }
    if (roomPromptSignatureRef.current !== roomBoundarySignature) {
      roomPromptSignatureRef.current = roomBoundarySignature;
      setRoomPromptMode('decision');
      setError('');
    }
  }, [open, tool, wallRoomPreview?.boundary, roomBoundarySignature]);

  const ifcReferenceVisible = showIfcReference && !ifcReferenceTemporarilyHidden;
  const dark = isDarkMode;
  const shell = dark ? 'bg-slate-950 text-slate-100' : 'bg-slate-100 text-slate-900';
  const panel = dark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-white';
  const muted = dark ? 'text-slate-400' : 'text-slate-500';
  const field = `w-full rounded-lg border px-2.5 py-2 text-xs outline-none focus:border-orange-400 ${dark ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-200 bg-white text-slate-800'}`;
  const button = `flex items-center justify-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${dark ? 'border-slate-700 bg-slate-900 hover:border-slate-500' : 'border-slate-200 bg-white hover:border-orange-300'}`;
  const activeButton = 'border-orange-400 bg-orange-500 text-white shadow-sm';

  useEffect(() => {
    if (!open) return undefined;
    setActiveLevelId((previous) => previous || floorList[0]?.id || 'level_0');
    const seeded = createSketchDocumentFromDetectedRooms(detectedRooms, floorList, sketchDocument, roomProperties);
    if (JSON.stringify(seeded) !== JSON.stringify(documentState)) onDocumentChange?.(seeded, { history: false, syncRoomProperties: true });
  }, [open, detectedRooms, floorList, sketchDocument, roomProperties, onDocumentChange]);

  useEffect(() => {
    if (!open || !jobId) {
      if (open) setIfcState({ status: 'unavailable', plan: null, error: 'Project IFC reference is unavailable.' });
      return undefined;
    }
    const controller = new AbortController();
    let cancelled = false;
    setIfcState({ status: 'loading', plan: null, error: '' });
    loadCanonicalIfcFloorPlanPreview({ jobId, apiBaseUrl: API_BASE_URL, expectedSourceSha256, signal: controller.signal })
      .then((plan) => {
        if (!cancelled) setIfcState({ status: 'ready', plan, error: '' });
      })
      .catch((loadError) => {
        if (!cancelled && loadError?.name !== 'AbortError') setIfcState({ status: 'error', plan: null, error: loadError?.message || 'Unable to load IFC underlay.' });
      });
    return () => { cancelled = true; controller.abort(); };
  }, [open, jobId, expectedSourceSha256]);

  useEffect(() => {
    if (!open) return undefined;
    setIfcReferenceTemporarilyHidden(false);
    const isTypingTarget = (target) => {
      const tag = String(target?.tagName || '').toUpperCase();
      return target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag);
    };
    const onKeyDown = (event) => {
      if (isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = String(event.key || '').toLowerCase();
      if (key === 'y') { event.preventDefault(); setIfcReferenceTemporarilyHidden(true); }
      if (key === 'p' && !event.repeat) { event.preventDefault(); setShowIfcReference((value) => !value); }
    };
    const onKeyUp = (event) => {
      if (String(event.key || '').toLowerCase() === 'y') setIfcReferenceTemporarilyHidden(false);
    };
    const onWindowBlur = () => setIfcReferenceTemporarilyHidden(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [open]);

  const commit = useCallback((next, options = {}) => {
    onDocumentChange?.(normalizeSketchDocument(next), options);
  }, [onDocumentChange]);

  const commitWallEdit = useCallback((next, level = levelId, options = {}) => {
    const withRooms = syncWallDerivedRooms(next, level);
    commit(withRooms, options);
  }, [commit, levelId]);

  const getWorldPoint = useCallback((event, orthogonalFrom = null, snapOptions = {}) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const matrix = svg.getScreenCTM?.();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(matrix.inverse());
    if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return null;
    const rect = svg.getBoundingClientRect();
    const worldPerPixel = Math.max(baseBounds.width / Math.max(1, rect.width), baseBounds.height / Math.max(1, rect.height)) / zoom;
    const tolerance = Math.max(0.03, worldPerPixel * 9);
    let pointValue = { x: local.x, z: local.y };
    if (gridSnap && !snapOptions.disableGridSnap) {
      const grid = 0.1;
      pointValue = { x: Math.round(pointValue.x / grid) * grid, z: Math.round(pointValue.z / grid) * grid };
    }
    if (orthogonalFrom) {
      const dx = Math.abs(pointValue.x - orthogonalFrom.x);
      const dz = Math.abs(pointValue.z - orthogonalFrom.z);
      pointValue = dx >= dz ? { ...pointValue, z: orthogonalFrom.z } : { ...pointValue, x: orthogonalFrom.x };
    }
    let snapped = false;
    if (!snapOptions.disableWallSnap && wallSnap && canvasWalls.length) {
      const snapWalls = snapOptions.excludeWallId ? canvasWalls.filter((wall) => wall.id !== snapOptions.excludeWallId) : canvasWalls;
      const result = resolvePlanPoint(pointValue, { walls: snapWalls, snapTolerance: tolerance, gridSize: 0 });
      pointValue = result.point;
      snapped ||= Boolean(result.snapped);
    }
    if (!snapOptions.disableIfcSnap && wallSnap && isIfcReady && activeIfcPlan.wallSegments?.length) {
      const result = snapPointToIfcWall(pointValue, activeIfcPlan.wallSegments, tolerance);
      if (result.snapped) { pointValue = result.point; snapped = true; }
    }
    return { point: pointValue, snapped };
  }, [baseBounds.width, baseBounds.height, zoom, gridSnap, wallSnap, canvasWalls, isIfcReady, activeIfcPlan.wallSegments]);

  const setToolMode = (nextTool) => {
    setTool(nextTool);
    setDraftPoints([]);
    setCursorPoint(null);
    setCursorSnap(false);
    setMeasureResult(null);
    setMergeSourceWallId(null);
    setAlignTargetWallId(null);
    if (nextTool !== 'defineRoom') setSelectedIfcRoomWallIds([]);
    setSplitDistanceDraft(nextTool === 'splitWall' && selectedWall ? String(toDimension(wallLength(selectedWall) / 2)) : '');
    setError('');
    if (nextTool === 'defineRoom') setStatus('Define room is active. Select the wall pieces around one room, then pick a point inside the preview to confirm which room you mean. Split fragments and doorway gaps are grouped automatically.');
    else if (nextTool === 'area') setStatus('Room region: click points inside the IFC floor footprint, then close the polygon and name the room.');
    else if (nextTool === 'wall') setStatus('Straight wall: click a start point, then an end point. Continue from the last endpoint to chain walls.');
    else if (nextTool === 'rectangle') setStatus('Rectangular room: click two opposite corners. Four connected walls will be created.');
    else if (nextTool === 'arc') setStatus('Arc wall: click start, a point on the curve, then the end point.');
    else if (nextTool === 'door' || nextTool === 'window' || nextTool === 'opening') setStatus(`Click an editable straight wall to host the ${nextTool}.`);
    else if (nextTool === 'splitWall') setStatus('Split wall: click the point where the selected straight wall should be divided.');
    else if (nextTool === 'mergeWall') {
      if (!selectedWallId) { setTool('select'); setError('Select the first wall, then choose Merge walls.'); return; }
      setMergeSourceWallId(selectedWallId);
      setStatus('Merge walls: click a collinear wall that shares an endpoint with the selected wall.');
    } else if (nextTool === 'alignWall') {
      if (!selectedWallId) { setTool('select'); setError('Select the wall to align first, then choose Align wall.'); return; }
      setAlignTargetWallId(selectedWallId);
      setStatus('Align wall: click a straight reference wall. The target moves onto its centreline while preserving length.');
    } else if (nextTool === 'measure') setStatus('Measure: click two points to measure the plan distance.');
    else if (nextTool === 'splitArea') {
      if (!selectedRoomId) { setTool('select'); setError('Select a room region first, then choose Split area.'); return; }
      setStatus('Split area: click two points inside the selected room or on its boundary to draw a dividing line.');
    } else setStatus('Select a wall or room to edit its properties.');
  };

  const createWallFromDraft = (start, end) => {
    const stylePoint = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 };
    const displayStyle = getNearestIfcWallDisplayStyle(activeIfcPlan, stylePoint, activeIfcPlan.defaultWallStyle);
    const result = createParametricWall(documentState, start, end, { ...wallDraft, levelId, baseY: 0, displayStyle });
    if (result.error) { setError(result.error); return; }
    commitWallEdit(result.document, levelId, { coalesceKey: 'parametric-wall-create' });
    setSelectedWallId(result.wall.id);
    setSelectedRoomId(null);
    setStatus(`Created ${result.wall.wallType} wall · ${fmt(wallLength(result.wall))} m.`);
    setError('');
  };

  const finishIfcWallRoom = () => {
    if (!wallRoomPreview?.boundary) {
      setError(wallRoomPreview?.error || 'Select the wall segments that enclose the room before creating it.');
      return;
    }
    const roomInteriorPoint = findRoomInteriorPoint(wallRoomPreview.boundary);
    if (!roomInteriorPoint) {
      setError('The selected wall loop has no safe interior point. Review the boundary before naming it.');
      return;
    }
    const wallGlobalIds = wallRoomPreview.wallGlobalIds;
    const sourceIfcWallGlobalIds = wallGlobalIds.filter((id) => !String(id).startsWith('parametric:'));
    const matchedDetectedRoom = findDetectedRoomByInteriorPoint(roomInteriorPoint, detectedRooms, levelId)
      || findDetectedRoomByBoundaryWalls(sourceIfcWallGlobalIds, detectedRooms, levelId)
      || findDetectedRoomByBoundaryOverlap(wallRoomPreview.boundary, detectedRooms, levelId);
    const physicalRoomBoundary = matchedDetectedRoom?.boundary || { outer: wallRoomPreview.boundary, holes: [] };
    const result = createManualSketchRoom(documentState, wallRoomPreview.boundary, levelId, {
      name: roomDraft.name,
      type: roomDraft.type,
      sourceRoomId: matchedDetectedRoom?.id || null,
      generateGeometry: true,
      geometryMode: 'floor-only',
      floorThickness: 0.025,
      displayStyle: activeIfcPlan.defaultSlabStyle,
      boundaryWallGlobalIds: wallGlobalIds,
      metadata: {
        sourceIfcSha256: ifcState.plan?.sourceSha256 || null,
        matchedDetectedRoomId: matchedDetectedRoom?.id || null,
        boundaryWallGlobalIds: wallGlobalIds,
        sourceIfcWallGlobalIds,
        authoringMode: 'ifc-wall-loop',
        roomInteriorPoint: { x: roomInteriorPoint.x, z: roomInteriorPoint.z },
        physicalRoomId: matchedDetectedRoom?.id || null,
        physicalRoomSourceId: matchedDetectedRoom?.id || null,
        physicalRoomBoundary,
        physicalRoomBoundaryWallGlobalIds: matchedDetectedRoom?.boundaryWallGlobalIds || wallGlobalIds,
        physicalRoomFloorY: matchedDetectedRoom?.floorY ?? null,
        physicalRoomCeilingY: matchedDetectedRoom?.recommendedCeilingY ?? null,
        wallLoopDiagnostics: wallRoomPreview.diagnostics,
      },
    });
    if (!result.room) {
      setError(result.validation?.reason || 'Could not create a room from the selected IFC walls.');
      return;
    }
    commit(result.document, { coalesceKey: `ifc-wall-loop-room:${result.room.id}` });
    setSelectedRoomId(result.room.id);
    setSelectedWallId(null);
    setSelectedIfcWallGlobalId(null);
    setSelectedIfcRoomWallIds([]);
    setRoomPromptMode(null);
    roomPromptSignatureRef.current = '';
    setSelectedOpeningId(null);
    setCursorPoint(null);
    setTool('select');
    setStatus(`Created ${result.room.name} from ${selectedIfcRoomWallIds.length} IFC wall segment(s), grouped into ${wallRoomPreview.diagnostics.wallRunCount} wall run(s) · ${wallRoomPreview.areaM2.toFixed(2)} m².${matchedDetectedRoom ? ' The matching detected room boundary was overridden.' : ' The source IFC geometry was not modified.'}`);
    setError('');
  };

  const finishRoomArea = () => {
    const validation = validateRoomBoundary(draftPoints);
    if (!validation.valid) { setError(validation.reason || 'Room boundary is invalid.'); return; }
    const result = createManualSketchRoom(documentState, draftPoints, levelId, {
      name: roomDraft.name,
      type: roomDraft.type,
      generateGeometry: true,
      geometryMode: 'floor-only',
      floorThickness: 0.025,
      displayStyle: activeIfcPlan.defaultSlabStyle,
      metadata: {
        authoringMode: 'ifc-area-region',
        sourceIfcSha256: ifcState.plan?.sourceSha256 || null,
        ...resolvePhysicalRoomMetadata({ boundary: { outer: draftPoints }, levelId }, detectedRooms),
      },
    });
    if (!result.room) { setError(result.validation?.reason || 'Could not create this room region.'); return; }
    commit(result.document, { coalesceKey: `ifc-room-region:${result.room.id}` });
    setSelectedRoomId(result.room.id);
    setSelectedWallId(null);
    setSelectedIfcWallGlobalId(null);
    setSelectedOpeningId(null);
    setDraftPoints([]);
    setCursorPoint(null);
    setTool('select');
    setStatus(`Created ${result.room.name} · ${polygonArea(result.room.boundary.outer).toFixed(2)} m². Existing IFC walls were not changed.`);
    setError('');
  };

  const finishSplitArea = (first, second) => {
    if (!selectedRoom) { setError('Select a room before splitting its area.'); return; }
    if (!pointInOrOnPolygon(first, selectedRoom.boundary.outer) || !pointInOrOnPolygon(second, selectedRoom.boundary.outer)) {
      setError('Place both split-line points inside the room or on its boundary.'); return;
    }
    const split = splitRoomRegionByLine(selectedRoom.boundary.outer, first, second);
    if (split.error) { setError(split.error); return; }
    const baseName = selectedRoom.name?.trim() || 'Room';
    const physicalRoomMetadata = resolvePhysicalRoomMetadata(selectedRoom, detectedRooms);
    const preservedPhysicalMetadata = {
      ...physicalRoomMetadata,
      authoringMode: 'split-area',
      parentRoomId: selectedRoom.id,
      sourceIfcSha256: ifcState.plan?.sourceSha256 || null,
    };
    const boundaryUpdate = updateSketchRoomBoundary(documentState, selectedRoom.id, split.regions[0]);
    if (!boundaryUpdate.validation?.valid) { setError(boundaryUpdate.validation?.reason || 'The first room region is invalid.'); return; }
    const namedFirst = updateSketchRoomMetadata(boundaryUpdate.document, selectedRoom.id, {
      name: `${baseName} A`,
      metadata: preservedPhysicalMetadata,
    });
    const createdSecond = createManualSketchRoom(namedFirst, split.regions[1], levelId, {
      name: `${baseName} B`, type: selectedRoom.type, generateGeometry: true,
      geometryMode: 'floor-only', floorThickness: 0.025,
      displayStyle: activeIfcPlan.defaultSlabStyle,
      metadata: preservedPhysicalMetadata,
    });
    if (!createdSecond.room) { setError(createdSecond.validation?.reason || 'Could not create the second room region.'); return; }
    commit(createdSecond.document, { coalesceKey: `split-area:${selectedRoom.id}` });
    setSelectedRoomId(createdSecond.room.id);
    setDraftPoints([]);
    setTool('select');
    setCursorPoint(null);
    setStatus(`Split ${baseName} into ${baseName} A (${split.areaM2[0].toFixed(2)} m²) and ${baseName} B (${split.areaM2[1].toFixed(2)} m²).`);
    setError('');
  };

  const flipActivePlan = (axis) => {
    const result = flipParametricFloorPlan(documentState, levelId, axis, activeIfcPlan.geometryBounds);
    if (result.error) { setError(result.error); return; }
    commitWallEdit(result.document, levelId, { coalesceKey: `flip-floor-plan:${levelId}:${axis}` });
    setSelectedWallId(null); setSelectedRoomId(null); setSelectedOpeningId(null);
    setStatus(`Flipped ${result.flippedWalls} editable walls across the ${axis === 'x' ? 'vertical' : 'horizontal'} centreline.`);
    setError('');
  };

  const handleCanvasClick = (event) => {
    if (event.detail > 1) return;
    const resolved = getWorldPoint(
      event,
      tool === 'wall' && draftPoints.length ? draftPoints[draftPoints.length - 1] : null,
      tool === 'defineRoom' ? { disableWallSnap: true, disableIfcSnap: true } : {},
    );
    if (!resolved?.point) return;
    const point = resolved.point;

    if (tool === 'defineRoom') {
      if (!isIfcReady && !canvasWalls.some((wall) => wall.kind === 'line')) { setError('Wait for IFC wall geometry to load or add straight walls before defining a room.'); return; }
      const hit = isIfcReady ? findIfcWallSectionHit(point, activeIfcPlan.wallSections, Math.max(0.24, 0.32 / zoom)) : null;
      const parametricHit = hit ? null : findWallHit(point, canvasWalls.filter((wall) => wall.kind === 'line'), Math.max(0.24, 0.32 / zoom));
      const globalId = hit?.section?.globalId
        ? String(hit.section.globalId)
        : parametricHit?.wall?.id ? `parametric:${parametricHit.wall.id}` : null;
      const selectedWallName = hit?.section?.name || hit?.section?.ifcType || (parametricHit ? `${parametricHit.wall.wallType} wall` : 'wall');
      if (!globalId) { setError('Click directly on an imported IFC wall or an authored straight wall.'); return; }
      if (selectedIfcRoomWallIds.includes(globalId)) {
        const next = selectedIfcRoomWallIds.filter((id) => id !== globalId);
        setSelectedIfcRoomWallIds(next);
        setRoomPromptMode(null);
        setStatus(`Removed ${selectedWallName} · ${next.length} wall pieces remain. Continue selecting the wall runs around the room.`);
        setError('');
      } else if (selectedIfcRoomWallIds.length >= 40) {
        setError('You have selected 40 wall segments. Clear unrelated selections before adding more.');
      } else {
        const next = [...selectedIfcRoomWallIds, globalId];
        setSelectedIfcRoomWallIds(next);
        setRoomPromptMode(null);
        setSelectedWallId(null);
        setSelectedIfcWallGlobalId(null);
        setSelectedRoomId(null);
        setSelectedOpeningId(null);
        setStatus(`${selectedWallName} selected · ${next.length} wall piece(s). When the green room boundary is ready, choose whether to name it or continue selecting walls.`);
        setError('');
      }
      return;
    }

    if (tool === 'area') {
      if (!isIfcReady) { setError('Wait for precise IFC geometry to load before drawing a room region.'); return; }
      if (!isPointInsideIfcPlan(point, activeIfcPlan, 0.12)) { setError('Place every room point inside the selected IFC floor footprint.'); return; }
      if (draftPoints.length >= 3 && Math.hypot(point.x - draftPoints[0].x, point.z - draftPoints[0].z) <= Math.max(0.08, baseBounds.width / 180 / zoom)) {
        finishRoomArea();
      } else {
        const next = [...draftPoints, point];
        setDraftPoints(next);
        setCursorSnap(Boolean(resolved.snapped));
        setStatus(`${next.length} boundary point${next.length === 1 ? '' : 's'} placed. Add more points or finish the room region.`);
        setError('');
      }
      return;
    }

    if (tool === 'measure') {
      if (!draftPoints.length) {
        setDraftPoints([point]);
        setCursorPoint(point);
        setMeasureResult(null);
        setStatus('Measurement start selected. Click the second point.');
      } else {
        const first = draftPoints[0];
        const measured = Math.hypot(point.x - first.x, point.z - first.z);
        setMeasureResult({ start: first, end: point, distance: measured });
        setDraftPoints([]);
        setCursorPoint(null);
        setStatus(`Measured ${toDimension(measured)} ${dimensionUnit}. Click again to measure another distance.`);
      }
      return;
    }

    if (tool === 'splitWall') {
      const hit = findWallHit(point, canvasWalls, 0.35 / zoom);
      if (!hit) { setError('Click directly on an editable straight wall to split it.'); return; }
      const result = splitParametricWall(documentState, hit.wall.id, hit.hit.offset);
      if (result.error) { setError(result.error); return; }
      commitWallEdit(result.document, levelId, { coalesceKey: `split-wall:${hit.wall.id}` });
      setSelectedWallId(result.walls[0].id);
      setTool('select');
      setStatus(`Split wall into two segments at ${fmt(hit.hit.offset)} m. Hosted openings were preserved.`);
      setError('');
      return;
    }

    if (tool === 'mergeWall') {
      const hit = findWallHit(point, canvasWalls, 0.35 / zoom);
      if (!hit) { setError('Click the adjoining wall to merge.'); return; }
      const result = mergeParametricWalls(documentState, mergeSourceWallId, hit.wall.id);
      if (result.error) { setError(result.error); return; }
      commitWallEdit(result.document, levelId, { coalesceKey: `merge-walls:${mergeSourceWallId}:${hit.wall.id}` });
      setSelectedWallId(result.wall.id);
      setTool('select');
      setStatus('Merged the two compatible collinear wall segments.');
      setError('');
      return;
    }

    if (tool === 'alignWall') {
      const hit = findWallHit(point, canvasWalls, 0.35 / zoom);
      if (!hit) { setError('Click a straight reference wall to align the selected wall.'); return; }
      const result = alignParametricWallDirection(documentState, alignTargetWallId, hit.wall.id);
      if (result.error) { setError(result.error); return; }
      commitWallEdit(result.document, levelId, { coalesceKey: `align-wall:${alignTargetWallId}:${hit.wall.id}` });
      setSelectedWallId(result.wall.id);
      setTool('select');
      setStatus('Aligned the wall to the reference centreline while preserving its length.');
      setError('');
      return;
    }

    if (tool === 'splitArea') {
      if (!selectedRoom) { setError('Select a room region before splitting it.'); return; }
      if (!draftPoints.length) {
        if (!pointInPolygon(point, selectedRoom.boundary.outer)) { setError('Start the split line inside the selected room.'); return; }
        setDraftPoints([point]);
        setCursorPoint(point);
        setStatus('Split start selected. Click a second point on the other side of the room.');
      } else {
        finishSplitArea(draftPoints[0], point);
      }
      return;
    }

    if (tool === 'wall') {
      if (!draftPoints.length) {
        setDraftPoints([point]);
        setCursorPoint(point);
        setStatus(`Wall start set at ${fmt(point.x)}, ${fmt(point.z)}. Click the end point.`);
      } else {
        createWallFromDraft(draftPoints[0], point);
        setDraftPoints([point]);
      }
      setCursorSnap(resolved.snapped);
      return;
    }

    if (tool === 'rectangle') {
      if (!draftPoints.length) {
        setDraftPoints([point]);
        setStatus('Opposite corner set. Click the second corner to create the four walls.');
      } else {
        const stylePoint = { x: (draftPoints[0].x + point.x) / 2, z: (draftPoints[0].z + point.z) / 2 };
        const displayStyle = getNearestIfcWallDisplayStyle(activeIfcPlan, stylePoint, activeIfcPlan.defaultWallStyle);
        const result = createRectangleWalls(documentState, draftPoints[0], point, { ...wallDraft, levelId, displayStyle });
        if (result.error) setError(result.error);
        else {
          commitWallEdit(result.document, levelId, { coalesceKey: 'parametric-rectangle-create' });
          setSelectedWallId(result.walls[0]?.id || null);
          setDraftPoints([]);
          setTool('select');
          setStatus(`Created a rectangular wall loop with ${result.walls.length} connected walls.`);
        }
      }
      return;
    }

    if (tool === 'arc') {
      const next = [...draftPoints, point];
      if (next.length < 3) {
        setDraftPoints(next);
        setStatus(`Arc point ${next.length} placed. ${3 - next.length} more point${next.length === 2 ? '' : 's'} required.`);
      } else {
        const displayStyle = getNearestIfcWallDisplayStyle(activeIfcPlan, next[1], activeIfcPlan.defaultWallStyle);
        const result = createArcWall(documentState, next[0], next[1], next[2], { ...wallDraft, levelId, displayStyle });
        if (result.error) setError(result.error);
        else {
          commitWallEdit(result.document, levelId, { coalesceKey: 'parametric-arc-create' });
          setSelectedWallId(result.wall.id);
          setDraftPoints([]);
          setTool('select');
          setStatus(`Created curved wall · radius ${fmt(result.wall.radius)} m.`);
        }
      }
      return;
    }

    if (tool === 'door' || tool === 'window' || tool === 'opening') {
      const hit = findWallHit(point, canvasWalls, 0.45);
      if (!hit) { setError('No adopted or authored straight wall found near this point. Select an IFC wall and adopt it first.'); return; }
      const result = createHostedOpening(documentState, hit.wall.id, hit.hit.offset, {
        kind: tool,
        width: openingDraft.width,
        height: openingDraft.height,
        sillHeight: tool === 'window' ? openingDraft.sillHeight : 0,
      });
      if (result.error) setError(result.error);
      else {
        commit(result.document, { coalesceKey: 'parametric-opening-create' });
        setSelectedWallId(hit.wall.id);
        setSelectedOpeningId(result.opening.id);
        setStatus(`Placed ${tool} on ${hit.wall.wallType} wall at ${fmt(hit.hit.offset)} m.`);
        setTool('select');
        setError('');
      }
      return;
    }

    const wallHit = findWallHit(point, canvasWalls, 0.25 / zoom);
    if (wallHit) {
      setSelectedWallId(wallHit.wall.id);
      setSelectedRoomId(null);
      setSelectedOpeningId(null);
      setSelectedIfcWallGlobalId(null);
      setStatus(`Selected ${wallHit.wall.wallType} ${wallHit.wall.kind} wall · ${fmt(wallLength(wallHit.wall))} m.`);
      setError('');
      return;
    }
    const ifcWallHit = isIfcReady ? findIfcWallSectionHit(point, activeIfcPlan.wallSections, 0.22 / zoom) : null;
    if (ifcWallHit) {
      const adopted = documentState.walls.find((wall) => wall.source === 'ifc' && wall.sourceGlobalId === ifcWallHit.section.globalId && wall.deleted !== true);
      if (adopted) {
        setSelectedWallId(adopted.id);
        setSelectedIfcWallGlobalId(null);
        setSelectedRoomId(null);
        setSelectedOpeningId(null);
        setStatus(`Selected adopted IFC wall ${adopted.sourceName || adopted.sourceGlobalId}. Edit its dimensions in Properties.`);
      } else {
        setSelectedIfcWallGlobalId(String(ifcWallHit.section.globalId));
        setSelectedWallId(null);
        setSelectedRoomId(null);
        setSelectedOpeningId(null);
        setStatus(`Selected original IFC wall ${ifcWallHit.section.name || ifcWallHit.section.ifcType}. Adopt it to edit in 2D.`);
      }
      setError('');
      return;
    }
    const roomCandidates = [...displayRooms.filter((room) => room.metadata?.generatedFromWalls === true), ...displayRooms.filter((room) => room.metadata?.generatedFromWalls !== true)];
    const roomHit = roomCandidates.find((room) => pointInPolygon(point, room.boundary?.outer || []));
    if (roomHit) {
      setSelectedRoomId(roomHit.id);
      setSelectedIfcWallGlobalId(null);
      setSelectedWallId(null);
      setSelectedOpeningId(null);
      setStatus(`Selected ${roomHit.name || 'Room'} · ${fmt(polygonArea(roomHit.boundary.outer))} m².`);
      return;
    }
    setSelectedWallId(null); setSelectedIfcWallGlobalId(null); setSelectedRoomId(null); setSelectedOpeningId(null);
  };

  const handlePointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) {
      if (['wall', 'rectangle', 'arc', 'area', 'measure', 'splitArea'].includes(tool) && draftPoints.length) {
        const base = tool === 'wall' ? draftPoints[draftPoints.length - 1] : null;
        const resolved = getWorldPoint(event, base);
        setCursorPoint(resolved?.point || null);
        setCursorSnap(Boolean(resolved?.snapped));
      }
      return;
    }
    if (drag.pointerId !== event.pointerId) return;

    if (drag.kind === 'room-vertex') {
      const resolved = getWorldPoint(event, null, {
        disableGridSnap: true,
        disableIfcSnap: true,
        disableWallSnap: true,
      });
      if (!resolved?.point) return;
      const nextPoints = drag.startPoints.map((point, index) => (
        index === drag.pointIndex ? resolved.point : point
      ));
      drag.latestPoints = nextPoints;
      setRoomBoundaryDraft({ roomId: drag.roomId, points: nextPoints });
      return;
    }

    const resolved = getWorldPoint(event, null, { excludeWallId: drag.wallId, disableIfcSnap: true, disableWallSnap: drag.kind === 'move' });
    if (!resolved?.point) return;
    drag.latestPoint = resolved.point;
    setCursorPoint(resolved.point);
  };

  const finishDrag = () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;

    if (drag.kind === 'room-vertex') {
      const points = Array.isArray(drag.latestPoints) ? drag.latestPoints : drag.startPoints;
      const result = updateSketchRoomBoundary(documentState, drag.roomId, points);
      if (result.validation?.valid) {
        commit(result.document, { coalesceKey: `room-boundary-edit:${drag.roomId}` });
        setRoomBoundaryDraft({ roomId: drag.roomId, points });
        setStatus(`Updated room boundary · ${polygonArea(points).toFixed(2)} m². Floor map and ceiling scope will use this outline.`);
        setError('');
      } else {
        setRoomBoundaryDraft(null);
        setError(result.validation?.reason || 'The edited room boundary is invalid. The previous outline was kept.');
      }
      setCursorPoint(null);
      return;
    }

    if (!drag.latestPoint) return;
    if (drag.kind === 'move') {
      const result = moveParametricWall(documentState, drag.wallId, drag.latestPoint.x - drag.startPoint.x, drag.latestPoint.z - drag.startPoint.z);
      if (!result.error) commitWallEdit(result.document, levelId, { coalesceKey: `parametric-wall-move:${drag.wallId}` });
    } else if (drag.kind === 'start' || drag.kind === 'end') {
      const result = updateParametricWall(documentState, drag.wallId, { [drag.kind]: drag.latestPoint });
      if (!result.error) commitWallEdit(result.document, levelId, { coalesceKey: `parametric-wall-endpoint:${drag.wallId}` });
      else setError(result.error);
    }
    setCursorPoint(null);
  };

  const beginRoomBoundaryVertexDrag = (event, room, pointIndex) => {
    if (tool !== 'select' || !roomBoundaryEditMode || !room?.id) return;
    const points = getRoomBoundaryDraftPoints(room, roomBoundaryDraft)
      .map((point) => ({ x: Number(point.x), z: Number(point.z) }));
    if (!Number.isInteger(pointIndex) || pointIndex < 0 || pointIndex >= points.length) return;
    event.stopPropagation();
    event.preventDefault();
    try { svgRef.current?.setPointerCapture?.(event.pointerId); } catch { /* optional */ }
    dragRef.current = {
      kind: 'room-vertex',
      roomId: room.id,
      pointIndex,
      pointerId: event.pointerId,
      startPoints: points,
      latestPoints: points,
    };
    setRoomBoundaryDraft({ roomId: room.id, points });
    setSelectedBoundaryPointIndex(pointIndex);
    setError('');
  };

  const insertRoomBoundaryVertex = (segmentIndex) => {
    if (!selectedRoom) return;
    const result = insertSketchRoomBoundaryPoint(documentState, selectedRoom.id, segmentIndex);
    if (!result.validation?.valid) {
      setError(result.validation?.reason || 'Could not add a point to this room boundary.');
      return;
    }
    commit(result.document, { coalesceKey: `room-boundary-add-point:${selectedRoom.id}` });
    const savedRoom = result.document.rooms.find((room) => room.id === selectedRoom.id);
    setRoomBoundaryDraft({ roomId: selectedRoom.id, points: (savedRoom?.boundary?.outer || []).map((point) => ({ ...point })) });
    setSelectedBoundaryPointIndex(result.insertedIndex);
    setStatus(`Added a boundary point. Drag it to expand or reshape ${selectedRoom.name || 'this room'}.`);
    setError('');
  };

  const removeSelectedRoomBoundaryVertex = () => {
    if (!selectedRoom || selectedBoundaryPointIndex == null) return;
    const result = removeSketchRoomBoundaryPoint(documentState, selectedRoom.id, selectedBoundaryPointIndex);
    if (!result.validation?.valid) {
      setError(result.validation?.reason || 'Could not remove this boundary point.');
      return;
    }
    commit(result.document, { coalesceKey: `room-boundary-remove-point:${selectedRoom.id}` });
    const savedRoom = result.document.rooms.find((room) => room.id === selectedRoom.id);
    setRoomBoundaryDraft({ roomId: selectedRoom.id, points: (savedRoom?.boundary?.outer || []).map((point) => ({ ...point })) });
    setSelectedBoundaryPointIndex(null);
    setStatus(`Removed a boundary point · ${polygonArea(result.document.rooms.find((room) => room.id === selectedRoom.id)?.boundary?.outer || []).toFixed(2)} m².`);
    setError('');
  };

  const beginWallDrag = (event, wall, kind, startPoint = null) => {
    if (tool !== 'select' || wall.locked || (wall.kind !== 'line' && kind !== 'move')) return;
    event.stopPropagation(); event.preventDefault();
    try { svgRef.current?.setPointerCapture?.(event.pointerId); } catch { /* optional */ }
    const resolved = getWorldPoint(event, null, { disableWallSnap: true, disableIfcSnap: true });
    const pointerStart = resolved?.point || startPoint || wallPointAt(wall, 0.5);
    dragRef.current = { wallId: wall.id, kind, pointerId: event.pointerId, startPoint: kind === 'move' ? pointerStart : (startPoint || resolved?.point || wall.start), latestPoint: null };
  };

  const adoptSelectedIfcWall = () => {
    if (!selectedIfcWallAdoptionSection) return;
    const result = adoptIfcWallIntoSketchDocument(documentState, selectedIfcWallAdoptionSection, selectedIfcWallMesh, levelElevation, levelId);
    if (result.error) { setError(result.error); return; }
    commit(result.document, { coalesceKey: `ifc-wall-adopt:${selectedIfcWallAdoptionSection.globalId}` });
    setSelectedWallId(result.wall.id);
    setSelectedIfcWallGlobalId(null);
    setSelectedRoomId(null);
    setSelectedOpeningId(null);
    setStatus(`Adopted ${result.wall.sourceName || 'IFC wall'} for parametric editing. Its original GlobalId and source material style are retained.`);
    setError('');
  };

  const adoptAllCompatibleIfcWalls = () => {
    const result = adoptCompatibleIfcWallsIntoSketchDocument(
      documentState,
      activeIfcPlan.wallAdoptionSections,
      sourceWallMeshes,
      levelElevation,
      levelId,
    );
    if (!result.created.length) {
      setAdoptionFeedback({ created: 0, skipped: result.report.counts.skipped, alreadyAdopted: result.report.counts.alreadyAdopted, rejected: result.report.rejected.slice(0, 5) });
      setStatus('No additional compatible IFC wall elements need adoption. Unsupported elements remain as original IFC references.');
      return;
    }
    commit(result.document, { coalesceKey: `ifc-wall-bulk-adopt:${levelId}` });
    setAdoptionFeedback({ created: result.created.length, skipped: result.report.counts.skipped, alreadyAdopted: result.report.counts.alreadyAdopted, rejected: result.report.rejected.slice(0, 5) });
    setSelectedWallId(null);
    setSelectedIfcWallGlobalId(null);
    setSelectedRoomId(null);
    setSelectedOpeningId(null);
    setStatus(`Imported ${result.created.length} compatible IFC wall elements for parametric editing. Original IFC geometry remains visible until each wall is changed.`);
    setError('');
  };

  const updateSelectedWall = (patch) => {
    if (!selectedWall) return;
    const result = updateParametricWall(documentState, selectedWall.id, patch);
    if (result.error) setError(result.error);
    else commitWallEdit(result.document, levelId, { coalesceKey: `parametric-wall-properties:${selectedWall.id}` });
  };
  const wallDraftKey = (key) => selectedWall ? `${selectedWall.id}:${key}` : key;
  const setWallNumericDraft = (key, value) => {
    if (!selectedWall) return;
    setDraftProperties((previous) => ({ ...previous, [wallDraftKey(key)]: value }));
  };
  const commitWallNumericDraft = (key, rawValue, fallback, buildPatch) => {
    if (!selectedWall) return;
    const parsed = Number(rawValue);
    const value = Number.isFinite(parsed) ? parsed : fallback;
    updateSelectedWall(buildPatch(value));
    const draftKey = wallDraftKey(key);
    setDraftProperties((previous) => {
      const next = { ...previous };
      delete next[draftKey];
      return next;
    });
  };
  const commitWallPointDraft = (endpoint, axis, rawValue) => {
    if (!selectedWall) return;
    const currentPoint = selectedWall[endpoint];
    const prefix = endpoint === 'start' ? 's' : 'e';
    const key = `${selectedWall.id}:${prefix}${axis}`;
    const parsed = rawValue === '' ? Number.NaN : Number(rawValue);
    if (!Number.isFinite(parsed)) {
      setDraftProperties((previous) => { const next = { ...previous }; delete next[key]; return next; });
      return;
    }
    const coordinate = fromDimension(parsed);
    updateSelectedWall({ [endpoint]: { ...currentPoint, [axis]: coordinate } });
    setDraftProperties((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };
  const splitSelectedWallAtDistance = (rawValue) => {
    if (!selectedWall) { setError('Select an editable wall before splitting by distance.'); return; }
    const parsed = rawValue === '' ? Number.NaN : Number(rawValue);
    if (!Number.isFinite(parsed)) { setError('Enter a valid split distance.'); return; }
    const result = splitParametricWall(documentState, selectedWall.id, fromDimension(parsed));
    if (result.error) { setError(result.error); return; }
    commitWallEdit(result.document, levelId, { coalesceKey: `split-wall:${selectedWall.id}` });
    setSelectedWallId(result.walls[0].id);
    setTool('select');
    setDraftPoints([]);
    setStatus(`Split wall at ${toDimension(fromDimension(parsed))} ${dimensionUnit}. Hosted openings were preserved.`);
    setError('');
  };

  const updateSelectedRoom = (patch) => {
    if (!selectedRoom) return;
    // The sketch document is authoritative; useProjectSync mirrors changed names
    // and types into every room-id/source-id alias used by the 3D navigator.
    commit(updateSketchRoomMetadata(documentState, selectedRoom.id, patch), { coalesceKey: `parametric-room-name:${selectedRoom.id}` });
  };
  const requestSave = useCallback(() => {
    const result = onSave?.();
    if (result && typeof result.catch === 'function') {
      result.catch((saveError) => setError(saveError?.message || 'Could not save the floor plan.'));
    }
  }, [onSave]);
  const updateSelectedOpening = (patch) => {
    if (!selectedOpening) return;
    const result = updateHostedOpening(documentState, selectedOpening.id, patch);
    if (result.error) setError(result.error);
    else commit(result.document, { coalesceKey: `parametric-opening-properties:${selectedOpening.id}` });
  };
  const deleteSelected = () => {
    if (selectedOpening) {
      commit(deleteHostedOpening(documentState, selectedOpening.id), { coalesceKey: `parametric-opening-delete:${selectedOpening.id}` });
      setSelectedOpeningId(null);
      setSelectedWallId(null);
    } else if (selectedWall) {
      const result = deleteParametricWall(documentState, selectedWall.id);
      if (!result.deleted) setError(result.error);
      else {
        commitWallEdit(result.document, levelId, { coalesceKey: `parametric-wall-delete:${selectedWall.id}` });
        setSelectedWallId(null); setStatus('Wall deleted. Enclosed room faces were recalculated.');
      }
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setDraftPoints([]); setCursorPoint(null); setTool('select'); setSelectedIfcRoomWallIds([]); setError('');
        setStatus('Drawing or wall selection cancelled. Select a wall or choose another tool.');
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault(); requestSave();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectedWall || selectedOpening) deleteSelected();
      } else if (event.key === 'Enter' && ['wall', 'rectangle', 'arc', 'measure', 'splitArea'].includes(tool)) {
        setDraftPoints([]); setCursorPoint(null); setTool('select');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, requestSave, selectedWall, selectedOpening, tool, documentState]);

  useEffect(() => {
    if (!open) return;
    if (selectedWallId && !displayWalls.some((wall) => wall.id === selectedWallId)) setSelectedWallId(null);
    if (selectedRoomId && !displayRooms.some((room) => room.id === selectedRoomId)) setSelectedRoomId(null);
    if (selectedOpeningId && !displayOpenings.some((opening) => opening.id === selectedOpeningId)) setSelectedOpeningId(null);
  }, [open, selectedWallId, selectedRoomId, selectedOpeningId, displayWalls, displayRooms, displayOpenings]);

  if (!open) return null;

  return (
    <div className={`fixed inset-0 z-[120] flex flex-col ${shell}`}>
      <header className={`flex h-[58px] shrink-0 items-center justify-between border-b px-4 ${panel}`}>
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" className={button} onClick={onClose}><ArrowLeft size={15} /></button>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">Parametric Floor Plan Editor</div>
            <div className={`text-[10px] ${muted}`}>{isIfcReady ? `IFC reference · ${activeIfcPlan.wallCount} wall elements · ${level?.label || levelId}` : `Authoring model · ${displayWalls.length} authored walls`}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`hidden rounded-full px-2.5 py-1 text-[10px] font-semibold sm:inline ${saveStatus === 'saved' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-amber-500/10 text-amber-400'}`}>{saveStatus === 'saved' ? 'All changes saved' : 'Unsaved changes'}</span>
          <button type="button" className={button} onClick={onUndo} disabled={!canUndo}><Undo2 size={14} /> Undo</button>
          <button type="button" className={button} onClick={onRedo} disabled={!canRedo}><Redo2 size={14} /> Redo</button>
          <button type="button" className="flex items-center gap-2 rounded-lg bg-orange-500 px-3 py-2 text-xs font-bold text-white hover:bg-orange-600" onClick={requestSave}><Save size={14} /> Save</button>
          <button type="button" className={button} onClick={onClose}><X size={14} /></button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className={`z-10 flex w-[248px] shrink-0 flex-col border-r ${panel}`}>
          <div className="border-b border-inherit p-3">
            <div className={`mb-2 text-[10px] font-bold uppercase tracking-wider ${muted}`}>Drawing tools</div>
            <div className="grid grid-cols-2 gap-2">
              {TOOL_ITEMS.map(([value, label, Icon]) => (
                <button key={value} type="button" disabled={(value === 'defineRoom' && !isIfcReady && !canvasWalls.some((wall) => wall.kind === 'line')) || (value === 'splitArea' && !selectedRoomId) || (['mergeWall', 'alignWall'].includes(value) && !selectedWallId)} onClick={() => setToolMode(value)} className={`${button} ${tool === value ? activeButton : ''} disabled:cursor-not-allowed disabled:opacity-35`}>
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" className={button} onClick={() => setGridSnap((value) => !value)}><Grid3X3 size={13} /> Grid {gridSnap ? 'On' : 'Off'}</button>
              <button type="button" className={`${button} ${wallSnap ? 'border-cyan-500/60 text-cyan-300' : ''}`} onClick={() => setWallSnap((value) => !value)}><Move size={13} /> Snap {wallSnap ? 'On' : 'Off'}</button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" className={button} onClick={() => flipActivePlan('x')}>↔ Flip X</button>
              <button type="button" className={button} onClick={() => flipActivePlan('z')}>↕ Flip Z</button>
            </div>
            <label className={`mt-2 flex items-center justify-between gap-2 text-[10px] ${muted}`}>Dimension units<select className={`${field} w-20 py-1.5`} value={unitSystem} onChange={(event) => { setUnitSystem(event.target.value); setDraftProperties({}); }}><option value="m">Metres</option><option value="mm">Millimetres</option></select></label>
          </div>
          <div className="space-y-2 border-b border-inherit p-3">
            <label className={`text-[10px] font-semibold ${muted}`}>Floor plan level</label>
            <select className={field} value={levelId} onChange={(event) => { setActiveLevelId(event.target.value); setAdoptionFeedback(null); setSelectedWallId(null); setSelectedIfcWallGlobalId(null); setSelectedIfcRoomWallIds([]); setSelectedRoomId(null); setSelectedOpeningId(null); setDraftPoints([]); setZoom(1); }}>
              {floorList.map((item) => <option key={item.id} value={item.id}>{item.label || item.id}</option>)}
            </select>
            <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={showIfcReference} onChange={(event) => setShowIfcReference(event.target.checked)} className="accent-orange-500" /> Show original IFC reference</label>
            {showIfcReference && <label className={`block pl-5 text-[10px] ${muted}`}>IFC reference opacity · {Math.round(ifcReferenceOpacity * 100)}%<input aria-label="IFC reference opacity" className="mt-1 w-full accent-orange-500" type="range" min="0.1" max="1" step="0.05" value={ifcReferenceOpacity} onChange={(event) => setIfcReferenceOpacity(Number(event.target.value))} /></label>}
            {showIfcReference && <div className={`pl-5 text-[9px] ${muted}`}>Hold Y to hide temporarily · Press P to toggle</div>}
            <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={showExistingRooms} onChange={(event) => setShowExistingRooms(event.target.checked)} className="accent-orange-500" /> Show imported room labels</label>
            <label className="flex items-center gap-2 text-[10px]"><input type="checkbox" checked={showHiddenWalls} onChange={(event) => setShowHiddenWalls(event.target.checked)} className="accent-orange-500" /> Show hidden walls</label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {isIfcReady && <div className={`mb-4 rounded-xl border p-3 ${dark ? 'border-cyan-500/30 bg-cyan-500/5' : 'border-cyan-200 bg-cyan-50'}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold">Existing IFC walls</div>
                  <div className={`mt-1 text-[10px] leading-4 ${muted}`}>Import compatible source wall elements as editable parametric records. This does not change the visible 3D model until an individual wall is edited.</div>
                </div>
                <span className="rounded-md bg-cyan-500/15 px-2 py-1 text-[10px] font-bold text-cyan-300">{wallAdoptionReport.counts.compatible} ready</span>
              </div>
              <div className={`mt-2 grid grid-cols-3 gap-1 text-center text-[10px] ${muted}`}>
                <div className="rounded-md bg-slate-900/40 p-2"><strong className="block text-sm text-emerald-400">{wallAdoptionReport.counts.compatible}</strong>Compatible</div>
                <div className="rounded-md bg-slate-900/40 p-2"><strong className="block text-sm">{wallAdoptionReport.counts.alreadyAdopted}</strong>Adopted</div>
                <div className="rounded-md bg-slate-900/40 p-2"><strong className="block text-sm text-amber-400">{wallAdoptionReport.counts.skipped}</strong>Review</div>
              </div>
              <button type="button" disabled={!wallAdoptionReport.counts.compatible} className="mt-2 w-full rounded-lg bg-cyan-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-40" onClick={adoptAllCompatibleIfcWalls}>
                Adopt all compatible walls
              </button>
              {adoptionFeedback && <div className={`mt-2 rounded-md p-2 text-[10px] leading-4 ${dark ? 'bg-slate-900 text-slate-300' : 'bg-white text-slate-600'}`}>
                Imported {adoptionFeedback.created}; already adopted {adoptionFeedback.alreadyAdopted}; kept as IFC reference {adoptionFeedback.skipped}.
                {adoptionFeedback.rejected.length > 0 && <details className="mt-1"><summary className="cursor-pointer font-semibold">Why some walls were skipped</summary><ul className="mt-1 list-disc space-y-1 pl-4">{adoptionFeedback.rejected.map((item, index) => <li key={`${item.section?.globalId || index}`}>{item.section?.name || item.section?.globalId || 'IFC wall'}: {item.reason}</li>)}</ul></details>}
              </div>}
              {wallAdoptionReport.rejected.length > 0 && <div className={`mt-2 text-[9px] leading-4 ${muted}`}>{wallAdoptionReport.rejected.length} wall element(s) need profile/opening review and will remain untouched.</div>}
            </div>}
            <div className={`mb-2 text-[10px] font-bold uppercase tracking-wider ${muted}`}>Wall defaults</div>
            <div className="space-y-2">
              <label className={`block text-[10px] ${muted}`}>Wall type<select className={`${field} mt-1`} value={wallDraft.wallType} onChange={(event) => setWallDraft((old) => ({ ...old, wallType: event.target.value }))}>{WALL_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className={`block text-[10px] ${muted}`}>Thickness ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 50 : 0.05} max={unitSystem === 'mm' ? 2000 : 2} step={unitSystem === 'mm' ? 5 : 0.01} value={toDimension(wallDraft.thickness)} onChange={(event) => setWallDraft((old) => ({ ...old, thickness: fromDimension(event.target.value) }))} /></label>
              <label className={`block text-[10px] ${muted}`}>Height ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 500 : 0.5} max={unitSystem === 'mm' ? 20000 : 20} step={unitSystem === 'mm' ? 50 : 0.1} value={toDimension(wallDraft.height)} onChange={(event) => setWallDraft((old) => ({ ...old, height: fromDimension(event.target.value) }))} /></label>
            </div>
            {(tool === 'door' || tool === 'window' || tool === 'opening') && <div className="mt-4 space-y-2"><div className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>{tool} defaults</div>
              <label className={`block text-[10px] ${muted}`}>Width ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 300 : 0.3} step={unitSystem === 'mm' ? 10 : 0.05} value={toDimension(openingDraft.width)} onChange={(event) => setOpeningDraft((old) => ({ ...old, width: fromDimension(event.target.value) }))} /></label>
              <label className={`block text-[10px] ${muted}`}>Height ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 300 : 0.3} step={unitSystem === 'mm' ? 10 : 0.05} value={toDimension(openingDraft.height)} onChange={(event) => setOpeningDraft((old) => ({ ...old, height: fromDimension(event.target.value) }))} /></label>
              {tool === 'window' && <label className={`block text-[10px] ${muted}`}>Sill height ({dimensionUnit})<input className={`${field} mt-1`} type="number" min="0" step={unitSystem === 'mm' ? 10 : 0.05} value={toDimension(openingDraft.sillHeight)} onChange={(event) => setOpeningDraft((old) => ({ ...old, sillHeight: fromDimension(event.target.value) }))} /></label>}
            </div>}
            <div className={`mt-4 rounded-xl border p-3 text-[10px] leading-4 ${dark ? 'border-cyan-500/25 bg-cyan-500/5 text-cyan-100/80' : 'border-cyan-200 bg-cyan-50 text-cyan-900'}`}>
              <strong className="mb-1 block">New authoring model</strong>
              Walls are editable objects. Rooms are calculated from closed wall loops. The imported IFC remains a reference until a source wall is explicitly replaced.
            </div>
            {tool === 'defineRoom' && <div className={`mt-3 rounded-xl border p-3 text-[10px] leading-4 ${dark ? 'border-orange-500/30 bg-orange-500/5 text-orange-100/80' : 'border-orange-200 bg-orange-50 text-orange-900'}`}>
              Room definition is active. Select wall pieces on the drawing; the room name, boundary check and Create button are shown in the Properties panel on the right.
            </div>}
          </div>
          <div className="border-t border-inherit p-3 text-[10px] text-slate-500">{displayWalls.length} parametric walls · {displayRooms.length} room records · {displayOpenings.length} openings</div>
        </aside>

        <main className="relative min-w-0 flex-1 bg-[#e8edf3]">
          <div className="absolute left-3 top-3 z-10 flex items-center gap-1 rounded-xl border border-slate-300 bg-white p-1 text-slate-700 shadow-lg">
            <button type="button" className="rounded-lg p-2 hover:bg-slate-100" onClick={() => setZoom((value) => clamp(value * 1.2, 0.15, 12))}><ZoomIn size={15} /></button>
            <span className="min-w-12 text-center text-[11px] font-semibold tabular-nums">{Math.round(zoom * 100)}%</span>
            <button type="button" className="rounded-lg p-2 hover:bg-slate-100" onClick={() => setZoom((value) => clamp(value / 1.2, 0.15, 12))}><ZoomOut size={15} /></button>
            <span className="mx-1 h-5 w-px bg-slate-200" />
            <button type="button" className="rounded-lg px-2 py-2 text-[11px] font-semibold hover:bg-slate-100" onClick={() => setZoom(1)}>Fit</button>
          </div>
          <svg
            ref={svgRef}
            className={`h-full w-full touch-none ${tool === 'select' ? 'cursor-default' : 'cursor-crosshair'}`}
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid meet"
            onClick={handleCanvasClick}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onDoubleClick={(event) => { event.preventDefault(); if (tool === 'area') finishRoomArea(); else if (tool === 'wall' && draftPoints.length) { setDraftPoints([]); setTool('select'); } }}
          >
            <defs>
              <pattern id="hci-parametric-grid-small" width="0.25" height="0.25" patternUnits="userSpaceOnUse"><path d="M .25 0 L 0 0 0 .25" fill="none" stroke="#d5dde6" strokeWidth="0.012" /></pattern>
              <pattern id="hci-parametric-grid-large" width="1" height="1" patternUnits="userSpaceOnUse"><rect width="1" height="1" fill="url(#hci-parametric-grid-small)" /><path d="M 1 0 L 0 0 0 1" fill="none" stroke="#c3cdd8" strokeWidth="0.02" /></pattern>
            </defs>
            <rect x={baseBounds.minX - 1000} y={baseBounds.minZ - 1000} width={baseBounds.width + 2000} height={baseBounds.height + 2000} fill="url(#hci-parametric-grid-large)" />
            {ifcReferenceVisible && isIfcReady && (
              <g pointerEvents="none" opacity={ifcReferenceOpacity}>
                {activeIfcPlan.slabSections.map((section) => section.paths.map((path, index) => <path key={`slab-${section.globalId || section.expressId}-${index}`} d={pathFromIfcSection(path)} fill={path.closed ? '#94a3b8' : 'none'} fillOpacity="0.08" stroke="#94a3b8" strokeWidth="0.018" vectorEffect="non-scaling-stroke" />))}
                {activeIfcPlan.wallSections.filter((section) => !editedIfcWallIds.has(String(section.globalId))).map((section) => section.paths.map((path, index) => {
                  const isSelected = String(section.globalId) === String(selectedIfcWallGlobalId) || selectedIfcRoomWallIds.includes(String(section.globalId));
                  const adoptedWall = displayWalls.find((wall) => wall.source === 'ifc' && wall.sourceGlobalId === section.globalId);
                  const diffuse = adoptedWall?.displayStyle?.diffuse || section.displayStyle?.diffuse || [0.36, 0.40, 0.45];
                  const stroke = isSelected ? '#f97316' : `rgb(${diffuse.map((value) => Math.round(value * 160)).join(',')})`;
                  return <path key={`ifc-${section.globalId || section.expressId}-${index}`} d={pathFromIfcSection(path)} fill={path.closed ? stroke : 'none'} fillOpacity={path.closed ? (isSelected ? 0.34 : 0.18) : 0} stroke={stroke} strokeWidth={isSelected ? '0.06' : '0.04'} vectorEffect="non-scaling-stroke"><title>{section.name || section.ifcType || 'IFC wall reference'}</title></path>;
                }))}
              </g>
            )}
            {wallRoomPreview?.boundary && <g pointerEvents="none">
              <path d={pathFromPoints(wallRoomPreview.boundary, true)} fill="#10b981" fillOpacity="0.16" stroke="#10b981" strokeWidth="0.07" strokeDasharray="0.18 0.08" vectorEffect="non-scaling-stroke" />
              <text x={getPolygonCentroid(wallRoomPreview.boundary).x} y={getPolygonCentroid(wallRoomPreview.boundary).z} textAnchor="middle" fontSize="0.18" fontWeight="700" fill="#047857" stroke="#fff" strokeWidth="0.055" paintOrder="stroke">Room preview · {wallRoomPreview.areaM2.toFixed(1)} m²</text>
            </g>}
            {displayRooms.filter((room) => {
              const authored = room.source === 'manual'
                || room.isBoundaryOverride === true
                || ['ifc-wall-loop', 'ifc-area-region', 'ifc-boundary-edit'].includes(room.metadata?.authoringMode);
              return authored || showExistingRooms || room.id === selectedRoomId;
            }).map((room) => {
              const authored = room.source === 'manual'
                || room.isBoundaryOverride === true
                || ['ifc-wall-loop', 'ifc-area-region', 'ifc-boundary-edit'].includes(room.metadata?.authoringMode);
              const points = getRoomBoundaryDraftPoints(room, roomBoundaryDraft);
              const centroid = getPolygonCentroid(points);
              const selected = room.id === selectedRoomId;
              const editing = selected && roomBoundaryEditMode && tool === 'select';
              const fill = selected ? '#fb923c' : authored ? '#f97316' : 'none';
              const fillOpacity = selected ? 0.28 : authored ? 0.13 : 0;
              const stroke = selected ? '#ea580c' : authored ? '#c2410c' : '#0ea5e9';
              return <g key={`room-overlay-${room.id}`}>
                <path
                  d={pathFromPoints(points, true)}
                  fill={fill}
                  fillOpacity={fillOpacity}
                  stroke={stroke}
                  strokeWidth={selected ? '0.06' : authored ? '0.03' : '0.035'}
                  strokeDasharray={!authored && !selected ? '0.14 0.1' : undefined}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
                <text x={centroid.x} y={centroid.z} textAnchor="middle" fontSize="0.16" fontWeight="700" fill={selected || authored ? '#9a3412' : '#0369a1'} stroke="#fff" strokeWidth="0.05" paintOrder="stroke" pointerEvents="none">{room.name}</text>
                {editing && points.map((point, index) => {
                  const next = points[(index + 1) % points.length];
                  const midpoint = { x: (point.x + next.x) / 2, z: (point.z + next.z) / 2 };
                  return <g key={`room-edit-handle-${room.id}-${index}`}>
                    <circle cx={midpoint.x} cy={midpoint.z} r="0.105" fill="#fff" stroke="#ea580c" strokeWidth="0.04" vectorEffect="non-scaling-stroke" className="cursor-pointer" onClick={(event) => { event.stopPropagation(); insertRoomBoundaryVertex(index); }}>
                      <title>Add a boundary point</title>
                    </circle>
                    <text x={midpoint.x} y={midpoint.z + 0.035} textAnchor="middle" fontSize="0.13" fontWeight="700" fill="#c2410c" pointerEvents="none">+</text>
                    <circle cx={point.x} cy={point.z} r="0.135" fill={selectedBoundaryPointIndex === index ? '#ea580c' : '#fff'} stroke="#c2410c" strokeWidth="0.045" vectorEffect="non-scaling-stroke" className="cursor-grab" onPointerDown={(event) => beginRoomBoundaryVertexDrag(event, room, index)}>
                      <title>Drag to expand or reshape the room</title>
                    </circle>
                  </g>;
                })}
              </g>;
            })}
            {derivedFaces.map((face) => {
              const matchingRoom = displayRooms.find((room) => room.metadata?.wallFaceKey === face.key);
              return <g key={`face-${face.key}`} pointerEvents="none"><path d={pathFromPoints(face.boundary.outer, true)} fill="#fbbf24" fillOpacity="0.13" stroke="#d97706" strokeOpacity="0.7" strokeWidth="0.018" strokeDasharray="0.12 0.08" vectorEffect="non-scaling-stroke" /><text x={face.centroid.x} y={face.centroid.z} textAnchor="middle" fontSize="0.17" fontWeight="700" fill="#92400e" stroke="#fff" strokeWidth="0.05" paintOrder="stroke">{matchingRoom?.name || `Room · ${face.areaM2.toFixed(1)} m²`}</text></g>;
            })}
            {canvasWalls.map((wall) => {
              const selected = wall.id === selectedWallId;
              const selectedForRoom = tool === 'defineRoom' && selectedIfcRoomWallIds.includes(`parametric:${wall.id}`);
              const points = tessellateWall(wall, 0.12);
              const outline = wallOutlinePolygon(wall);
              return <g key={wall.id}>
                <polygon points={outline.map((point) => `${point.x},${point.z}`).join(' ')} fill={selected || selectedForRoom ? '#fb923c' : wall.displayStyle?.diffuse ? `rgb(${wall.displayStyle.diffuse.map((value) => Math.round(value * 210)).join(',')})` : wall.wallType === 'exterior' ? '#69717a' : '#858b91'} fillOpacity={selected || selectedForRoom ? 0.95 : 0.88} stroke={selected || selectedForRoom ? '#c2410c' : '#4b5563'} strokeWidth={selected || selectedForRoom ? 0.055 : 0.025} vectorEffect="non-scaling-stroke" onClick={(event) => { if (tool === 'select') { event.stopPropagation(); setSelectedWallId(wall.id); setSelectedIfcWallGlobalId(null); setSelectedRoomId(null); setSelectedOpeningId(null); } }} className="cursor-pointer">
                  <title>{`${wall.wallType} wall · ${fmt(wallLength(wall))} m · ${Math.round(wall.thickness * 1000)} mm thick`}</title>
                </polygon>
                {selected && tool === 'select' && (wall.source !== 'ifc' || wall.adopted) && <g>
                  {wall.kind === 'line' && <>
                    <circle cx={wall.start.x} cy={wall.start.z} r="0.11" fill="#fff" stroke="#ea580c" strokeWidth="0.045" vectorEffect="non-scaling-stroke" className="cursor-grab" onPointerDown={(event) => beginWallDrag(event, wall, 'start')} />
                    <circle cx={wall.end.x} cy={wall.end.z} r="0.11" fill="#fff" stroke="#ea580c" strokeWidth="0.045" vectorEffect="non-scaling-stroke" className="cursor-grab" onPointerDown={(event) => beginWallDrag(event, wall, 'end')} />
                  </>}
                  <path d={pathFromPoints(points)} fill="none" stroke="#f97316" strokeWidth="0.055" vectorEffect="non-scaling-stroke" className="cursor-move" onPointerDown={(event) => beginWallDrag(event, wall, 'move')} />
                </g>}
              </g>;
            })}
            {displayOpenings.map((opening) => {
              const host = displayWalls.find((wall) => wall.id === opening.hostWallId);
              if (!host) return null;
              const length = wallLength(host);
              const first = host.kind === 'line'
                ? { x: host.start.x + ((host.end.x - host.start.x) * (opening.offset / length)), z: host.start.z + ((host.end.z - host.start.z) * (opening.offset / length)) }
                : host.start;
              const second = host.kind === 'line'
                ? { x: host.start.x + ((host.end.x - host.start.x) * ((opening.offset + opening.width) / length)), z: host.start.z + ((host.end.z - host.start.z) * ((opening.offset + opening.width) / length)) }
                : host.end;
              return <g key={opening.id} onClick={(event) => { event.stopPropagation(); setSelectedOpeningId(opening.id); setSelectedWallId(host.id); setSelectedRoomId(null); }} className="cursor-pointer">
                <line x1={first.x} y1={first.z} x2={second.x} y2={second.z} stroke={opening.id === selectedOpeningId ? '#f97316' : opening.kind === 'window' ? '#0891b2' : '#f8fafc'} strokeWidth={Math.max(0.06, host.thickness * 0.65)} vectorEffect="non-scaling-stroke" />
                <line x1={first.x} y1={first.z} x2={second.x} y2={second.z} stroke={opening.kind === 'window' ? '#0e7490' : '#475569'} strokeWidth="0.018" vectorEffect="non-scaling-stroke" />
              </g>;
            })}
            {draftPoints.length > 0 && <g pointerEvents="none">
              {tool === 'rectangle' && cursorPoint && <rect x={Math.min(draftPoints[0].x, cursorPoint.x)} y={Math.min(draftPoints[0].z, cursorPoint.z)} width={Math.abs(cursorPoint.x - draftPoints[0].x)} height={Math.abs(cursorPoint.z - draftPoints[0].z)} fill="#fb923c" fillOpacity="0.1" stroke="#ea580c" strokeWidth="0.04" strokeDasharray="0.14 0.1" vectorEffect="non-scaling-stroke" />}
              {tool === 'wall' && <path d={pathFromPoints([...draftPoints, ...(cursorPoint ? [cursorPoint] : [])])} stroke="#ea580c" strokeWidth="0.06" fill="none" strokeDasharray="0.16 0.1" vectorEffect="non-scaling-stroke" />}
              {tool === 'arc' && <path d={pathFromPoints([...draftPoints, ...(cursorPoint ? [cursorPoint] : [])])} stroke="#ea580c" strokeWidth="0.06" fill="none" strokeDasharray="0.16 0.1" vectorEffect="non-scaling-stroke" />}
              {tool === 'area' && draftPoints.length >= 2 && <path d={pathFromPoints([...draftPoints, ...(cursorPoint ? [cursorPoint] : [])], draftPoints.length >= 3 && !cursorPoint)} fill="#f97316" fillOpacity="0.14" stroke="#ea580c" strokeWidth="0.05" strokeDasharray="0.15 0.08" vectorEffect="non-scaling-stroke" />}
              {tool === 'splitArea' && draftPoints.length > 0 && cursorPoint && <path d={pathFromPoints([draftPoints[0], cursorPoint])} stroke="#0891b2" strokeWidth="0.055" strokeDasharray="0.14 0.08" vectorEffect="non-scaling-stroke" />}
              {tool === 'measure' && draftPoints.length > 0 && cursorPoint && <g><path d={pathFromPoints([draftPoints[0], cursorPoint])} stroke="#0f766e" strokeWidth="0.05" vectorEffect="non-scaling-stroke" /><text x={(draftPoints[0].x + cursorPoint.x) / 2} y={(draftPoints[0].z + cursorPoint.z) / 2 - 0.14} textAnchor="middle" fontSize="0.15" fill="#115e59" stroke="#fff" strokeWidth="0.05" paintOrder="stroke">{toDimension(Math.hypot(cursorPoint.x - draftPoints[0].x, cursorPoint.z - draftPoints[0].z))} {dimensionUnit}</text></g>}
              {draftPoints.map((point, index) => <g key={`draft-${index}`}><circle cx={point.x} cy={point.z} r="0.09" fill="#f97316" stroke="#fff" strokeWidth="0.035" vectorEffect="non-scaling-stroke" /><text x={point.x} y={point.z - 0.16} textAnchor="middle" fontSize="0.13" fill="#9a3412" stroke="#fff" strokeWidth="0.04" paintOrder="stroke">{index + 1}</text></g>)}
              {cursorPoint && <circle cx={cursorPoint.x} cy={cursorPoint.z} r={cursorSnap ? '0.12' : '0.07'} fill={cursorSnap ? '#0891b2' : '#ea580c'} fillOpacity="0.85" stroke="#fff" strokeWidth="0.025" vectorEffect="non-scaling-stroke" />}
            </g>}
            {measureResult && <g pointerEvents="none"><path d={pathFromPoints([measureResult.start, measureResult.end])} stroke="#0f766e" strokeWidth="0.05" vectorEffect="non-scaling-stroke" /><circle cx={measureResult.start.x} cy={measureResult.start.z} r="0.07" fill="#0f766e" /><circle cx={measureResult.end.x} cy={measureResult.end.z} r="0.07" fill="#0f766e" /><text x={(measureResult.start.x + measureResult.end.x) / 2} y={(measureResult.start.z + measureResult.end.z) / 2 - 0.16} textAnchor="middle" fontSize="0.16" fill="#115e59" stroke="#fff" strokeWidth="0.05" paintOrder="stroke">{toDimension(measureResult.distance)} {dimensionUnit}</text></g>}
          </svg>
          {tool === 'defineRoom' && roomPromptMode && wallRoomPreview?.boundary && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[2px]" role="presentation">
              <section
                role="dialog"
                aria-modal="true"
                aria-labelledby="room-boundary-prompt-title"
                className={`w-full max-w-[390px] rounded-2xl border p-5 shadow-2xl ${dark ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-slate-200 bg-white text-slate-900'}`}
                onClick={(event) => event.stopPropagation()}
              >
                {roomPromptMode === 'decision' ? <>
                  <div className="mb-3 flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400"><Grid3X3 size={20}/></span>
                    <div>
                      <h3 id="room-boundary-prompt-title" className="text-sm font-bold">Room boundary detected</h3>
                      <p className={`mt-0.5 text-[10px] ${muted}`}>{wallRoomPreview.diagnostics.wallRunCount} wall runs · {wallRoomPreview.diagnostics.selectedSegmentCount} IFC pieces</p>
                    </div>
                  </div>
                  <div className={`rounded-xl border p-3 ${dark ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-emerald-200 bg-emerald-50'}`}>
                    <div className="text-2xl font-bold tabular-nums">{wallRoomPreview.areaM2.toFixed(2)} m²</div>
                    <p className={`mt-1 text-[10px] leading-4 ${muted}`}>The green preview forms a closed room outline. What would you like to do next?</p>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button type="button" className="rounded-xl bg-orange-500 px-3 py-3 text-xs font-bold text-white hover:bg-orange-600" onClick={() => { setRoomPromptMode('name'); setError(''); }}>Name this room</button>
                    <button type="button" className={`${button} px-3 py-3`} onClick={() => { roomPromptSignatureRef.current = roomBoundarySignature; setRoomPromptMode(null); setStatus('Boundary preview kept. Continue selecting wall segments; the popup will return when a new valid loop is detected.'); }}>Continue selecting walls</button>
                  </div>
                  <button type="button" className={`mt-2 w-full rounded-lg px-3 py-2 text-[10px] ${muted}`} onClick={() => { setRoomPromptMode(null); setSelectedIfcRoomWallIds([]); roomPromptSignatureRef.current = ''; setStatus('Room boundary selection cancelled.'); }}>Start over</button>
                </> : <>
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div>
                      <h3 id="room-boundary-prompt-title" className="text-sm font-bold">Name this room region</h3>
                      <p className={`mt-0.5 text-[10px] ${muted}`}>The saved outline will be used by the floor map and ceiling designer.</p>
                    </div>
                    <span className="rounded-lg bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-emerald-400">{wallRoomPreview.areaM2.toFixed(2)} m²</span>
                  </div>
                  <label className={`block text-[10px] font-semibold ${muted}`}>Room name<input autoFocus className={`${field} mt-1`} placeholder="e.g. Master Bedroom" value={roomDraft.name} maxLength={120} onChange={(event) => setRoomDraft((old) => ({ ...old, name: event.target.value }))} /></label>
                  <label className={`mt-3 block text-[10px] font-semibold ${muted}`}>Room type<select className={`${field} mt-1`} value={roomDraft.type} onChange={(event) => setRoomDraft((old) => ({ ...old, type: event.target.value }))}>{ROOM_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                  {error && <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[10px] text-rose-400">{error}</p>}
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button type="button" className={`${button} px-3 py-2.5`} onClick={() => { setRoomPromptMode('decision'); setError(''); }}>Back</button>
                    <button type="button" disabled={!roomDraft.name.trim()} className="rounded-xl bg-orange-500 px-3 py-2.5 text-xs font-bold text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-40" onClick={finishIfcWallRoom}>Create named room</button>
                  </div>
                </>}
              </section>
            </div>
          )}
          <div className="absolute bottom-[62px] left-1/2 z-20 -translate-x-1/2"><EditorViewSwitcher mode="2d" onChange={(mode) => { if (mode === '3d') onSwitchTo3D?.(); }} isDarkMode={false} /></div>
          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white/95 px-3 py-2 text-[11px] text-slate-700 shadow-lg">
            <span>{status}</span><span className="font-semibold">{isIfcReady && ifcReferenceVisible ? 'IFC underlay + parametric authoring model' : `Parametric plan · ${dimensionUnit}`}</span>
          </div>
        </main>

        <aside className={`flex w-[286px] shrink-0 flex-col border-l ${panel}`}>
          <div className="border-b border-inherit px-4 py-3"><div className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Properties</div><div className="mt-1 text-sm font-bold">{tool === 'defineRoom' ? 'Define room' : selectedOpening ? 'Opening properties' : selectedWall ? 'Wall properties' : selectedIfcWallSection ? 'Imported IFC wall' : selectedRoom ? 'Room properties' : 'Floor plan'}</div></div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {tool === 'defineRoom' && <section className={`space-y-3 rounded-xl border p-3 ${dark ? 'border-orange-500/40 bg-orange-500/5' : 'border-orange-200 bg-orange-50'}`}>
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs">Room boundary selection</strong>
                <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${wallRoomPreview?.boundary ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-500/15 text-slate-400'}`}>{selectedIfcRoomWallIds.length} wall pieces</span>
              </div>
              <p className={`text-[10px] leading-4 ${muted}`}>Select wall fragments around one room. Split sections and door gaps along the same wall are grouped automatically. When the loop turns green, a popup lets you name it or keep selecting.</p>
              <div className={`rounded-lg border p-2.5 text-[10px] leading-4 ${wallRoomPreview?.boundary ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : dark ? 'border-amber-500/30 bg-slate-900 text-amber-200' : 'border-amber-200 bg-white text-amber-800'}`}>
                <div className="flex items-center justify-between gap-2">
                  <strong>{wallRoomPreview?.boundary ? 'Closed room boundary detected' : 'Boundary not complete'}</strong>
                  <span className="shrink-0">{wallRoomPreview?.diagnostics?.wallRunCount || 0} wall runs</span>
                </div>
                {wallRoomPreview?.boundary
                  ? <p className="mt-1">{wallRoomPreview.areaM2.toFixed(2)} m² · {wallRoomPreview.diagnostics.selectedSegmentCount} IFC pieces grouped into {wallRoomPreview.diagnostics.wallRunCount} runs. A room naming popup is available over the canvas.</p>
                  : <p className="mt-1">{wallRoomPreview?.error || 'Select at least three wall pieces. The preview turns green when one closed boundary is found.'}</p>}
              </div>
              {(wallRoomPreview?.diagnostics?.wallRuns || []).length > 0 && <details open className={`rounded-lg border p-2 ${dark ? 'border-slate-700 bg-slate-900/70' : 'border-slate-200 bg-white'}`}>
                <summary className={`cursor-pointer text-[10px] font-semibold ${muted}`}>Grouped wall runs ({wallRoomPreview.diagnostics.wallRunCount}) · remove a complete run</summary>
                <div className="mt-2 space-y-1.5">
                  {wallRoomPreview.diagnostics.wallRuns.map((run, index) => <div key={`${run.name}-${index}`} className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[10px] ${dark ? 'bg-slate-950 text-slate-300' : 'bg-slate-50 text-slate-700'}`}>
                    <span className="min-w-0 flex-1"><span className="font-bold text-orange-400">{index + 1}.</span> {run.name}<span className={`ml-1 ${muted}`}>{run.fragmentCount} piece{run.fragmentCount === 1 ? '' : 's'} · {run.length.toFixed(2)} m</span></span>
                    <button type="button" className="shrink-0 text-slate-400 hover:text-rose-400" onClick={() => setSelectedIfcRoomWallIds((previous) => previous.filter((id) => !(run.wallGlobalIds || []).includes(id)))} aria-label={`Remove ${run.name} from this room`}>Remove</button>
                  </div>)}
                </div>
              </details>}
              {selectedIfcRoomWallIds.length > 0 && <details className={`rounded-lg border p-2 ${dark ? 'border-slate-700 bg-slate-900/70' : 'border-slate-200 bg-white'}`}>
                <summary className={`cursor-pointer text-[10px] font-semibold ${muted}`}>Selected IFC pieces ({selectedIfcRoomWallIds.length}) · remove individual pieces</summary>
                <div className="mt-2 max-h-36 space-y-1 overflow-y-auto">
                  {selectedIfcRoomWallIds.map((id, index) => {
                    const wall = roomDefinitionWallSections.find((section) => String(section.globalId) === id);
                    return <div key={id} className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-[10px] ${dark ? 'bg-slate-950 text-slate-300' : 'bg-slate-50 text-slate-700'}`}><span className="font-bold text-orange-400">{index + 1}.</span><span className="min-w-0 flex-1 truncate">{wall?.name || wall?.ifcType || id}</span><button type="button" className="text-slate-400 hover:text-rose-400" onClick={() => setSelectedIfcRoomWallIds((previous) => previous.filter((item) => item !== id))} aria-label={`Remove ${wall?.name || 'selected wall'}`}>Remove</button></div>;
                  })}
                </div>
              </details>}
              <button type="button" className={`${button} w-full`} onClick={() => { setSelectedIfcRoomWallIds([]); setRoomPromptMode(null); roomPromptSignatureRef.current = ''; setError(''); setStatus('Wall selection cleared. Select the wall pieces around one room.'); }}>Clear selected walls</button>
            </section>}
            {selectedOpening && <>
              <label className={`block text-[10px] ${muted}`}>Opening type<div className={`${field} mt-1 capitalize`}>{selectedOpening.kind}</div></label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  ['offset', `Offset (${dimensionUnit})`, 0], ['width', `Width (${dimensionUnit})`, 0],
                  ['height', `Height (${dimensionUnit})`, 0], ['sillHeight', `Sill (${dimensionUnit})`, 0],
                ].map(([key, label]) => <label key={key} className={`block text-[10px] ${muted}`}>{label}<input className={`${field} mt-1`} type="number" min="0" step={unitSystem === 'mm' ? 10 : 0.01} value={toDimension(selectedOpening[key])} onChange={(event) => updateSelectedOpening({ [key]: fromDimension(event.target.value) })} /></label>)}
              </div>
              <button type="button" className={`${button} w-full border-rose-500/30 text-rose-300`} disabled={selectedWall.locked} onClick={deleteSelected}><Trash2 size={14} /> Delete opening</button>
            </>}
            {selectedWall && !selectedOpening && <>
              <div className={`rounded-lg border p-3 text-xs ${dark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}><div className="font-bold">{selectedWall.wallType} wall</div><div className={`mt-1 ${muted}`}>{selectedWall.kind === 'arc' ? 'Curved segment' : 'Straight segment'} · {toDimension(wallLength(selectedWall))} {dimensionUnit}</div><div className="mt-1 text-[10px]">{selectedWall.locked ? 'Locked' : 'Editable'} · {selectedWall.visible === false ? 'Hidden' : 'Visible'}</div></div>
              {tool === 'splitWall' && selectedWall.kind === 'line' && <div className={`space-y-2 rounded-lg border p-3 ${dark ? 'border-cyan-500/30 bg-cyan-500/5' : 'border-cyan-200 bg-cyan-50'}`}><div className="text-xs font-bold">Split by distance</div><label className={`block text-[10px] ${muted}`}>Distance from wall start ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 100 : 0.1} max={toDimension(wallLength(selectedWall) - 0.1)} step={unitSystem === 'mm' ? 10 : 0.01} value={splitDistanceDraft || String(toDimension(wallLength(selectedWall) / 2))} onChange={(event) => setSplitDistanceDraft(event.target.value)} /></label><button type="button" className="w-full rounded-lg bg-cyan-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40" onClick={() => splitSelectedWallAtDistance(splitDistanceDraft || String(toDimension(wallLength(selectedWall) / 2)))} disabled={selectedWall.locked || (selectedWall.source === 'ifc' && !selectedWall.adopted)}>Split at distance</button><button type="button" className={`${button} w-full`} onClick={() => splitSelectedWallAtDistance(String(toDimension(wallLength(selectedWall) / 2)))} disabled={selectedWall.locked || (selectedWall.source === 'ifc' && !selectedWall.adopted)}>One-click split at midpoint</button></div>}
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={button} onClick={() => updateSelectedWall({ locked: !selectedWall.locked })}>{selectedWall.locked ? <Unlock size={13} /> : <Lock size={13} />}{selectedWall.locked ? 'Unlock wall' : 'Lock wall'}</button>
                <button type="button" className={button} disabled={selectedWall.locked} onClick={() => updateSelectedWall({ visible: selectedWall.visible === false })}>{selectedWall.visible === false ? <Eye size={13} /> : <EyeOff size={13} />}{selectedWall.visible === false ? 'Show wall' : 'Hide wall'}</button>
              </div>
              {selectedWall.source === 'ifc' && <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-3 text-[10px] leading-4 text-cyan-100">Adopted IFC wall · GlobalId {selectedWall.sourceGlobalId}. Changes are stored as a non-destructive parametric override; the original IFC file is preserved.</div>}
              <label className={`block text-[10px] ${muted}`}>Wall type<select className={`${field} mt-1`} value={selectedWall.wallType} disabled={selectedWall.locked || (selectedWall.source === 'ifc' && !selectedWall.adopted)} onChange={(event) => updateSelectedWall({ wallType: event.target.value })}>{WALL_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <div className="grid grid-cols-2 gap-2">
                <label className={`block text-[10px] ${muted}`}>Thickness ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 50 : 0.05} max={unitSystem === 'mm' ? 2000 : 2} step={unitSystem === 'mm' ? 5 : 0.01} value={draftProperties[`${selectedWall.id}:thickness`] ?? String(toDimension(selectedWall.thickness))} disabled={selectedWall.locked || (selectedWall.source === 'ifc' && !selectedWall.adopted)} onChange={(event) => setWallNumericDraft('thickness', event.target.value)} onBlur={(event) => commitWallNumericDraft('thickness', event.target.value, toDimension(selectedWall.thickness), (value) => ({ thickness: fromDimension(value) }))} /></label>
                <label className={`block text-[10px] ${muted}`}>Height ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 500 : 0.5} max={unitSystem === 'mm' ? 20000 : 20} step={unitSystem === 'mm' ? 50 : 0.1} value={draftProperties[`${selectedWall.id}:height`] ?? String(toDimension(selectedWall.height))} disabled={selectedWall.locked || (selectedWall.source === 'ifc' && !selectedWall.adopted)} onChange={(event) => setWallNumericDraft('height', event.target.value)} onBlur={(event) => commitWallNumericDraft('height', event.target.value, toDimension(selectedWall.height), (value) => ({ height: fromDimension(value) }))} /></label>
              </div>
              {selectedWall.kind === 'line' && (selectedWall.source !== 'ifc' || selectedWall.adopted) && <label className={`block text-[10px] ${muted}`}>Wall length ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={unitSystem === 'mm' ? 50 : 0.05} step={unitSystem === 'mm' ? 10 : 0.01} value={draftProperties[`${selectedWall.id}:length`] ?? String(toDimension(wallLength(selectedWall)))} disabled={selectedWall.locked} onChange={(event) => setWallNumericDraft('length', event.target.value)} onBlur={(event) => commitWallNumericDraft('length', event.target.value, toDimension(wallLength(selectedWall)), (rawLength) => {
                const currentLength = wallLength(selectedWall);
                const nextLength = fromDimension(rawLength);
                const safeLength = Math.max(0.05, nextLength);
                const ratio = currentLength > 0.001 ? safeLength / currentLength : 1;
                return { end: { x: selectedWall.start.x + (selectedWall.end.x - selectedWall.start.x) * ratio, z: selectedWall.start.z + (selectedWall.end.z - selectedWall.start.z) * ratio } };
              })} /></label>}
              {selectedWall.kind === 'line' && (selectedWall.source !== 'ifc' || selectedWall.adopted) && <>
                <div className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>Start point · {dimensionUnit}</div>
                <div className="grid grid-cols-2 gap-2"><label className={`text-[10px] ${muted}`}>X<input className={`${field} mt-1`} type="number" step={unitSystem === 'mm' ? 10 : 0.01} disabled={selectedWall.locked} value={draftProperties[`${selectedWall.id}:sx`] ?? toDimension(selectedWall.start.x)} onChange={(event) => setDraftProperties((old) => ({ ...old, [`${selectedWall.id}:sx`]: event.target.value }))} onBlur={(event) => commitWallPointDraft('start', 'x', event.target.value)} /></label><label className={`text-[10px] ${muted}`}>Z<input className={`${field} mt-1`} type="number" step={unitSystem === 'mm' ? 10 : 0.01} disabled={selectedWall.locked} value={draftProperties[`${selectedWall.id}:sz`] ?? toDimension(selectedWall.start.z)} onChange={(event) => setDraftProperties((old) => ({ ...old, [`${selectedWall.id}:sz`]: event.target.value }))} onBlur={(event) => commitWallPointDraft('start', 'z', event.target.value)} /></label></div>
                <div className={`text-[10px] font-bold uppercase tracking-wider ${muted}`}>End point · {dimensionUnit}</div>
                <div className="grid grid-cols-2 gap-2"><label className={`text-[10px] ${muted}`}>X<input className={`${field} mt-1`} type="number" step={unitSystem === 'mm' ? 10 : 0.01} disabled={selectedWall.locked} value={draftProperties[`${selectedWall.id}:ex`] ?? toDimension(selectedWall.end.x)} onChange={(event) => setDraftProperties((old) => ({ ...old, [`${selectedWall.id}:ex`]: event.target.value }))} onBlur={(event) => commitWallPointDraft('end', 'x', event.target.value)} /></label><label className={`text-[10px] ${muted}`}>Z<input className={`${field} mt-1`} type="number" step={unitSystem === 'mm' ? 10 : 0.01} disabled={selectedWall.locked} value={draftProperties[`${selectedWall.id}:ez`] ?? toDimension(selectedWall.end.z)} onChange={(event) => setDraftProperties((old) => ({ ...old, [`${selectedWall.id}:ez`]: event.target.value }))} onBlur={(event) => commitWallPointDraft('end', 'z', event.target.value)} /></label></div>
              </>}
              {selectedWall.kind === 'arc' && (selectedWall.source !== 'ifc' || selectedWall.adopted) && <div className="space-y-2"><label className={`block text-[10px] ${muted}`}>Radius ({dimensionUnit})<input className={`${field} mt-1`} type="number" min={toDimension(selectedWall.thickness / 2 + 0.03)} step={unitSystem === 'mm' ? 10 : 0.01} value={draftProperties[`${selectedWall.id}:radius`] ?? toDimension(selectedWall.radius)} onChange={(event) => setWallNumericDraft('radius', event.target.value)} onBlur={(event) => commitWallNumericDraft('radius', event.target.value, toDimension(selectedWall.radius), (value) => ({ radius: fromDimension(value) }))} /></label><label className={`block text-[10px] ${muted}`}>Sweep angle (degrees)<input className={`${field} mt-1`} type="number" min="-350" max="350" step="1" value={draftProperties[`${selectedWall.id}:sweep`] ?? (selectedWall.sweepRadians * 180 / Math.PI).toFixed(1)} onChange={(event) => setWallNumericDraft('sweep', event.target.value)} onBlur={(event) => commitWallNumericDraft('sweep', event.target.value, selectedWall.sweepRadians * 180 / Math.PI, (value) => ({ sweepRadians: value * Math.PI / 180 }))} /></label><div className={`rounded-lg p-2 text-[10px] ${dark ? 'bg-slate-900 text-slate-400' : 'bg-slate-100 text-slate-600'}`}>Move the arc by dragging its centreline. Radius and sweep edits preserve its circle centre.</div></div>}
              {(selectedWall.source !== 'ifc' || selectedWall.adopted) && <button type="button" className={`${button} w-full border-rose-500/30 text-rose-300`} disabled={selectedWall.locked} onClick={deleteSelected}><Trash2 size={14} /> {selectedWall.source === 'ifc' ? 'Remove from authored plan' : 'Delete wall'}</button>}
            </>}
            {selectedIfcWallSection && !selectedWall && !selectedOpening && !selectedRoom && <>
              <div className={`rounded-lg border p-3 text-xs ${dark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
                <div className="font-bold">{selectedIfcWallSection.name || 'Imported IFC wall'}</div>
                <div className={`mt-1 ${muted}`}>{selectedIfcWallSection.ifcType || 'IfcWall'} · Express ID {selectedIfcWallSection.expressId}</div>
                <div className={`mt-1 break-all text-[9px] ${muted}`}>GlobalId: {selectedIfcWallSection.globalId}</div>
              </div>
              {selectedIfcWallInspection?.adoptable ? <>
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-[10px] leading-4 text-emerald-100">Supported straight wall profile detected. Estimated length {fmt(selectedIfcWallInspection.diagnostics.length)} m · thickness {Math.round(selectedIfcWallInspection.diagnostics.thickness * 1000)} mm. You can adopt it and edit its parametric dimensions.</div>
                <button type="button" className="w-full rounded-lg bg-orange-500 px-3 py-2.5 text-xs font-bold text-white hover:bg-orange-600" onClick={adoptSelectedIfcWall}>Adopt wall for editing</button>
              </> : <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-[10px] leading-4 text-amber-100">{selectedIfcWallInspection?.reason || 'This IFC wall cannot be safely represented as a parametric straight wall.'}</div>}
              {Number(selectedIfcWallInspection?.wall?.sourceOpeningRelationshipCount || selectedIfcWallSection.openingCount || 0) > 0 && <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] leading-4 text-amber-100">This IFC element has {Number(selectedIfcWallInspection?.wall?.sourceOpeningRelationshipCount || selectedIfcWallSection.openingCount)} opening relationship(s). Its solid mesh section is independently editable, but door/window relationship migration is not included; the native door/window products remain separate.</div>}
              <div className={`text-[10px] leading-4 ${muted}`}>Adoption preserves the original IFC GlobalId and available source style. The native element is replaced in the editor by a parametric proxy only after you make an edit.</div>
            </>}
            {tool === 'splitArea' && draftPoints.length > 0 && <div className={`rounded-lg border p-3 text-xs ${dark ? 'border-cyan-500/30 bg-cyan-500/5' : 'border-cyan-200 bg-cyan-50'}`}><strong className="block">Split room area</strong><span className={muted}>{draftPoints.length} of 2 split points selected. Place the second point across the selected room.</span><button type="button" className={`${button} mt-2 w-full`} onClick={() => { setDraftPoints([]); setTool('select'); }}>Cancel split</button></div>}
            {tool === 'area' && draftPoints.length > 0 && <div className={`space-y-2 rounded-lg border p-3 ${dark ? 'border-orange-500/30 bg-orange-500/5' : 'border-orange-200 bg-orange-50'}`}>
              <div className="text-xs font-bold">Create room region</div>
              <label className={`block text-[10px] ${muted}`}>Room name<input className={`${field} mt-1`} value={roomDraft.name} maxLength={120} onChange={(event) => setRoomDraft((old) => ({ ...old, name: event.target.value }))} /></label>
              <label className={`block text-[10px] ${muted}`}>Room type<select className={`${field} mt-1`} value={roomDraft.type} onChange={(event) => setRoomDraft((old) => ({ ...old, type: event.target.value }))}>{ROOM_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <div className={`text-[10px] ${muted}`}>{draftPoints.length} points · {draftPoints.length >= 3 ? `${polygonArea(draftPoints).toFixed(2)} m² preview` : 'Add at least 3 points'}</div>
              <button type="button" disabled={draftPoints.length < 3} className="w-full rounded-lg bg-orange-500 px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-40" onClick={finishRoomArea}>Finish & create room</button>
              <button type="button" className={`${button} w-full`} onClick={() => { setDraftPoints([]); setTool('select'); setStatus('Room-region drawing cancelled.'); }}>Cancel</button>
            </div>}
            {selectedRoom && !selectedWall && !selectedOpening && <>
              <label className={`block text-[10px] ${muted}`}>Room name<input className={`${field} mt-1`} value={selectedRoom.name} maxLength={120} onChange={(event) => updateSelectedRoom({ name: event.target.value })} /></label>
              <label className={`block text-[10px] ${muted}`}>Room type<select className={`${field} mt-1`} value={ROOM_TYPES.some(([value]) => value === selectedRoom.type) ? selectedRoom.type : 'customized'} onChange={(event) => updateSelectedRoom({ type: event.target.value })}>{ROOM_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <div className={`rounded-lg border p-3 ${dark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}><div className={`text-[10px] ${muted}`}>Room area</div><div className="mt-1 text-lg font-bold tabular-nums">{polygonArea(selectedRoomBoundaryPoints).toFixed(2)} m²</div><div className={`mt-1 text-[10px] ${muted}`}>This saved 2D outline drives the floor map and ceiling footprint.</div></div>
              <button type="button" className={`${roomBoundaryEditMode ? activeButton : button} w-full`} onClick={() => {
                if (roomBoundaryEditMode) {
                  setRoomBoundaryEditMode(false);
                  setRoomBoundaryDraft(null);
                  setSelectedBoundaryPointIndex(null);
                  setStatus('Room boundary editing finished. The updated outline is saved.');
                } else {
                  setRoomBoundaryEditMode(true);
                  setRoomBoundaryDraft({ roomId: selectedRoom.id, points: selectedRoom.boundary.outer.map((point) => ({ ...point })) });
                  setSelectedBoundaryPointIndex(null);
                  setTool('select');
                  setStatus('Drag orange vertices to expand or reshape this room. Click a + handle to add a point along an edge.');
                  setError('');
                }
              }}>{roomBoundaryEditMode ? 'Done editing boundary' : 'Edit / expand boundary'}</button>
              {roomBoundaryEditMode && <div className={`space-y-2 rounded-lg border p-3 ${dark ? 'border-orange-500/30 bg-orange-500/5' : 'border-orange-200 bg-orange-50'}`}>
                <p className={`text-[10px] leading-4 ${muted}`}>Drag orange points to move corners. Click a white + handle on an edge to add a new point, then drag it to follow a wall jog or widen the room.</p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={button} disabled={selectedBoundaryPointIndex == null || selectedRoomBoundaryPoints.length <= 3} onClick={removeSelectedRoomBoundaryVertex}>Remove selected point</button>
                  <button type="button" className={button} onClick={() => { setRoomBoundaryEditMode(false); setRoomBoundaryDraft(null); setSelectedBoundaryPointIndex(null); }}>Done</button>
                </div>
              </div>}
              <button type="button" className={`${button} w-full`} onClick={() => { setRoomBoundaryEditMode(false); setRoomBoundaryDraft(null); setToolMode('splitArea'); }}>Split this room area</button>
            </>}
            {!selectedWall && !selectedOpening && !selectedRoom && !selectedIfcWallSection && tool !== 'area' && tool !== 'defineRoom' && <div className={`rounded-xl border p-3 text-xs leading-5 ${dark ? 'border-slate-800 bg-slate-900/70 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-600'}`}><strong className="mb-1 block text-slate-200">Parametric workflow</strong>Choose Straight wall, Rectangular room, or Arc wall. Select a wall to edit its position, thickness, height and type. Door/window tools create hosted openings in the selected authored wall.</div>}
            {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">{error}</div>}
          </div>
          <div className="border-t border-inherit p-3"><div className="flex items-center justify-between text-[10px] text-slate-500"><span>Parametric walls</span><strong>{displayWalls.length}</strong></div><div className="mt-1 flex items-center justify-between text-[10px] text-slate-500"><span>Closed room faces</span><strong>{derivedFaces.length}</strong></div><div className="mt-1 flex items-center justify-between text-[10px] text-slate-500"><span>Hosted openings</span><strong>{displayOpenings.length}</strong></div></div>
        </aside>
      </div>
    </div>
  );
}
