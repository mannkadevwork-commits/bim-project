import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useBIMEngine } from './engine/useBIMEngine';
import { useProjectSync } from './hooks/useProjectSync';
import { useCloudRender } from './hooks/useCloudRender';
import { normalizeEditorCameraPose } from './hooks/walkthrough/editorCameraPose.mjs';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { CeilingDesignerModal } from './components/CeilingDesignerModal';
import { CeilingPlanModal } from './components/CeilingPlanModal';
import { RoomBrowserPanel } from './components/RoomBrowserPanel';
import { RoomWorkspaceNavigator } from './components/RoomWorkspaceNavigator';
import { ParametricFloorPlanEditor } from './components/ParametricFloorPlanEditor';
import { getCeilingLightingCatalog } from './utils/ceilingLightingCatalog';
import { BottomDock } from './components/BottomDock';
import { RenderStudioModal } from './components/RenderStudioModal';
import { ReplaceAssetModal } from './components/ReplaceAssetModal';
import { MeasurementPanel } from './components/MeasurementPanel';
import { StretchTooltipOverlay } from './components/StretchTooltipOverlay';
import { TransformModeTooltip } from './components/TransformModeTooltip';
import { MousePointerClick, X, Ruler, Hexagon, Loader2, RotateCcw, PanelLeftOpen, PanelRightOpen, Lightbulb } from 'lucide-react';
import { ViewportToolbar } from './components/ViewportToolbar';
import { TransformModesHelp } from './components/TransformModesHelp';
import { useMaterialLibrary } from './hooks/useMaterialLibrary';
import { applyMaterialDefinitionToSceneTarget, clearNativeIFCMaterialOverride } from './utils/materialScene';
import { useCatalog } from './hooks/useCatalog';
import { API_BASE_URL } from './engine/utils/constants';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { getFurnitureInRoom, isPositionInsideRoom } from './utils/roomFurniture';
import { filterRenderableCeilingDesigns } from './engine/assets/ceilingRegistryValidation.mjs';
import { classifyNativeIfcReplacement, normalizeNativeReplacementInfo } from './engine/assets/ifcReplacement.mjs';
import { isRoomDiagnosticHelper } from './engine/RoomVisibilityController.js';
import { getEditorChromeInsets } from './components/editorChromeLayout.mjs';
import { getGLBPlacementTarget, getGLBRotation, getGLBScale, isGLBModel } from './engine/assets/GLBAssetTransform.js';
import { buildBatchAlignment, buildBatchDistribution, buildBatchRotationY, buildBatchTranslation, buildBatchUniformScale } from './engine/assets/batchTransformOperations.mjs';
import { resolveSmartObjectPlacement, resolveFurnitureAlignment, createOrientedBox, buildManualWallAlignmentSettings } from './engine/assets/smartObjectEditing.mjs';
import { resolveAssetRoomContext, supportsWallAlignment, getWallAlignmentLabel } from './engine/assets/assetRoomContext.mjs';
import { normalizeFloorTileSettings, withFloorTileSettings } from './engine/floorTileMaterial.mjs';
import { createSketchDocumentFromDetectedRooms, normalizeSketchDocument } from './utils/sketchDocument.mjs';
import { buildRoomNavigationModel } from './utils/roomNavigationModel.mjs';
import { resolveRoomNavigatorData } from './engine/roomNavigatorData.mjs';
import { resolveMountedAssetPlacement } from './engine/placement/mountedAssetPlacement.mjs';

const doorIntrinsicBoundsCache = new Map();

function resolveAssetUrlForBounds(asset) {
  const raw = String(asset?.url || asset?.src || asset?.model_url || '').trim();
  if (!raw) throw new Error('Door catalog asset has no model URL.');
  if (/^https?:\/\//i.test(raw)) return raw;
  const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:3000';
  return `${apiBase.replace(/\/$/, '')}/${raw.replace(/^\//, '')}`;
}

async function loadDoorIntrinsicBounds(asset) {
  const url = resolveAssetUrlForBounds(asset);
  if (!doorIntrinsicBoundsCache.has(url)) {
    const promise = new Promise((resolve, reject) => {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      loader.load(url, (gltf) => {
        try {
          gltf.scene.updateMatrixWorld(true);
          const bounds = new THREE.Box3().setFromObject(gltf.scene);
          if (bounds.isEmpty()) throw new Error('GLB contains no measurable geometry.');
          const size = bounds.getSize(new THREE.Vector3());
          const min = bounds.min.clone();
          const max = bounds.max.clone();
          const values = [size.x, size.y, size.z, min.x, min.y, min.z, max.x, max.y, max.z];
          if (!values.every(Number.isFinite) || size.x <= 0 || size.y <= 0 || size.z <= 0) {
            throw new Error('GLB bounds are degenerate or non-finite.');
          }
          // This loader is only for metadata; dispose its temporary resources.
          gltf.scene.traverse((node) => {
            if (node.geometry) node.geometry.dispose();
            if (node.material) {
              const materials = Array.isArray(node.material) ? node.material : [node.material];
              materials.forEach((material) => {
                if (material && typeof material.dispose === 'function') material.dispose();
                Object.values(material || {}).forEach((value) => {
                  if (value?.isTexture && typeof value.dispose === 'function') value.dispose();
                });
              });
            }
          });
          resolve({
            x: size.x, y: size.y, z: size.z,
            min: [min.x, min.y, min.z], max: [max.x, max.y, max.z],
          });
        } catch (error) { reject(error); }
      }, undefined, reject);
    });
    doorIntrinsicBoundsCache.set(url, promise);
    promise.catch(() => doorIntrinsicBoundsCache.delete(url));
  }
  return doorIntrinsicBoundsCache.get(url);
}

function fallbackDoorDimensions(asset, catalogAssetId) {
  const defaults = {
    door_single: { width: 0.9, height: 2.1, thickness: 0.05 },
    door_double: { width: 1.2, height: 2.1, thickness: 0.05 },
    door_sliding: { width: 2.0, height: 2.1, thickness: 0.05 },
    door_revolving: { width: 2.0, height: 2.1, thickness: 0.1 },
    door_fire: { width: 1.0, height: 2.1, thickness: 0.06 },
    door_3bhk: { width: 0.9, height: 2.1, thickness: 0.04 },
  };
  const id = String(catalogAssetId || '').toLowerCase();
  const name = String(asset?.name || '').toLowerCase();
  return defaults[id] || (name.includes('sliding') ? defaults.door_sliding
    : name.includes('double') ? defaults.door_double
    : name.includes('fire') ? defaults.door_fire
    : name.includes('revolving') ? defaults.door_revolving
    : name.includes('3bhk') ? defaults.door_3bhk
    : defaults.door_single);
}

async function resolveDoorDimensionsForPlacement(asset, catalogAssetId, projectState) {
  const fallback = fallbackDoorDimensions(asset, catalogAssetId);
  try {
    const bounds = await loadDoorIntrinsicBounds(asset);
    const baseScale = Array.isArray(asset?.scale) && asset.scale.length === 3 ? asset.scale : [1, 1, 1];
    const calibration = projectState?.scene_calibration?.scaleFactor || { x: 1, y: 1, z: 1 };
    const effectiveScale = [
      Number(baseScale[0] || 1) * Number(calibration.x || 1),
      Number(baseScale[1] || 1) * Number(calibration.y || 1),
      Number(baseScale[2] || 1) * Number(calibration.z || 1),
    ].map((value) => Math.abs(Number(value)) || 1);
    const sx = bounds.x * effectiveScale[0];
    const sy = bounds.y * effectiveScale[1];
    const sz = bounds.z * effectiveScale[2];
    const dimensions = { width: Math.max(sx, sz), height: sy, thickness: Math.max(0.025, Math.min(sx, sz)) };
    if (dimensions.width < 0.4 || dimensions.width > 3.0 || dimensions.height < 1.5 || dimensions.height > 3.5) {
      throw new Error(`Measured dimensions ${dimensions.width.toFixed(3)} × ${dimensions.height.toFixed(3)} m are outside safe door limits.`);
    }
    console.info(`[DoorPlacement] Measured ${asset?.name || catalogAssetId}: ${dimensions.width.toFixed(3)}m × ${dimensions.height.toFixed(3)}m; thickness ${dimensions.thickness.toFixed(3)}m.`);
    return dimensions;
  } catch (error) {
    console.warn('[DoorPlacement] GLB dimension measurement failed; using catalog fallback.', error);
    return fallback;
  }
}

function readWindowCatalogDimensions(asset = {}) {
  const dimensions = asset.dimensions || asset.size || asset.modelDimensions || asset.model_dimensions || {};
  const at = (object, keys) => {
    for (const key of keys) {
      const value = Number(object?.[key]);
      if (Number.isFinite(value) && value > 0) return value;
    }
    return null;
  };
  const arrayDimensions = Array.isArray(dimensions) ? dimensions : null;
  return {
    width: at(dimensions, ['width', 'x']) || at(asset, ['width', 'width_m', 'dimensionWidth']) || Number(arrayDimensions?.[0]) || 1.2,
    height: at(dimensions, ['height', 'y']) || at(asset, ['height', 'height_m', 'dimensionHeight']) || Number(arrayDimensions?.[1]) || 1.2,
    depth: at(dimensions, ['depth', 'thickness', 'z']) || at(asset, ['depth', 'thickness', 'depth_m']) || Number(arrayDimensions?.[2]) || 0.08,
  };
}

async function resolveWindowDimensionsForPlacement(asset, catalogAssetId, projectState) {
  const catalog = readWindowCatalogDimensions(asset);
  const baseScale = Array.isArray(asset?.scale) && asset.scale.length === 3 ? asset.scale : [1, 1, 1];
  const calibration = projectState?.scene_calibration?.scaleFactor || { x: 1, y: 1, z: 1 };
  const effectiveScale = [
    Number(baseScale[0] || 1) * Number(calibration.x || 1),
    Number(baseScale[1] || 1) * Number(calibration.y || 1),
    Number(baseScale[2] || 1) * Number(calibration.z || 1),
  ].map((value) => Math.abs(Number(value)) || 1);

  let dimensions = null;
  let axisYawCorrection = 0;
  const sourceUrl = String(asset?.url || asset?.src || asset?.model_url || '').split('?')[0].split('#')[0];
  if (/\.(glb|gltf)$/i.test(sourceUrl)) {
    try {
      const bounds = await loadDoorIntrinsicBounds(asset);
      const sx = bounds.x * effectiveScale[0];
      const sy = bounds.y * effectiveScale[1];
      const sz = bounds.z * effectiveScale[2];
      axisYawCorrection = sz > sx ? 90 : 0;
      dimensions = { width: Math.max(sx, sz), height: sy, thickness: Math.max(0.025, Math.min(sx, sz)) };
    } catch (error) {
      console.warn('[WindowPlacement] GLB bounds could not be measured; using catalog dimensions.', error);
    }
  }

  if (!dimensions) {
    dimensions = {
      width: Math.max(catalog.width * effectiveScale[0], catalog.width * effectiveScale[2]),
      height: catalog.height * effectiveScale[1],
      thickness: Math.max(0.025, catalog.depth * Math.min(effectiveScale[0], effectiveScale[2])),
    };
  }

  const rawSillHeight = Number(asset?.sillHeight ?? asset?.sill_height ?? asset?.windowSillHeight ?? asset?.window_sill_height ?? 0.9);
  const sillHeight = Number.isFinite(rawSillHeight) && rawSillHeight >= 0 ? rawSillHeight : 0.9;
  const result = { ...dimensions, sillHeight, axisYawCorrection };
  if (result.width < 0.25 || result.width > 4.5 || result.height < 0.25 || result.height > 3.5 || result.thickness <= 0 || result.thickness > 1 || result.sillHeight > 3) {
    throw new Error(`Window dimensions ${result.width.toFixed(3)} × ${result.height.toFixed(3)}m (sill ${result.sillHeight.toFixed(2)}m) are outside safe opening limits.`);
  }
  console.info(`[WindowPlacement] ${asset?.name || catalogAssetId}: ${result.width.toFixed(3)}m × ${result.height.toFixed(3)}m; sill ${result.sillHeight.toFixed(3)}m.`);
  return result;
}

const BIMViewer = ({ activeProject, onDelete, onAdd, onReplaceProject, onOpenSavedLayout, onSavedLayoutCreated }) => {
  const { file, jobId, fileName } = activeProject || {};
  const containerRef = useRef(null);
  const tooltipRef = useRef(null);
  const sketchIfcHiddenWallIdsRef = useRef(new Set());
  const doorInsertionInFlightRef = useRef(false);
  const windowInsertionInFlightRef = useRef(false);
  const [isLeftPanelOpen, setIsLeftPanelOpen] = useState(true);
  const [isRightPanelOpen, setIsRightPanelOpen] = useState(true);
  const roomWorkspacePanelLayoutRef = useRef(null);
  const [leftTab, setLeftTab] = useState('explorer');
  const [catalogSearchTerm, setCatalogSearchTerm] = useState('');
  const [isMaxView, setIsMaxView] = useState(false);
  const editorChromeInsets = useMemo(() => getEditorChromeInsets({
    leftPanelOpen: isLeftPanelOpen,
    rightPanelOpen: isRightPanelOpen,
    maxView: isMaxView,
    leftPanelWidth: 300,
    rightPanelWidth: 320,
    gutter: 16,
  }), [isLeftPanelOpen, isRightPanelOpen, isMaxView]);
  const [rightTab, setRightTab] = useState('properties');
  const isRoomWorkspaceFocusLayout = !isLeftPanelOpen && !isRightPanelOpen;
  const toggleRoomWorkspaceFocusLayout = useCallback(() => {
    if (isLeftPanelOpen || isRightPanelOpen) {
      roomWorkspacePanelLayoutRef.current = {
        left: isLeftPanelOpen,
        right: isRightPanelOpen,
      };
      setIsLeftPanelOpen(false);
      setIsRightPanelOpen(false);
      return;
    }
    const previous = roomWorkspacePanelLayoutRef.current || { left: true, right: true };
    setIsLeftPanelOpen(previous.left !== false);
    setIsRightPanelOpen(previous.right !== false);
    roomWorkspacePanelLayoutRef.current = null;
  }, [isLeftPanelOpen, isRightPanelOpen]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showRenderStudio, setShowRenderStudio] = useState(false);
  const [showReplaceAssetModal, setShowReplaceAssetModal] = useState(false);
  const [showCeilingDesigner, setShowCeilingDesigner] = useState(false);
  const [ifcCeilingEntityIds, setIfcCeilingEntityIds] = useState([]);
  const [ceilingPlanContext, setCeilingPlanContext] = useState(null);
  const ceilingPlanCameraSnapshotRef = useRef(null);
  const [replaceTargetId, setReplaceTargetId] = useState(null);
  const [replaceTargetItem, setReplaceTargetItem] = useState(null);
  const [isLayoutSaving, setIsLayoutSaving] = useState(false);
  const [lastClickPos, setLastClickPos] = useState({ x: 0, y: 0 });
  const [cameraProjection, setCameraProjection] = useState('perspective');
  const [showRoomBrowser, setShowRoomBrowser] = useState(false);
  const [isRoomNavigatorVisible, setIsRoomNavigatorVisible] = useState(true);
  const [showSketchEditor, setShowSketchEditor] = useState(false);
  const [activeRoomContext, setActiveRoomContext] = useState(null);
  const [isRoomFocusEditing, setIsRoomFocusEditing] = useState(false);
  const [roomVisibilityMode, setRoomVisibilityMode] = useState('room-cutaway');
  const [roomCameraMode, setRoomCameraMode] = useState('free');
  const activeRoomContextRef = useRef(null);
  const attachActiveRoomMetadata = (asset, position) => {
    const room = activeRoomContextRef.current;
    if (!room || !isPositionInsideRoom(room, position)) return asset;
    return {
      ...asset,
      roomId: String(room.id),
      roomLabel: room.label || room.semanticSpace?.name || null,
    };
  };
  const [roomAnalysisState, setRoomAnalysisState] = useState({ status: 'idle', rooms: [], levels: [], warnings: [], error: '' });
  const roomAnalysisAbortRef = useRef(null);

  // A new project always opens in the architectural perspective overview. Keep
  // the toolbar indicator in sync if the previous project ended in flat view.
  useEffect(() => {
    setCameraProjection('perspective');
  }, [file, jobId]);
  const [savedCameraViews, setSavedCameraViews] = useState([]);
  const [wallSurfaceScope, setWallSurfaceScope] = useState('both');
  const [materialCatalogContext, setMaterialCatalogContext] = useState('general');
  const [floorTileSettings, setFloorTileSettings] = useState({ repeat: [2, 2], uvRotation: 0 });

  // Add the useCatalog hook call[cite: 1]
  const { tree: catalogTree, loading: catalogLoading, error: catalogError } = useCatalog();
  const { materialLibrary, loading: materialLibraryLoading, error: materialLibraryError } = useMaterialLibrary();
  
  const [isDarkMode, setIsDarkMode] = useState(document.documentElement.classList.contains('dark'));
  const toggleTheme = () => {
    if (isDarkMode) {
      document.documentElement.classList.remove('dark');
      setIsDarkMode(false);
    } else {
      document.documentElement.classList.add('dark');
      setIsDarkMode(true);
    }
  };

  const {
    projectState, projectStateRef, projectStateHydratedRef, saveStatus, lastSavedTime,
    availableAssets, availableLayouts, layoutsLoading, layoutsError, homeTemplates,
    savedLayouts, savedLayoutsLoading, savedLayoutsError, saveRenderedLayout, updateSavedLayout, updateSavedLayoutSnapshot, deleteSavedLayout,
    toastMessage, customColor, applyMaterial, applyMaterialToAllWalls, applyMaterialDefinition, applyMaterialDefinitionToAllWalls, updateAsset, adjustMountedAssetPlacement, setFurnitureGroup,
    deleteAsset, replaceAsset, spawnAsset, applyTemplate, setCustomColor, adoptIsolatedAsset,
    updateStructuralEdit, setAssetLightEnabled, setAssetLightIntensity, setRoomCeilingDesigns, setCeilingHiddenEntityIds,
    transformFurnitureForCalibration, repairLegacyCalibrationState, setToastMessage,
    undo, redo, canUndo, canRedo, beginHistoryTransaction, endHistoryTransaction, cancelHistoryTransaction, setRoomProperties, setSketchDocument, saveNow
  } = useProjectSync(activeProject);
  const ceilingLightingAssets = useMemo(() => getCeilingLightingCatalog(), []);

  const loadRoomAnalysis = useCallback(async ({ forceRebuild = false } = {}) => {
    if (!jobId) return;
    if (!projectStateHydratedRef.current) {
      setRoomAnalysisState((previous) => ({ ...previous, status: 'error', error: 'Project state is still loading. Open Rooms again after the project finishes loading.' }));
      return;
    }
    roomAnalysisAbortRef.current?.abort();
    const controller = new AbortController();
    roomAnalysisAbortRef.current = controller;
    setRoomAnalysisState((previous) => ({ ...previous, status: 'loading', error: '' }));
    try {
      // Room selection has its own API contract. It must not depend on the
      // ceiling designer's schema or ceiling-candidate processing.
      const response = await fetch(`${API_BASE_URL}/api/projects/${encodeURIComponent(jobId)}/room-analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRebuild: Boolean(forceRebuild) }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const details = payload.details ? `\n${payload.details}` : '';
        throw new Error(`${payload.error || `Room analysis failed (${response.status}).`}${details}`);
      }
      const validRoomContract = Number.isSafeInteger(Number(payload.schemaVersion))
        && Number(payload.schemaVersion) >= 1
        && payload.contract === 'hci.room-analysis'
        && payload.coordinateSystem === 'hci-y-up-xz-horizontal'
        && Array.isArray(payload.rooms)
        && Array.isArray(payload.levels);
      if (!validRoomContract) {
        throw new Error(`The backend returned an invalid room-analysis contract (schema ${payload.schemaVersion ?? 'missing'}). Restart the backend with the matching room-analysis service.`);
      }
      const rooms = payload.rooms.filter((room) => (
        room?.id && room?.levelId && Array.isArray(room.boundary?.outer) && room.boundary.outer.length >= 3
      ));
      if (!rooms.length) {
        const diagnostics = Array.isArray(payload.warnings) && payload.warnings.length
          ? ` ${payload.warnings.join(' ')}`
          : '';
        throw new Error(`No usable room footprints were detected in this IFC model.${diagnostics}`);
      }
      setRoomAnalysisState({ status: 'ready', rooms, levels: payload.levels, warnings: payload.warnings || [], error: '', analysis: payload });
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setRoomAnalysisState((previous) => ({ ...previous, status: 'error', error: error?.message || 'Could not analyse room boundaries.' }));
      }
    }
  }, [jobId, projectStateHydratedRef]);

  useEffect(() => () => roomAnalysisAbortRef.current?.abort(), [jobId]);

  useEffect(() => {
    if (!file || !jobId || roomAnalysisState.status !== 'idle') return;
    if (!projectStateHydratedRef.current) return;
    void loadRoomAnalysis();
  }, [file, jobId, projectState, roomAnalysisState.status, loadRoomAnalysis, projectStateHydratedRef]);

  // The sketch document is the canonical editable room registry for the whole
  // product, not something that only exists after the user opens the 2D editor.
  // Seed imported IFC room records as soon as room analysis is ready so the 3D
  // navigator, room properties and ceiling designer all consume the same saved
  // polygons. The seeder preserves user boundary overrides and is idempotent.
  useEffect(() => {
    if (!file || !jobId || roomAnalysisState.status !== 'ready' || !projectStateHydratedRef.current) return;
    const current = normalizeSketchDocument(projectState.sketchDocument);
    const seeded = createSketchDocumentFromDetectedRooms(
      roomAnalysisState.rooms,
      roomAnalysisState.levels,
      current,
      projectState.roomProperties || {},
    );
    if (JSON.stringify(seeded) !== JSON.stringify(current)) {
      setSketchDocument(seeded, { history: false, syncRoomProperties: true });
    }
  }, [
    file,
    jobId,
    roomAnalysisState.status,
    roomAnalysisState.rooms,
    roomAnalysisState.levels,
    projectState.sketchDocument,
    projectState.roomProperties,
    projectStateHydratedRef,
    setSketchDocument,
  ]);

  const roomNavigationModel = useMemo(() => buildRoomNavigationModel({
    detectedRooms: roomAnalysisState.rooms,
    sketchDocument: projectState.sketchDocument,
    levels: roomAnalysisState.levels,
    roomProperties: projectState.roomProperties || {},
  }), [roomAnalysisState.rooms, roomAnalysisState.levels, projectState.sketchDocument, projectState.roomProperties]);
  const roomNavigatorData = useMemo(() => resolveRoomNavigatorData({
    canonicalRooms: roomNavigationModel.rooms,
    detectedRooms: roomAnalysisState.rooms,
    canonicalLevels: roomNavigationModel.levels,
    detectedLevels: roomAnalysisState.levels,
  }), [roomNavigationModel.rooms, roomNavigationModel.levels, roomAnalysisState.rooms, roomAnalysisState.levels]);
  const ceilingAuthoredRooms = useMemo(() => roomNavigationModel.rooms.filter((room) => (
    (room?.source === 'manual'
      || room?.source === '2d-authored'
      || room?.isBoundaryOverride === true
      || room?.navigationSource === '2d-authored'
      || room?.navigationSource === 'ifc-boundary-override'
      || ['ifc-wall-loop', 'ifc-area-region', 'ifc-boundary-edit'].includes(room?.metadata?.authoringMode))
    && Array.isArray(room?.boundary?.outer)
    && room.boundary.outer.length >= 3
  )), [roomNavigationModel.rooms]);
  // The ceiling renderer must validate against the same canonical room list
  // displayed by RoomMapNavigator, including saved 2D boundary overrides.
  // Passing only the raw IFC analysis makes a valid authored ceiling look stale
  // because its boundary fingerprint differs from the original detector room.
  const roomRegistryForCeilings = useMemo(() => (
    roomAnalysisState.status === 'ready' && roomAnalysisState.analysis
      ? {
        ...roomAnalysisState.analysis,
        rooms: roomNavigationModel.rooms.map((room) => ({
          ...room,
          geometry: { ...(room.geometry || {}), boundary: room.boundary },
        })),
      }
      : null
  ), [roomAnalysisState.status, roomAnalysisState.analysis, roomNavigationModel.rooms]);

  const applySavedWallFinishToPreview = async (sourceWallGlobalId, previewModelId) => {
    const existingWallMaterial = projectStateRef.current?.materials?.[sourceWallGlobalId];
    if (!existingWallMaterial) return;

    // Native IFC materials are editor overlays. When a door/window operation
    // swaps the source wall for an isolated wall-with-openings model, transfer
    // that finish to the visible preview without changing its authoritative
    // persistence key (the original wall GlobalId).
    const previewWallMaterial = { ...existingWallMaterial, surfaceScope: null };
    delete previewWallMaterial.surfaces;
    let applied = await applyMaterialDefinitionToSceneTarget(
      refs.viewerRef.current,
      previewModelId,
      previewWallMaterial,
    );
    if (!applied) {
      const previewEntity = refs.viewerRef.current?.scene?.objects?.[sourceWallGlobalId];
      if (previewEntity?.model?.id === previewModelId) {
        applied = await applyMaterialDefinitionToSceneTarget(
          refs.viewerRef.current,
          sourceWallGlobalId,
          previewWallMaterial,
        );
      }
    }
    if (!applied) {
      console.warn('[BIMViewer] Existing wall finish could not be transferred to the cut-wall preview:', sourceWallGlobalId);
    }
  };

  const insertDoor = async (asset, wallSnapData) => {
    if (!file || !jobId || doorInsertionInFlightRef.current) return;

    const { position, rotation, wallGlobalId } = wallSnapData || {};
    if (!wallGlobalId || !Array.isArray(position) || position.length !== 3 ||
        !position.every(Number.isFinite) || !Array.isArray(rotation) || rotation.length !== 3 ||
        !rotation.every(Number.isFinite)) {
      setToastMessage('Could not place door: valid wall and placement coordinates are required.');
      return;
    }

    const alreadyHasHostedDoor = (projectStateRef.current?.furniture || []).some((item) => (
      item?.doorHostWallId === wallGlobalId
    ));
    if (alreadyHasHostedDoor) {
      setToastMessage('This wall already has a hosted door. Undo the previous placement before adding another; multi-door wall updates need a cumulative backend opening operation.');
      return;
    }

    const doorSurfacePosition = [...position];
    const hostWallAlreadyHidden = projectStateRef.current?.structural_edits?.[wallGlobalId]?.visible === false;
    const catalogAssetId = asset.catalogId ?? (
      typeof asset.id === 'string' && asset.id.startsWith('cat_')
        ? asset.id.slice(4)
        : asset.id
    );

    // Start before the first await. This makes door placement one atomic history
    // transaction and prevents Ctrl+Z from undoing an unrelated edit while the
    // backend is still calculating the opening.
    doorInsertionInFlightRef.current = true;
    let historyTransactionOpen = false;
    let hostWallVisibilityChangedByThisOperation = false;
    beginHistoryTransaction('Insert door');
    historyTransactionOpen = true;
    engineActions.setIsLoading(true);
    setToastMessage('Measuring door and cutting wall opening...');

    try {
      const doorDims = await resolveDoorDimensionsForPlacement(asset, catalogAssetId, projectStateRef.current);
      const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
      const response = await fetch(`${API_BASE_URL}/api/elements/${jobId}/${wallGlobalId}/insert-door`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: catalogAssetId,
          position: doorSurfacePosition,
          rotation,
          ...doorDims,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || `Failed to insert door (${response.status})`);

      // `fileUrl` is the full building IFC. Never silently load it as a wall
      // replacement: that duplicates every building element and makes undo,
      // picking and visibility reconciliation ambiguous. Require the wall-only
      // preview produced by the current backend route.
      if (!data.previewFileUrl) {
        throw new Error('The backend did not return a wall-only previewFileUrl. Update the IFC editor backend before placing doors.');
      }
      if (!data.doorPlacement || !Array.isArray(data.doorPlacement.position) ||
          data.doorPlacement.position.length !== 3 || !data.doorPlacement.position.every(Number.isFinite) ||
          !Array.isArray(data.doorPlacement.rotation) || data.doorPlacement.rotation.length !== 3 ||
          !data.doorPlacement.rotation.every(Number.isFinite)) {
        throw new Error('The backend returned no valid door placement. The wall was not modified in the viewport.');
      }

      // Capture the original main-IFC entity BEFORE loading the replacement IFC.
      // Both IFCs contain the same GlobalId; the replacement can shadow the native
      // entity in xeokit's scene.objects map, but this direct reference survives.
      if (!engineActions.rememberNativeEntity(wallGlobalId)) {
        throw new Error('Could not safely identify the original host wall. No wall visibility was changed.');
      }
      if (!engineActions.setNativeEntityVisibleForEdit(wallGlobalId, false)) {
        throw new Error('Could not hide the original host wall safely. Door placement was cancelled.');
      }
      hostWallVisibilityChangedByThisOperation = !hostWallAlreadyHidden;
      updateStructuralEdit(wallGlobalId, 'visible', false, false);
      clearNativeIFCMaterialOverride(refs.viewerRef.current, wallGlobalId);

      const modifiedWallId = `${wallGlobalId}_cut_${Date.now()}`;
      await engineActions.loadIFCAssetIntoScene(
        modifiedWallId,
        data.previewFileUrl,
        null,
        null,
        { fileType: 'ifc', isNativeIsolation: true, nativeSourceId: wallGlobalId, sourceJobId: jobId }
      );
      await applySavedWallFinishToPreview(wallGlobalId, modifiedWallId);
      adoptIsolatedAsset(wallGlobalId, modifiedWallId, data.previewFileUrl, 'Wall with Void', [0, 0, 0], [0, 0, 0], [1, 1, 1], {
        nativeSourceId: wallGlobalId,
        isNativeIsolation: true,
      });

      // Keep placement metadata on the per-instance object, never on the shared
      // catalog record. The door and cut-wall state commit together as one action.
      const placedDoorAsset = { ...asset, hostWallId: wallGlobalId, doorDimensions: doorDims };
      await spawnAsset(placedDoorAsset, data.doorPlacement.position, engineActions.loadIFCAssetIntoScene, data.doorPlacement.rotation);
      endHistoryTransaction();
      historyTransactionOpen = false;
    } catch (error) {
      console.error('[BIMViewer] Door insertion failed:', error);
      if (historyTransactionOpen) {
        cancelHistoryTransaction();
        historyTransactionOpen = false;
      }
      // State rollback is asynchronous from React's perspective. Restore the
      // native entity immediately as well, so a failed insertion never strands
      // the original wall hidden behind a missing/failed preview model.
      if (hostWallVisibilityChangedByThisOperation) {
        engineActions.restoreNativeEntityVisibility(wallGlobalId);
      }
      setToastMessage(`Door placement cancelled: ${error.message}`);
    } finally {
      doorInsertionInFlightRef.current = false;
      engineActions.setIsLoading(false);
    }
  };

  const insertWindow = async (asset, wallPlacement) => {
    if (!file || !jobId || windowInsertionInFlightRef.current) return;

    const wallHost = wallPlacement?.wallHost;
    const wallGlobalId = wallHost?.hostGlobalId;
    const hitPoint = wallHost?.hitPoint;
    if (wallHost?.hostType !== 'ifc' || !wallGlobalId || !Array.isArray(hitPoint) ||
        hitPoint.length !== 3 || !hitPoint.every(Number.isFinite)) {
      setToastMessage('Windows can currently create openings only in verified IFC walls. GLB wall subtraction is not enabled yet.');
      return;
    }

    const currentState = projectStateRef.current || {};
    const currentFurniture = Array.isArray(currentState.furniture) ? currentState.furniture : [];
    const catalogAssetId = asset.catalogId ?? (
      typeof asset.id === 'string' && asset.id.startsWith('cat_') ? asset.id.slice(4) : asset.id
    );
    const instanceId = `${String(asset.id || catalogAssetId || 'window').replace(/[^A-Za-z0-9_.-]/g, '_')}_window_${Date.now()}`;

    windowInsertionInFlightRef.current = true;
    let historyTransactionOpen = false;
    let hostWallVisibilityChangedByThisOperation = false;
    beginHistoryTransaction('Insert window');
    historyTransactionOpen = true;
    engineActions.setIsLoading(true);
    setToastMessage('Calculating IFC window opening...');

    try {
      const windowDimensions = await resolveWindowDimensionsForPlacement(asset, catalogAssetId, currentState);
      const existingDoors = currentFurniture
        .filter((item) => String(item?.doorHostWallId || '') === String(wallGlobalId))
        .map((item) => ({
          instanceId: item.instanceId,
          assetId: item.id,
          wallGlobalId,
          // Door opening placement is stored at the wall-run centre. The door
          // engine deliberately ignores its vertical value and anchors to floor.
          position: item.position,
          dimensions: item.doorDimensions || {},
        }));
      const existingWindows = currentFurniture
        .filter((item) => String(item?.windowHostWallId || '') === String(wallGlobalId))
        .map((item) => ({
          instanceId: item.instanceId,
          assetId: item.id,
          name: item.name,
          wallGlobalId,
          position: item.wallHost?.hitPoint,
          dimensions: item.windowDimensions || {},
        }));

      const response = await fetch(`${API_BASE_URL}/api/elements/${jobId}/${wallGlobalId}/insert-window`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: String(catalogAssetId || asset.id),
          instanceId,
          name: asset.name || 'Catalog Window',
          position: [...hitPoint],
          dimensions: windowDimensions,
          wallOpenings: { doors: existingDoors, windows: existingWindows },
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || `Window insertion failed (${response.status}).`);
      if (!data.previewFileUrl) throw new Error('The IFC window engine did not return a wall-only preview. The viewport was not changed.');
      if (!data.windowPlacement || !Array.isArray(data.windowPlacement.position) ||
          data.windowPlacement.position.length !== 3 || !data.windowPlacement.position.every(Number.isFinite) ||
          !Array.isArray(data.windowPlacement.rotation) || data.windowPlacement.rotation.length !== 3 ||
          !data.windowPlacement.rotation.every(Number.isFinite)) {
        throw new Error('The IFC window engine returned an invalid placement transform.');
      }

      // Preserve the original IFC entity reference before the preview model
      // shadows its GlobalId. The preview replaces any older isolated preview
      // of this wall so all hosted door/window cuts remain cumulative.
      if (!engineActions.rememberNativeEntity(wallGlobalId)) {
        throw new Error('Could not safely identify the original IFC wall. No viewport changes were made.');
      }
      const wasAlreadyHidden = currentState.structural_edits?.[wallGlobalId]?.visible === false;
      if (!engineActions.setNativeEntityVisibleForEdit(wallGlobalId, false)) {
        throw new Error('Could not hide the original host wall safely. Window placement was cancelled.');
      }
      hostWallVisibilityChangedByThisOperation = !wasAlreadyHidden;
      updateStructuralEdit(wallGlobalId, 'visible', false, false);
      clearNativeIFCMaterialOverride(refs.viewerRef.current, wallGlobalId);

      const previousWallPreviews = currentFurniture.filter((item) => (
        item?.isNativeIsolation === true && String(item?.nativeSourceId || '') === String(wallGlobalId)
      ));
      for (const previousPreview of previousWallPreviews) {
        deleteAsset(refs.viewerRef, previousPreview.instanceId, { silent: true });
      }

      const modifiedWallId = `${wallGlobalId}_window_openings_${Date.now()}`;
      await engineActions.loadIFCAssetIntoScene(
        modifiedWallId,
        data.previewFileUrl,
        null,
        null,
        { fileType: 'ifc', isNativeIsolation: true, nativeSourceId: wallGlobalId, sourceJobId: jobId }
      );
      await applySavedWallFinishToPreview(wallGlobalId, modifiedWallId);
      adoptIsolatedAsset(wallGlobalId, modifiedWallId, data.previewFileUrl, 'Wall with Openings', [0, 0, 0], [0, 0, 0], [1, 1, 1], {
        nativeSourceId: wallGlobalId,
        isNativeIsolation: true,
      });

      const placedWindowAsset = {
        ...asset,
        id: String(catalogAssetId || asset.id),
        instanceId,
        wallHost,
        placementSurface: 'wall',
        wallPlacementKind: 'opening',
        pivotMode: 'center',
        windowHostWallId: wallGlobalId,
        windowDimensions,
      };
      await spawnAsset(
        attachActiveRoomMetadata(placedWindowAsset, data.windowPlacement.position),
        data.windowPlacement.position,
        engineActions.loadIFCAssetIntoScene,
        [
          data.windowPlacement.rotation[0],
          data.windowPlacement.rotation[1] + Number(windowDimensions.axisYawCorrection || 0),
          data.windowPlacement.rotation[2],
        ],
      );

      endHistoryTransaction();
      historyTransactionOpen = false;
      setToastMessage('Window placed and IFC wall opening created.');
    } catch (error) {
      console.error('[BIMViewer] Window insertion failed:', error);
      if (historyTransactionOpen) {
        cancelHistoryTransaction();
        historyTransactionOpen = false;
      }
      if (hostWallVisibilityChangedByThisOperation) {
        engineActions.restoreNativeEntityVisibility(wallGlobalId);
      }
      setToastMessage(`Window placement cancelled: ${error.message}`);
    } finally {
      windowInsertionInFlightRef.current = false;
      engineActions.setIsLoading(false);
    }
  };

  const {
    refs, state: engineState, actions: engineActions,
  } = useBIMEngine(
    activeProject,
    projectStateRef,
    projectState,
    (asset, data) => {
      if (asset.type === 'door') {
        insertDoor(asset, data);
      } else if (asset.wallPlacementKind === 'opening' || asset.type === 'window') {
        insertWindow(asset, data);
      } else {
        const mountedPlacement = resolveMountedAssetPlacement(asset, data);
        if (mountedPlacement) {
          spawnAsset(
            attachActiveRoomMetadata(mountedPlacement.asset, mountedPlacement.position),
            mountedPlacement.position,
            engineActions.loadIFCAssetIntoScene,
            mountedPlacement.rotation,
          );
        } else {
          const placementPosition = Array.isArray(data) ? data : data?.position;
          spawnAsset(attachActiveRoomMetadata(asset, placementPosition), placementPosition, engineActions.loadIFCAssetIntoScene);
        }
      }
    },
    setIsRightPanelOpen,
    setRightTab,
    transformFurnitureForCalibration,
    repairLegacyCalibrationState,
    isDarkMode,
    projectStateHydratedRef
  );

  // Keep the latest camera actions available to effects without depending on
  // the hook's per-render actions wrapper object.
  const roomCameraActionsRef = useRef({});
  roomCameraActionsRef.current = {
    selectRoom: engineActions.selectRoom,
    focusRoomForEditing: engineActions.camera?.focusRoomForEditing,
    updateRoomFocusRoom: engineActions.camera?.updateRoomFocusRoom,
    setRoomBoundaryLock: engineActions.camera?.setRoomBoundaryLock,
    setViewportInsets: engineActions.camera?.setViewportInsets,
    refitActiveRoom: engineActions.camera?.refitActiveRoom,
    snapshot: engineActions.camera?.snapshot,
    isRoomOrbitLocked: engineActions.camera?.isRoomOrbitLocked,
    moveRoomCameraFromNavigator: engineActions.camera?.moveRoomCameraFromNavigator,
    orbitRoomCameraFromNavigator: engineActions.camera?.orbitRoomCameraFromNavigator,
    panRoomCameraFromNavigator: engineActions.camera?.panRoomCameraFromNavigator,
    zoomRoomCameraFromNavigator: engineActions.camera?.zoomRoomCameraFromNavigator,
    setRoomCameraHeadingFromNavigator: engineActions.camera?.setRoomCameraHeadingFromNavigator,
    setRoomOrbitLock: engineActions.camera?.setRoomOrbitLock,
  };
  const getRoomCameraPose = useCallback(() => roomCameraActionsRef.current.snapshot?.() || null, []);
  const getRoomOrbitLocked = useCallback(() => roomCameraActionsRef.current.isRoomOrbitLocked?.() || false, []);
  const moveRoomCameraFromNavigator = useCallback((position) => roomCameraActionsRef.current.moveRoomCameraFromNavigator?.(position) || false, []);
  const orbitRoomCameraFromNavigator = useCallback((delta) => roomCameraActionsRef.current.orbitRoomCameraFromNavigator?.(delta) || false, []);
  const panRoomCameraFromNavigator = useCallback((delta) => roomCameraActionsRef.current.panRoomCameraFromNavigator?.(delta) || false, []);
  const zoomRoomCameraFromNavigator = useCallback((delta) => roomCameraActionsRef.current.zoomRoomCameraFromNavigator?.(delta) || false, []);
  const rotateRoomCameraFromNavigator = useCallback((heading) => roomCameraActionsRef.current.setRoomCameraHeadingFromNavigator?.(heading) || false, []);
  const setRoomOrbitLockFromNavigator = useCallback((enabled) => roomCameraActionsRef.current.setRoomOrbitLock?.(enabled, activeRoomContextRef.current) || false, []);

  const lastRoomViewportInsetsRef = useRef(null);
  useEffect(() => {
    const insets = {
      ...editorChromeInsets,
      top: 82,
      bottom: 108,
    };
    const previous = lastRoomViewportInsetsRef.current;
    lastRoomViewportInsetsRef.current = insets;
    roomCameraActionsRef.current.setViewportInsets?.(insets);
    const layoutChanged = previous && ['left', 'right', 'top', 'bottom']
      .some((key) => Math.abs(Number(previous[key] || 0) - Number(insets[key] || 0)) > 1);
    if (layoutChanged && isRoomFocusEditing && activeRoomContextRef.current?.id) {
      roomCameraActionsRef.current.refitActiveRoom?.({ duration: 0.26 });
    }
  }, [editorChromeInsets.left, editorChromeInsets.right, isRoomFocusEditing]);

  // Keep source IFC wall visibility and authored parametric replacements in one
  // project-history transaction. Undo therefore restores both the native wall
  // and the sketch document instead of leaving two coincident wall meshes.
  useEffect(() => {
    const normalized = normalizeSketchDocument(projectState?.sketchDocument);
    sketchIfcHiddenWallIdsRef.current = new Set(normalized.walls
      .filter((wall) => wall.source === 'ifc' && wall.adopted === true && (wall.geometryEdited === true || wall.deleted === true || wall.visible === false) && wall.sourceGlobalId)
      .map((wall) => String(wall.sourceGlobalId)));
  }, [projectState?.sketchDocument]);

  const handleSketchDocumentChange = useCallback((document, options = {}) => {
    const normalized = normalizeSketchDocument(document);
    const desiredHiddenIds = new Set(normalized.walls
      .filter((wall) => wall.source === 'ifc' && wall.adopted === true && (wall.geometryEdited === true || wall.deleted === true || wall.visible === false) && wall.sourceGlobalId)
      .map((wall) => String(wall.sourceGlobalId)));
    const previousHiddenIds = sketchIfcHiddenWallIdsRef.current;
    const toHide = [...desiredHiddenIds].filter((id) => !previousHiddenIds.has(id));
    const toRestore = [...previousHiddenIds].filter((id) => !desiredHiddenIds.has(id));

    if (!toHide.length && !toRestore.length) {
      setSketchDocument(normalized, options);
      return true;
    }

    const changedNativeIds = [];
    beginHistoryTransaction('Edit imported IFC wall');
    try {
      for (const entityId of toHide) {
        const remembered = engineActions.rememberNativeEntity?.(entityId);
        if (!remembered || remembered.originalVisible === false) {
          throw new Error(`The original IFC wall ${entityId} is unavailable or already hidden. Its parametric replacement was not applied.`);
        }
        const hidden = engineActions.setNativeEntityVisibleForEdit?.(entityId, false) === true;
        if (!hidden) throw new Error(`Could not hide original IFC wall ${entityId}; the duplicate-safe replacement was cancelled.`);
        changedNativeIds.push(entityId);
        updateStructuralEdit(entityId, 'visible', false, false);
      }
      for (const entityId of toRestore) {
        if (!engineActions.restoreNativeEntityVisibility?.(entityId)) {
          throw new Error(`Could not restore original IFC wall ${entityId}.`);
        }
        updateStructuralEdit(entityId, 'visible', null, false);
        changedNativeIds.push(entityId);
      }
      setSketchDocument(normalized, options);
      endHistoryTransaction();
      sketchIfcHiddenWallIdsRef.current = desiredHiddenIds;
      return true;
    } catch (error) {
      for (const entityId of changedNativeIds) {
        if (previousHiddenIds.has(entityId)) {
          engineActions.setNativeEntityVisibleForEdit?.(entityId, false);
          updateStructuralEdit(entityId, 'visible', false, false);
        } else {
          engineActions.restoreNativeEntityVisibility?.(entityId);
          updateStructuralEdit(entityId, 'visible', null, false);
        }
      }
      cancelHistoryTransaction();
      setToastMessage(`IFC wall edit cancelled: ${error.message}`);
      return false;
    }
  }, [setSketchDocument, engineActions, updateStructuralEdit, beginHistoryTransaction, endHistoryTransaction, cancelHistoryTransaction, setToastMessage]);

  useEffect(() => {
    const handlePlacementWarning = (event) => {
      const message = String(event?.detail?.message || 'This surface cannot host the selected asset.');
      setToastMessage(message);
      window.clearTimeout(handlePlacementWarning.timeoutId);
      handlePlacementWarning.timeoutId = window.setTimeout(() => setToastMessage(null), 4200);
    };
    window.addEventListener('hci:placement-warning', handlePlacementWarning);
    return () => {
      window.removeEventListener('hci:placement-warning', handlePlacementWarning);
      window.clearTimeout(handlePlacementWarning.timeoutId);
    };
  }, [setToastMessage]);

  // Discover original IFC ceiling/roof entities after the main model has
  // finished loading. The UI only offers hide/show controls when a real ceiling
  // source exists in this model.
  useEffect(() => {
    if (!file) {
      setIfcCeilingEntityIds([]);
      return undefined;
    }
    if (engineState.isLoading) {
      setIfcCeilingEntityIds([]);
      return undefined;
    }
    let active = true;
    const frame = window.requestAnimationFrame(() => {
      if (!active) return;
      const ids = engineActions.getCeilingEntityIds?.() || [];
      setIfcCeilingEntityIds(Array.from(new Set(ids.map((id) => String(id)))));
    });
    return () => {
      active = false;
      window.cancelAnimationFrame(frame);
    };
  }, [file, jobId, engineState.isLoading]);

  // Room analysis and the engine are both initialized during render. Keep all
  // references to engineActions/engineState below the hook call to avoid the
  // temporal-dead-zone crash introduced by Room Editor V1.
  const syncRoomsActionRef = useRef(null);
  syncRoomsActionRef.current = engineActions.syncRooms;
  const syncRoomCeilingsActionRef = useRef(null);
  syncRoomCeilingsActionRef.current = engineActions.syncRoomCeilings;

  useEffect(() => {
    if (roomAnalysisState.status !== 'ready' || engineState.isLoading) return;
    syncRoomsActionRef.current?.(roomNavigationModel.rooms);
  }, [roomAnalysisState.status, roomNavigationModel.rooms, engineState.isLoading]);

  useEffect(() => {
    if (roomAnalysisState.status !== 'ready' || engineState.isLoading || !roomAnalysisState.analysis) return;
    const ceilings = projectState.ceilingDesigns || projectState.ceilings || [];
    syncRoomCeilingsActionRef.current?.(ceilings, roomRegistryForCeilings).catch((error) => {
      console.error('[BIMViewer] Could not validate saved ceilings against the current room registry:', error);
    });
  }, [roomAnalysisState.status, roomRegistryForCeilings, engineState.isLoading, projectState.ceilingDesigns, projectState.ceilings]);

  const selectRoomInEditor = useCallback((room, { focus = true, viewPreset = 'auto', eyeHeight = 1.55, cameraMode = 'focus' } = {}) => {
    if (!room) return;
    setShowRoomBrowser(false);
    activeRoomContextRef.current = room;
    setActiveRoomContext(room);
    setRoomVisibilityMode(cameraMode === 'room-lock' ? 'room-only' : 'room-cutaway');
    engineActions.selectRoom?.(room, { openProperties: false });
    if (!focus) return;

    if (cameraMode === 'room-lock') {
      const entered = engineActions.camera.enterRoom?.(room, {
        duration: 0.95,
        eyeHeight,
        viewPreset,
        lockBoundary: true,
      });
      setIsRoomFocusEditing(false);
      setRoomCameraMode(entered ? 'locked' : 'free');
      if (!entered) {
        const focused = engineActions.camera.focusRoomForEditing?.(room, { duration: 0.75 });
        setIsRoomFocusEditing(Boolean(focused));
      }
      setCameraProjection('perspective');
      return;
    }

    // Non-map room selection keeps the stable room-orbit editing mode.
    const focused = engineActions.camera.focusRoomForEditing?.(room, { duration: 0.95 });
    setIsRoomFocusEditing(Boolean(focused));
    setRoomCameraMode('free');
    if (!focused) engineActions.camera.focusRoom?.(room, 'perspective', 0.65);
    setCameraProjection('perspective');
  }, [engineActions]);

  const changeRoomCameraMode = useCallback((mode) => {
    const room = activeRoomContext || engineState.selectedRoom;
    if (mode === 'locked') {
      if (!room) return false;
      // Re-lock in place when the user is already in first-person mode. When
      // coming from orbit/overview, fly into the room first and install the
      // clamp after the camera flight completes.
      if (engineState.navMode === 'firstPerson') {
        setRoomVisibilityMode('room-only');
        const lockedInPlace = engineActions.camera.setRoomBoundaryLock?.(true, room) === true;
        if (lockedInPlace) {
          setRoomCameraMode('locked');
          return true;
        }
      }
      selectRoomInEditor(room, { cameraMode: 'room-lock', focus: true });
      return true;
    }

    // Focus view is the room-editing orbit: the look target remains inside the
    // selected polygon and camera distance stays at a room-sized scale. Context
    // visibility is controlled separately by Room / Ghost / Building buttons.
    if (!room) return false;
    engineActions.camera.setRoomBoundaryLock?.(false);
    engineActions.selectRoom?.(room, { openProperties: false });
    activeRoomContextRef.current = room;
    setActiveRoomContext(room);
    setRoomCameraMode('free');
    setRoomVisibilityMode('room-cutaway');
    const focused = engineActions.camera.focusRoomForEditing?.(room, { duration: 0.75, preset: 'corner-a' });
    setIsRoomFocusEditing(Boolean(focused));
    setCameraProjection('perspective');
    return Boolean(focused);
  }, [activeRoomContext, engineState.selectedRoom, engineActions, selectRoomInEditor]);

  useEffect(() => {
    // Room selection from the viewport is handled inside useBIMEngine. Keep a
    // separate room workspace context when that selection is made. Asset picks
    // clear engineState.selectedRoom, but must not close this room workspace.
    if (engineState.selectedRoom?.id) {
      const wasSelectedFromRoomNavigator = String(activeRoomContextRef.current?.id || '')
        === String(engineState.selectedRoom.id);
      activeRoomContextRef.current = engineState.selectedRoom;
      setActiveRoomContext(engineState.selectedRoom);
      // The room navigator owns the requested mode. In particular, selecting
      // a room for Walk must not be re-labelled as orbit editing by this effect.
      if (!wasSelectedFromRoomNavigator) {
        setRoomCameraMode('free');
        setRoomVisibilityMode(engineState.navMode === 'firstPerson' ? 'room-only' : 'room-cutaway');
        if (engineState.navMode === 'firstPerson') {
          setIsRoomFocusEditing(false);
        } else {
          const focused = roomCameraActionsRef.current.focusRoomForEditing?.(engineState.selectedRoom, { duration: 0.85 });
          setIsRoomFocusEditing(Boolean(focused));
        }
      }
    }
  // The selected room and navigation mode are the actual state dependencies;
  // camera actions are read through the latest-action ref above.
  }, [engineState.selectedRoom, engineState.navMode]);

  // Keep the selected 3D room, room visibility/cutaway context and camera lock in
  // sync with the latest 2D sketch document. This matters when a user redraws a
  // room boundary while its 3D interior is open.
  useEffect(() => {
    const activeId = String(activeRoomContextRef.current?.id || engineState.selectedRoom?.id || '');
    if (!activeId) return;
    const updatedRoom = roomNavigationModel.rooms.find((room) => String(room.id) === activeId);
    if (!updatedRoom) return;
    if (activeRoomContextRef.current !== updatedRoom) {
      activeRoomContextRef.current = updatedRoom;
      setActiveRoomContext(updatedRoom);
      if (String(engineState.selectedRoom?.id || '') === activeId) roomCameraActionsRef.current.selectRoom?.(updatedRoom, { openProperties: false });
      if (roomCameraMode === 'locked') roomCameraActionsRef.current.setRoomBoundaryLock?.(true, updatedRoom);
      else if (isRoomFocusEditing) roomCameraActionsRef.current.updateRoomFocusRoom?.(updatedRoom);
      // The activeRoomContext update below reapplies the reversible
      // RoomVisibilityController state with this latest boundary.
    }
  }, [roomNavigationModel.rooms, engineState.selectedRoom, roomCameraMode, roomVisibilityMode, isRoomFocusEditing]);

  useEffect(() => {
    if (roomCameraMode === 'locked' && engineState.navMode !== 'firstPerson') {
      setRoomCameraMode('free');
    }
  }, [roomCameraMode, engineState.navMode]);

  const roomFurniture = useMemo(
    () => getFurnitureInRoom(activeRoomContext, projectState.furniture || []),
    [activeRoomContext, projectState.furniture]
  );
  const nativeRoomElements = useMemo(
    () => (Array.isArray(activeRoomContext?.elements) ? activeRoomContext.elements : [])
      .filter((element) => !isRoomDiagnosticHelper({
        id: element?.globalId || element?.id,
        name: element?.name,
        type: element?.ifcType || element?.type,
      }, element)),
    [activeRoomContext]
  );
  const roomAssetVisibilityIds = useMemo(
    () => roomFurniture.map((item) => String(item?.instanceId || '')).filter(Boolean),
    [roomFurniture]
  );
  const roomNativeVisibilityIds = useMemo(
    () => nativeRoomElements.map((element) => String(element?.globalId || '')).filter(Boolean),
    [nativeRoomElements]
  );
  const setRoomVisibilityActionRef = useRef(engineActions.setRoomVisibilityMode);
  setRoomVisibilityActionRef.current = engineActions.setRoomVisibilityMode;
  useEffect(() => {
    if (!activeRoomContext?.id) return;
    setRoomVisibilityActionRef.current?.(activeRoomContext, roomVisibilityMode, {
      assetIds: roomAssetVisibilityIds,
      nativeIds: roomNativeVisibilityIds,
    });
  }, [activeRoomContext, roomVisibilityMode, roomAssetVisibilityIds, roomNativeVisibilityIds]);
  const activeRoomLabel = activeRoomContext
    ? activeRoomContext.label || projectState.roomProperties?.[activeRoomContext.id]?.name || activeRoomContext.semanticSpace?.name || 'Selected room'
    : '';
  const roomContextForPanel = useMemo(() => activeRoomContext
    ? { ...activeRoomContext, label: activeRoomLabel }
    : null, [activeRoomContext, activeRoomLabel]);

  const handleRoomCameraPreset = useCallback((preset) => {
    const room = activeRoomContext || engineState.selectedRoom;
    if (!room?.id) return false;
    engineActions.selectRoom?.(room, { openProperties: false });
    activeRoomContextRef.current = room;
    setActiveRoomContext(room);
    setRoomVisibilityMode('room-cutaway');
    setRoomCameraMode('free');
    const focused = engineActions.camera.focusRoomForEditing?.(room, {
      duration: 0.62,
      preset,
    });
    setIsRoomFocusEditing(Boolean(focused));
    setCameraProjection(preset === 'top' ? 'ortho' : 'perspective');
    return Boolean(focused);
  }, [activeRoomContext, engineState.selectedRoom, engineActions]);

  const returnToRoomOverview = useCallback(() => {
    if (!activeRoomContext) return;
    engineActions.selectRoom?.(activeRoomContext, { openProperties: false });
    setRoomVisibilityMode('room-cutaway');
    const focused = engineActions.camera.focusRoomForEditing?.(activeRoomContext, { duration: 0.72, preset: 'corner-a' });
    setIsRoomFocusEditing(Boolean(focused));
    setRoomCameraMode('free');
    if (!focused) engineActions.camera.focusRoom?.(activeRoomContext, 'perspective', 0.6);
    setCameraProjection('perspective');
  }, [activeRoomContext, engineActions]);

  const walkSelectedRoom = useCallback(() => {
    const room = activeRoomContext || engineState.selectedRoom;
    if (!room) return false;
    engineActions.selectRoom?.(room, { openProperties: false });
    setRoomVisibilityMode('room-only');
    const entered = engineActions.camera.enterRoom?.(room, { duration: 0.9, eyeHeight: 1.55, lockBoundary: true });
    setIsRoomFocusEditing(false);
    setRoomCameraMode(entered ? 'locked' : 'free');
    setCameraProjection('perspective');
    return Boolean(entered);
  }, [activeRoomContext, engineState.selectedRoom, engineActions]);

  const exitRoomCamera = useCallback(() => {
    engineActions.camera.setRoomBoundaryLock?.(false);
    engineActions.camera.exitRoom?.(0.85);
    setRoomCameraMode('free');
    setIsRoomFocusEditing(false);
    setRoomVisibilityMode('full-building');
    setCameraProjection('perspective');
    // Keep activeRoomContext so the navigator remains anchored to the last room.
  }, [engineActions]);

  const showRoomPlan = useCallback((room) => {
    if (!room) return;
    activeRoomContextRef.current = room;
    setActiveRoomContext(room);
    engineActions.selectRoom?.(room, { openProperties: false });
    engineActions.camera.focusRoom?.(room, 'plan', 0.7);
    setIsRoomFocusEditing(false);
    setRoomCameraMode('free');
    setCameraProjection('ortho');
  }, [engineActions]);

  const handleEditorViewChange = (mode) => {
    if (mode === '2d') {
      setShowSketchEditor(true);
      // Revalidate the room-analysis fingerprint against the canonical IFC on
      // every 2D entry. Calibration can replace jobs/:jobId/input.ifc while the
      // original browser File object remains unchanged.
      if (projectStateHydratedRef.current) void loadRoomAnalysis();
      return;
    }

    setShowSketchEditor(false);
    setIsRoomFocusEditing(false);
    setRoomCameraMode('free');
    setRoomVisibilityMode('full-building');
    engineActions.camera.overview?.(0.65);
    engineActions.camera.setProjection?.('perspective');
    setCameraProjection('perspective');
  };

  const handleSelectRoomAsset = useCallback((item) => {
    if (!item?.instanceId) return false;
    const selected = engineActions.selectPlacedAsset?.(item.instanceId);
    if (!selected) {
      setToastMessage('This room item is not currently loaded in the 3D scene. Wait for asset restoration to finish and try again.');
      return false;
    }
    setIsRightPanelOpen(true);
    setRightTab('properties');
    const canvasRect = refs.canvasRef.current?.getBoundingClientRect?.();
    if (canvasRect) {
      setLastClickPos({
        x: canvasRect.left + Math.min(canvasRect.width - 24, Math.max(24, canvasRect.width * 0.55)),
        y: canvasRect.top + Math.min(180, Math.max(48, canvasRect.height * 0.28)),
      });
    }
    return true;
  }, [engineActions, refs.canvasRef, setToastMessage]);

  const toggleRoomItemSelection = useCallback((descriptor) => {
    const selected = engineActions.toggleRoomItemSelection?.(descriptor);
    if (!selected) {
      setToastMessage('This room item is not available in the loaded scene. Check that the active IFC matches the room-analysis source, then reload the room.');
      window.setTimeout(() => setToastMessage(null), 3200);
    }
    return Boolean(selected);
  }, [engineActions, setToastMessage]);

  const selectRoomItems = useCallback((descriptors) => {
    const requested = Array.isArray(descriptors) ? descriptors : [];
    const selectedCount = engineActions.setRoomItemsSelection?.(requested) || 0;
    if (!selectedCount) {
      setToastMessage('None of the visible room items could be selected in the loaded scene.');
      window.setTimeout(() => setToastMessage(null), 3200);
    } else if (selectedCount < requested.length) {
      setToastMessage(`Selected ${selectedCount} of ${requested.length} visible room items. Some source elements were not loaded.`);
      window.setTimeout(() => setToastMessage(null), 3200);
    }
    return selectedCount;
  }, [engineActions, setToastMessage]);

  const openReplaceRoomAsset = useCallback((item) => {
    if (!item?.instanceId || item.doorHostWallId || item.windowHostWallId || item.isNativeIsolation || item.nativeSourceId) return;
    setReplaceTargetId(item.instanceId);
    setReplaceTargetItem({ ...item });
    setShowReplaceAssetModal(true);
  }, []);

  const deleteRoomAsset = useCallback((item) => {
    if (!item?.instanceId || item.doorHostWallId || item.windowHostWallId || item.isNativeIsolation || item.nativeSourceId) return;
    beginHistoryTransaction(`Remove ${item.name || 'room item'}`);
    try {
      deleteAsset(refs.viewerRef, item.instanceId);
      endHistoryTransaction();
      if (engineState.selectedAssetId === item.instanceId) engineActions.clearSelection();
      setToastMessage(`${item.name || 'Item'} removed from the room.`);
    } catch (error) {
      cancelHistoryTransaction();
      setToastMessage(error?.message || 'Could not remove this room item.');
    }
  }, [beginHistoryTransaction, cancelHistoryTransaction, deleteAsset, endHistoryTransaction, engineActions, engineState.selectedAssetId, refs.viewerRef, setToastMessage]);

  useEffect(() => {
    const handleAssetRestoreWarning = (event) => {
      const failures = Array.isArray(event?.detail?.failures) ? event.detail.failures : [];
      if (!failures.length) return;
      const names = failures.map((item) => item.instanceId).filter(Boolean).slice(0, 3);
      const suffix = failures.length > names.length ? ` and ${failures.length - names.length} more` : '';
      setToastMessage(
        `${failures.length} saved asset${failures.length === 1 ? '' : 's'} could not be loaded. Your saved placements were kept; check the console/network errors${names.length ? ` (${names.join(', ')}${suffix})` : ''}.`
      );
    };
    window.addEventListener('hci:assets-restore-warning', handleAssetRestoreWarning);
    return () => window.removeEventListener('hci:assets-restore-warning', handleAssetRestoreWarning);
  }, [setToastMessage]);

  useEffect(() => {
    const handleHistoryShortcut = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return;

      const key = String(event.key || '').toLowerCase();
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === 'y' && !event.shiftKey) {
        event.preventDefault();
        redo();
      }
    };

    window.addEventListener('keydown', handleHistoryShortcut);
    return () => window.removeEventListener('keydown', handleHistoryShortcut);
  }, [undo, redo]);

  const {
    state: renderState, config: renderConfig, setRenderConfig, executeRender,
    setRenderResult, setRenderError, renderCurrentProject,
  } = useCloudRender(activeProject, projectStateRef);
  const [renderInitialCameraPose, setRenderInitialCameraPose] = useState(null);

  useEffect(() => {
    setRenderInitialCameraPose(null);
  }, [jobId]);

  useEffect(() => {
    if (!jobId) {
      setSavedCameraViews([]);
      return;
    }
    try {
      const raw = window.localStorage.getItem(`hci-camera-views:${jobId}`);
      setSavedCameraViews(raw ? JSON.parse(raw) : []);
    } catch (error) {
      console.warn('[BIMViewer] Unable to restore saved camera views.', error);
      setSavedCameraViews([]);
    }
  }, [jobId]);

  const persistSavedCameraViews = (views) => {
    setSavedCameraViews(views);
    if (!jobId) return;
    try {
      window.localStorage.setItem(`hci-camera-views:${jobId}`, JSON.stringify(views));
    } catch (error) {
      console.warn('[BIMViewer] Unable to persist saved camera views.', error);
    }
  };

  const saveCameraView = (name) => {
    const snapshot = engineActions.camera.snapshot();
    if (!snapshot) return;
    const view = { id: `view_${Date.now()}`, name, snapshot };
    persistSavedCameraViews([...savedCameraViews, view].slice(-12));
  };

  const restoreCameraView = (id) => {
    const view = savedCameraViews.find((item) => item.id === id);
    if (!view) return;
    engineActions.camera.restore(view.snapshot);
    setCameraProjection(view.snapshot.projection || 'perspective');
  };

  const deleteCameraView = (id) => {
    persistSavedCameraViews(savedCameraViews.filter((item) => item.id !== id));
  };

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleBrowserFullscreen = () => {
    if (!document.fullscreenElement) { containerRef.current?.requestFullscreen(); }
    else { document.exitFullscreen(); }
  };
  
  const toggleMaxView = () => {
    const nextState = !isMaxView;
    setIsMaxView(nextState);
    setIsLeftPanelOpen(!nextState);
    setIsRightPanelOpen(!nextState);
  };

  const openLeftPanelTab = (tab, searchTerm = null) => {
    if (tab === 'assets' && searchTerm !== null) {
      // React passes a MouseEvent to an unwrapped onClick callback. Never allow
      // that event object to leak into the catalogue input as "[object Object]".
      const safeSearchTerm = typeof searchTerm === 'string' ? searchTerm : '';
      setCatalogSearchTerm(safeSearchTerm.trim());
    }
    setLeftTab(tab);
    setIsLeftPanelOpen(true);
    setIsMaxView(false);
  };

  const getSelectionTargets = () => {
    const records = Array.isArray(engineState.selectedElements)
      ? engineState.selectedElements.filter(item => item?.id && item.id !== '__multi_selection__')
      : [];

    if (records.length) return records;

    if (engineState.selectedAssetId) {
      return [{
        id: engineState.selectedAssetId,
        isAsset: true,
        isWall: false,
        type: '3D Asset',
      }];
    }

    if (engineState.selectedObject?.id && engineState.selectedObject.id !== '__multi_selection__') {
      return [engineState.selectedObject];
    }

    return [];
  };

  const applyMaterialToSelection = (materialDefinition, surfaceScope = wallSurfaceScope, label = 'Apply material', historyOptions = {}) => {
    const targets = getSelectionTargets();
    if (!targets.length || !materialDefinition) return 0;

    const applyToTarget = (target) => {
      if (!target?.id) return 0;
      const isWall = target.isWall || String(target.type || '').toLowerCase().includes('ifcwall');
      const definition = {
        ...materialDefinition,
        surfaceScope: isWall ? surfaceScope : undefined,
      };
      return applyMaterialDefinition(refs.viewerRef, target, definition, historyOptions);
    };

    if (targets.length === 1) return applyToTarget(targets[0]);

    // Continuous color-picker changes share a coalescing key. Applying the same
    // edit to multiple targets this way keeps one history entry rather than one
    // undo per selected object for each intermediate picker color.
    if (historyOptions?.coalesceKey) {
      return targets.reduce((total, target) => total + applyToTarget(target), 0);
    }

    beginHistoryTransaction(label);
    try {
      const count = targets.reduce((total, target) => total + applyToTarget(target), 0);
      endHistoryTransaction();
      return count;
    } catch (error) {
      cancelHistoryTransaction();
      throw error;
    }
  };

  const applyColorToSelection = (hex, surfaceScope = wallSurfaceScope, historyOptions = {}) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return 0;

    const r = parseInt(hex.substring(1, 3), 16) / 255;
    const g = parseInt(hex.substring(3, 5), 16) / 255;
    const b = parseInt(hex.substring(5, 7), 16) / 255;
    const targets = getSelectionTargets();
    if (!targets.length) return 0;

    const count = applyMaterialToSelection(
      { kind: 'color', color: hex, rgb: [r, g, b] },
      surfaceScope,
      targets.length > 1 ? `Apply color to ${targets.length} elements` : 'Apply color',
      historyOptions,
    );

    if (setCustomColor) setCustomColor(hex);
    return count;
  };

  const selectionTargets = getSelectionTargets();
  const firstSelectedMaterial = selectionTargets.length === 1
    ? projectState.materials?.[selectionTargets[0].id] || null
    : null;
  const materialIdentity = (definition) => definition ? JSON.stringify({
    kind: definition.kind || 'color',
    id: definition.id || definition.texture?.id || null,
    src: definition.texture?.src || definition.textureSrc || null,
    color: String(definition.color || '').toUpperCase(),
    rgb: definition.rgb || null,
    repeat: definition.repeat || definition.texture?.repeat || null,
    uvRotation: definition.uvRotation || 0,
  }) : null;
  const selectedMaterial = (() => {
    if (!firstSelectedMaterial) return null;
    if (firstSelectedMaterial.surfaceScope !== 'scoped' || !firstSelectedMaterial.surfaces) {
      return firstSelectedMaterial;
    }
    if (wallSurfaceScope === 'interior') return firstSelectedMaterial.surfaces.interior || null;
    if (wallSurfaceScope === 'exterior') return firstSelectedMaterial.surfaces.exterior || null;
    const interior = firstSelectedMaterial.surfaces.interior || null;
    const exterior = firstSelectedMaterial.surfaces.exterior || null;
    return interior && exterior && materialIdentity(interior) === materialIdentity(exterior)
      ? interior
      : null;
  })();

  useEffect(() => {
    const selectedType = [engineState.selectedObject?.type, engineState.selectedObject?.name].filter(Boolean).join(' ');
    if (!/ifcslab|floor|slab|covering/i.test(selectedType)) return;
    if (firstSelectedMaterial) setFloorTileSettings(normalizeFloorTileSettings(firstSelectedMaterial));
  }, [engineState.selectedObject?.id, firstSelectedMaterial?.uvRotation, firstSelectedMaterial?.repeat?.[0], firstSelectedMaterial?.repeat?.[1]]);

  const applyLibraryMaterial = (material, surfaceScope = wallSurfaceScope) => {
    if (!material) return;

    const targets = getSelectionTargets();
    if (!targets.length) return;
    const targetLooksLikeFloor = targets.some((target) => /ifcslab|floor|slab|covering/i.test(
      [target?.type, target?.elementType, target?.name, target?.category].filter(Boolean).join(' ')
    )) || /ifcslab|floor|slab|covering/i.test([engineState.selectedObject?.type, engineState.selectedObject?.name].filter(Boolean).join(' '));
    const materialDefinition = targetLooksLikeFloor ? withFloorTileSettings(material, floorTileSettings) : { ...material };

    const count = applyMaterialToSelection(
      materialDefinition,
      surfaceScope,
      targets.length > 1 ? `Apply ${material.name} to selection` : `Apply ${material.name}`,
    );

    setToastMessage(
      targets.length > 1
        ? `${material.name} applied to ${count} selected element${count === 1 ? '' : 's'}.`
        : `${material.name} applied.`
    );
    setTimeout(() => setToastMessage(null), 1800);
  };
  const applyLibraryMaterialToAllWalls = (material = null, surfaceScope = wallSurfaceScope) => {
    if (!material) return;
    const count = applyMaterialDefinitionToAllWalls(refs.viewerRef, { ...material, surfaceScope });
    setToastMessage(count ? `${material.name} applied to ${count} walls.` : 'No native walls found in this scene.');
    setTimeout(() => setToastMessage(null), 2200);
  };


  // The viewer can be between scene lifecycles while an isolated IFC is loaded or
  // when WebGL reports a lost context. Never let a transiently destroyed Scene
  // turn a harmless selection update into a React render crash.
  const activeAsset = engineState.selectedAssetId
    ? refs.viewerRef.current?.scene?.models?.[engineState.selectedAssetId] || null
    : null;

  const selectedFurnitureItem = engineState.selectedAssetId
    ? (projectState.furniture || []).find((item) => item?.instanceId === engineState.selectedAssetId) || null
    : null;

  const selectedAssetTransform = useMemo(() => {
    if (!activeAsset) return null;
    const isGLB = isGLBModel(activeAsset);
    const position = isGLB ? getGLBPlacementTarget(activeAsset) : [...(activeAsset.position || [0, 0, 0])];
    const rotation = isGLB ? getGLBRotation(activeAsset) : [...(activeAsset.rotation || [0, 0, 0])];
    const scale = isGLB ? getGLBScale(activeAsset) : [...(activeAsset.scale || [1, 1, 1])];
    const localDimensions = Array.isArray(activeAsset?._assetMeta?.assetDimensions)
      ? activeAsset._assetMeta.assetDimensions.map(Number)
      : activeAsset?._ifcResizeMeta?.localHalf
        ? activeAsset._ifcResizeMeta.localHalf.map((value) => Number(value) * 2)
        : null;
    const baseDimensions = localDimensions?.length === 3 && localDimensions.every((value) => Number.isFinite(value) && value > 0)
      ? localDimensions
      : null;
    const dimensions = baseDimensions
      ? baseDimensions.map((value, axis) => value * (Number(scale[axis]) || 1))
      : null;
    return { position, rotation, scale, baseDimensions: baseDimensions || [0, 0, 0], dimensions: dimensions || [0, 0, 0] };
  }, [activeAsset, selectedFurnitureItem, engineState.selectedAssetId]);

  const selectedAssetTransformBlockReason = (() => {
    if (!activeAsset) return 'Select a movable catalogue asset to edit its exact transform.';
    const meta = activeAsset._assetMeta || {};
    const sourceType = String(meta.nativeSourceType || meta.nativeSourceClass || selectedFurnitureItem?.assetCategory || selectedFurnitureItem?.category || '').toLowerCase();
    if (meta.isNativeIsolation) return 'Unlocking creates an isolated IFC copy. Use the 3D gizmo for this element; exact TRS editing is reserved for catalogue assets.';
    if (selectedFurnitureItem?.isWallArt || selectedFurnitureItem?.assetCategory === 'wall-art') return 'Use the Wall Placement controls to move or resize this painting along its host wall.';
    if (meta.windowHostWallId || meta.doorHostWallId || meta.wallHostWallId || meta.wallPlacementKind || meta.surfaceHost || selectedFurnitureItem?.windowHostWallId || selectedFurnitureItem?.doorHostWallId || selectedFurnitureItem?.wallHostWallId || selectedFurnitureItem?.wallPlacementKind || selectedFurnitureItem?.surfaceHost) return 'This asset is attached to a structural host. Its transform is locked to preserve the physical wall opening or mounting relationship.';
    if (/(ifcwall|ifcslab|ifcwindow|ifcdoor|ifcopening|structural|wall|opening)/i.test(sourceType)) return 'Structural elements and hosted openings are protected from generic transform edits.';
    return '';
  })();
  const canEditSelectedTransform = Boolean(activeAsset && selectedFurnitureItem && !selectedAssetTransformBlockReason);
  const selectedAssetBoundsReady = Boolean(
    (Array.isArray(activeAsset?.aabb) || ArrayBuffer.isView(activeAsset?.aabb)) &&
    activeAsset.aabb.length >= 6 && Array.from(activeAsset.aabb).slice(0, 6).every(Number.isFinite)
  );
  const canUseSmartPlacement = Boolean(canEditSelectedTransform && selectedAssetBoundsReady);

  // Resolve the selected asset's actual room even when the user is in the
  // whole-building editor. Room Focus is optional; placement tools should not
  // mysteriously disappear just because a room hasn't been opened first.
  const activeSmartEditRoom = resolveAssetRoomContext({
    position: selectedAssetTransform?.position || selectedFurnitureItem?.position || null,
    aabb: activeAsset?.aabb || null,
    furnitureItem: selectedFurnitureItem,
    rooms: roomNavigatorData.rooms,
    activeRoom: activeRoomContext,
    selectedRoom: engineState.selectedRoom,
  });
  const smartEditRoomHasBoundary = Array.isArray(activeSmartEditRoom?.boundary?.outer)
    && activeSmartEditRoom.boundary.outer.length >= 3;
  const selectedAssetSupportsWallAlignment = supportsWallAlignment(selectedFurnitureItem, activeAsset);
  const wallAlignmentLabel = getWallAlignmentLabel(selectedFurnitureItem, activeAsset);

  const getSmartPlacementObstacles = (excludeId) => {
    const viewer = refs.viewerRef.current;
    return (projectState.furniture || [])
      .filter((item) => item?.instanceId && String(item.instanceId) !== String(excludeId))
      .map((item) => {
        const model = viewer?.scene?.models?.[item.instanceId];
        if (!model || model.visible === false || !model.aabb || model.aabb.length < 6) return null;
        const aabb = Array.from(model.aabb, Number).slice(0, 6);
        const meta = model._assetMeta || {};
        const scale = isGLBModel(model)
          ? getGLBScale(model)
          : (Array.isArray(model.scale) ? Array.from(model.scale, Number) : [1, 1, 1]);
        const dimensions = Array.isArray(meta.assetDimensions) && meta.assetDimensions.length >= 3
          ? meta.assetDimensions.map(Number).slice(0, 3)
          : null;
        const hasDimensions = dimensions?.every((value) => Number.isFinite(value) && value > 0);
        const halfExtents = hasDimensions
          ? dimensions.map((value, axis) => Math.max(0.001, value * Math.abs(scale[axis] || 1) / 2))
          : [(aabb[3] - aabb[0]) / 2, (aabb[4] - aabb[1]) / 2, (aabb[5] - aabb[2]) / 2];
        const yaw = hasDimensions
          ? (isGLBModel(model) ? getGLBRotation(model)[1] : Number(model.rotation?.[1]) || 0)
          : 0;
        const obb = createOrientedBox({
          center: [(aabb[0] + aabb[3]) / 2, (aabb[1] + aabb[4]) / 2, (aabb[2] + aabb[5]) / 2],
          halfExtents,
          yaw,
        });
        return {
          id: String(item.instanceId),
          name: String(item.name || item.assetName || item.category || 'another placed item'),
          aabb,
          obb,
        };
      })
      .filter(Boolean);
  };

  const getSmartLocalHalfExtents = (model, scaleOverride = null) => {
    const dimensions = model?._assetMeta?.assetDimensions;
    if (!Array.isArray(dimensions) || dimensions.length < 3) return null;
    const scale = Array.isArray(scaleOverride) && scaleOverride.length >= 3
      ? scaleOverride.map((value) => Math.abs(Number(value)) || 1)
      : (isGLBModel(model)
        ? getGLBScale(model)
        : (Array.isArray(model.scale) ? Array.from(model.scale, Number) : [1, 1, 1]));
    const half = dimensions.slice(0, 3).map((value, axis) => Number(value) * Math.abs(Number(scale[axis]) || 1) / 2);
    return half.every((value) => Number.isFinite(value) && value > 0) ? half : null;
  };

  const batchTransformSelection = useMemo(() => {
    const records = (engineState.selectedElements || []).filter((record) => record?.id && record.id !== '__multi_selection__');
    if (records.length < 2) return { assets: [], canEdit: false, reason: 'Select at least two movable items in this room.' };
    const roomAssetIds = activeRoomContext ? new Set((roomFurniture || []).map((item) => String(item.instanceId))) : null;
    const assets = [];
    let reason = '';
    records.forEach((record) => {
      if (!record.isAsset) {
        reason = 'Batch transforms currently support movable catalogue assets only. Native IFC structural elements must be unlocked and edited individually.';
        return;
      }
      const id = String(record.id);
      const item = (projectState.furniture || []).find((entry) => String(entry?.instanceId) === id);
      const model = refs.viewerRef.current?.scene?.models?.[id];
      if (!item || !model || (!Array.isArray(model.aabb) && !ArrayBuffer.isView(model.aabb)) || model.aabb.length < 6) {
        reason = 'One or more selected assets are not fully loaded. Wait for loading to finish and try again.';
        return;
      }
      if (roomAssetIds && !roomAssetIds.has(id)) {
        reason = 'Batch transforms are limited to assets belonging to the active room. Return to the room list and select its contents.';
        return;
      }
      const meta = model._assetMeta || {};
      const sourceType = String(meta.nativeSourceType || meta.nativeSourceClass || item.assetCategory || item.category || '').toLowerCase();
      if (meta.isNativeIsolation || meta.windowHostWallId || meta.doorHostWallId || meta.wallHostWallId || meta.wallPlacementKind || item.windowHostWallId || item.doorHostWallId || item.wallHostWallId || item.wallPlacementKind || /(ifcwall|ifcslab|ifcwindow|ifcdoor|ifcopening|structural|wall|opening)/i.test(sourceType)) {
        reason = 'Hosted openings, structural objects and isolated IFC elements are protected from batch transforms.';
        return;
      }
      const isGLB = isGLBModel(model);
      assets.push({
        id,
        item,
        model,
        position: isGLB ? getGLBPlacementTarget(model) : [...(model.position || [0, 0, 0])],
        rotation: isGLB ? getGLBRotation(model) : [...(model.rotation || [0, 0, 0])],
        scale: isGLB ? getGLBScale(model) : [...(model.scale || [1, 1, 1])],
        aabb: Array.from(model.aabb, Number).slice(0, 6),
      });
    });
    return { assets, canEdit: !reason && assets.length === records.length, reason };
  }, [engineState.selectedElements, projectState.furniture, activeRoomContext?.id, roomFurniture, refs.viewerRef]);

  const commitAssetTransforms = (transforms, label = 'Transform assets') => {
    const safeTransforms = Array.isArray(transforms) ? transforms.filter((item) => item?.id) : [];
    if (!safeTransforms.length) return false;
    beginHistoryTransaction(label);
    try {
      safeTransforms.forEach((transform) => {
        const id = String(transform.id);
        if (Array.isArray(transform.position)) {
          transform.position.forEach((value, axis) => updateAsset(refs.viewerRef, id, axis, value, false, false));
        }
        if (Array.isArray(transform.rotation)) {
          transform.rotation.forEach((value, axis) => updateAsset(refs.viewerRef, id, axis, value, true, false));
        }
        if (Array.isArray(transform.scale)) {
          transform.scale.forEach((value, axis) => updateAsset(refs.viewerRef, id, axis, value, false, true));
        }
      });
      endHistoryTransaction();
      return true;
    } catch (error) {
      cancelHistoryTransaction();
      console.error('[BIMViewer] Transform transaction failed:', error);
      setToastMessage(error?.message || 'Could not apply the transform.');
      window.setTimeout(() => setToastMessage(null), 2600);
      return false;
    }
  };

  const commitSelectedAssetTransform = (nextTransform) => {
    if (!canEditSelectedTransform || !engineState.selectedAssetId || !nextTransform) return false;
    const currentPosition = selectedAssetTransform?.position || [0, 0, 0];
    const candidatePosition = Array.isArray(nextTransform.position) ? nextTransform.position : currentPosition;
    const smartAssistEnabled = engineState.objectEditSettings?.enabled !== false;
    const boundsReady = (Array.isArray(activeAsset?.aabb) || ArrayBuffer.isView(activeAsset?.aabb)) && activeAsset.aabb.length >= 6;
    if (!smartAssistEnabled || !boundsReady) {
      return commitAssetTransforms([{
        id: engineState.selectedAssetId,
        ...nextTransform,
        position: candidatePosition,
      }], 'Edit exact asset transform');
    }
    const placement = resolveSmartObjectPlacement({
      position: candidatePosition,
      startPosition: currentPosition,
      startAabb: activeAsset?.aabb,
      startRotationY: selectedAssetTransform?.rotation?.[1] || 0,
      candidateRotationY: Array.isArray(nextTransform.rotation) ? Number(nextTransform.rotation[1]) || 0 : (selectedAssetTransform?.rotation?.[1] || 0),
      localHalfExtents: getSmartLocalHalfExtents(activeAsset),
      candidateLocalHalfExtents: getSmartLocalHalfExtents(activeAsset, nextTransform.scale),
      room: activeSmartEditRoom,
      obstacles: getSmartPlacementObstacles(engineState.selectedAssetId),
      settings: engineState.objectEditSettings,
      // Numeric transform fields are exact values. Keep validation but don't
      // silently round the user's typed position to the drag snap grid.
      disableSnap: true,
      allowWallRotation: false,
    });
    if (placement.blocked) {
      setToastMessage(placement.reason || 'This transform is not a valid placement.');
      window.setTimeout(() => setToastMessage(null), 2600);
      return false;
    }
    return commitAssetTransforms([{
      id: engineState.selectedAssetId,
      ...nextTransform,
      position: candidatePosition,
    }], 'Edit exact asset transform');
  };

  const canAlignSelectedAssetToWall = Boolean(
    canEditSelectedTransform && selectedAssetBoundsReady && selectedAssetSupportsWallAlignment && smartEditRoomHasBoundary
  );
  const wallAlignmentHint = !canEditSelectedTransform
    ? (selectedAssetTransformBlockReason || 'Select a movable catalogue item.')
    : !selectedAssetBoundsReady
      ? 'Waiting for this item’s 3D bounds to finish loading.'
      : !smartEditRoomHasBoundary
        ? 'Place the item inside a detected room, or select its room on the floor map.'
        : 'Aligns this item’s footprint and orientation to the nearest usable room wall. This manual action works even when automatic Smart Assist is off.';

  const canAlignSelectedAssetToFurniture = Boolean(
    canEditSelectedTransform && selectedAssetBoundsReady && engineState.objectEditSettings?.enabled !== false &&
    (projectState.furniture || []).some((item) => {
      if (!item?.instanceId || String(item.instanceId) === String(engineState.selectedAssetId)) return false;
      const model = refs.viewerRef.current?.scene?.models?.[item.instanceId];
      return Boolean(model && model.visible !== false && (Array.isArray(model.aabb) || ArrayBuffer.isView(model.aabb)) && model.aabb.length >= 6);
    })
  );

  const alignSelectedAssetToNearestWall = () => {
    if (!canAlignSelectedAssetToWall || !activeAsset || !engineState.selectedAssetId) return false;
    const currentPosition = selectedAssetTransform?.position || [0, 0, 0];
    const currentRotation = selectedAssetTransform?.rotation || [0, 0, 0];
    const placement = resolveSmartObjectPlacement({
      position: currentPosition,
      startPosition: currentPosition,
      startAabb: activeAsset.aabb,
      startRotationY: currentRotation[1] || 0,
      localHalfExtents: getSmartLocalHalfExtents(activeAsset),
      room: activeSmartEditRoom,
      obstacles: getSmartPlacementObstacles(engineState.selectedAssetId),
      settings: buildManualWallAlignmentSettings(engineState.objectEditSettings),
      forceWallSnap: true,
      allowWallRotation: isGLBModel(activeAsset),
    });
    if (!placement.wallSnap) {
      setToastMessage('Could not identify a usable wall edge for this room.');
      window.setTimeout(() => setToastMessage(null), 2400);
      return false;
    }
    if (placement.blocked) {
      setToastMessage(placement.reason || 'The aligned position is obstructed.');
      window.setTimeout(() => setToastMessage(null), 2600);
      return false;
    }
    const nextRotation = [...currentRotation];
    nextRotation[1] = placement.rotationY;
    return commitAssetTransforms([{
      id: engineState.selectedAssetId,
      position: placement.position,
      rotation: nextRotation,
      scale: selectedAssetTransform?.scale || [1, 1, 1],
    }], 'Align object to nearest room wall');
  };

  const alignSelectedAssetToNearestFurniture = () => {
    if (!canAlignSelectedAssetToFurniture || !activeAsset || !engineState.selectedAssetId) return false;
    const currentPosition = selectedAssetTransform?.position || [0, 0, 0];
    const currentRotation = selectedAssetTransform?.rotation || [0, 0, 0];
    const placement = resolveFurnitureAlignment({
      position: currentPosition,
      startAabb: activeAsset.aabb,
      rotationY: currentRotation[1] || 0,
      localHalfExtents: getSmartLocalHalfExtents(activeAsset),
      obstacles: getSmartPlacementObstacles(engineState.selectedAssetId),
      room: activeSmartEditRoom,
      gap: engineState.objectEditSettings?.objectSnapGap ?? 0.08,
      settings: engineState.objectEditSettings,
    });
    if (!placement) {
      setToastMessage('No nearby furniture has a clear alignment position.');
      window.setTimeout(() => setToastMessage(null), 2400);
      return false;
    }
    const nextRotation = [...currentRotation];
    nextRotation[1] = placement.rotationY;
    const committed = commitSelectedAssetTransform({
      position: placement.position,
      rotation: nextRotation,
      scale: selectedAssetTransform?.scale || [1, 1, 1],
    });
    if (committed) {
      setToastMessage(`Aligned beside ${placement.targetName || 'nearby furniture'} · ${Math.round((engineState.objectEditSettings?.objectSnapGap ?? 0.08) * 100)} cm gap`);
      window.setTimeout(() => setToastMessage(null), 2400);
    }
    return committed;
  };

  const rotateSelectedAssetBy90 = () => {
    if (!canEditSelectedTransform || !engineState.selectedAssetId) return false;
    const rotation = [...(selectedAssetTransform?.rotation || [0, 0, 0])];
    rotation[1] = ((Number(rotation[1] || 0) + 90) % 360 + 360) % 360;
    return commitSelectedAssetTransform({
      position: selectedAssetTransform?.position || [0, 0, 0],
      rotation,
      scale: selectedAssetTransform?.scale || [1, 1, 1],
    });
  };

  const runBatchTransform = (builder, label) => {
    if (!batchTransformSelection.canEdit) {
      setToastMessage(batchTransformSelection.reason || 'The current selection cannot be transformed together.');
      window.setTimeout(() => setToastMessage(null), 2600);
      return false;
    }
    const transforms = builder(batchTransformSelection.assets);
    if (!transforms.length) return false;
    return commitAssetTransforms(transforms, label);
  };

  const handleGroupSelection = () => {
    if (!batchTransformSelection.canEdit) return;
    const groupId = `hci-group-${Date.now().toString(36)}`;
    beginHistoryTransaction('Group selected assets');
    try {
      setFurnitureGroup(batchTransformSelection.assets.map((asset) => asset.id), groupId);
      endHistoryTransaction();
      setToastMessage(`${batchTransformSelection.assets.length} assets grouped.`);
    } catch (error) {
      cancelHistoryTransaction();
      setToastMessage(error?.message || 'Could not group the selected assets.');
    }
    window.setTimeout(() => setToastMessage(null), 2200);
  };

  const handleUngroupSelection = () => {
    if (!batchTransformSelection.canEdit) return;
    beginHistoryTransaction('Ungroup selected assets');
    try {
      setFurnitureGroup(batchTransformSelection.assets.map((asset) => asset.id), null);
      endHistoryTransaction();
      setToastMessage('Selection ungrouped.');
    } catch (error) {
      cancelHistoryTransaction();
      setToastMessage(error?.message || 'Could not ungroup the selected assets.');
    }
    window.setTimeout(() => setToastMessage(null), 2200);
  };

  const batchGroupId = (() => {
    const ids = [...new Set(batchTransformSelection.assets.map((asset) => asset.item?.groupId).filter(Boolean).map(String))];
    return ids.length === 1 && batchTransformSelection.assets.every((asset) => String(asset.item?.groupId || '') === ids[0]) ? ids[0] : null;
  })();
  const selectedIsLightFixture = selectedFurnitureItem?.isLightFixture === true || selectedFurnitureItem?.assetCategory === 'lighting';
  const designedCeilings = projectState.ceilingDesigns || projectState.ceilings || [];
  const currentRoomRegistry = roomRegistryForCeilings;
  const renderableDesignedCeilings = filterRenderableCeilingDesigns(designedCeilings, currentRoomRegistry);

  const handleToggleSelectedLight = () => {
    if (!selectedIsLightFixture || !engineState.selectedAssetId) return;
    const nextEnabled = selectedFurnitureItem.lightEnabled !== true;
    const applied = engineActions.setLightFixtureEnabled(engineState.selectedAssetId, nextEnabled);
    if (!applied && nextEnabled) {
      setToastMessage('Could not create the light in the current scene. Check the fixture model and WebGL console.');
      return;
    }
    setAssetLightEnabled(engineState.selectedAssetId, nextEnabled);
    setToastMessage(nextEnabled ? 'Light turned on.' : 'Light turned off.');
    setTimeout(() => setToastMessage(null), 1800);
  };

  const handleSetSelectedLightIntensity = (intensity, temperature = 4000) => {
    if (!selectedIsLightFixture || !engineState.selectedAssetId) return;
    engineActions.setLightFixtureSettings(engineState.selectedAssetId, { intensity, temperature });
    setAssetLightIntensity(engineState.selectedAssetId, intensity, temperature);
  };

  const handleApplyRoomCeilings = async (ceilings, created = []) => {
    if (!Array.isArray(ceilings) || !Array.isArray(created)) {
      throw new Error('The ceiling designer returned an invalid room-ceiling update.');
    }
    if (!currentRoomRegistry?.sourceFingerprint || !Array.isArray(currentRoomRegistry.rooms)) {
      throw new Error('The canonical room registry is not ready. Re-analyse the IFC before applying ceilings.');
    }

    // Await actual mesh creation/registration before closing the modal and
    // clearing its preview. Saving ceiling JSON alone is not proof that the
    // 3D renderer accepted the room boundary.
    const syncedCount = await engineActions.syncRoomCeilings?.(ceilings, currentRoomRegistry);
    if (!Number.isFinite(Number(syncedCount))) {
      throw new Error('The 3D ceiling controller did not confirm that the room ceilings were registered.');
    }
    setRoomCeilingDesigns(ceilings);
    engineActions.clearRoomCeilingPreview?.();
    const createdCount = created.length || ceilings.length;
    setToastMessage(`Created ${createdCount} room ceiling${createdCount === 1 ? '' : 's'}.`);
    setTimeout(() => setToastMessage(null), 2200);
  };

  const handlePreviewRoomCeiling = useCallback((design) => {
    if (!design) {
      engineActions.clearRoomCeilingPreview?.();
      return;
    }
    return engineActions.previewRoomCeiling?.(design) ?? false;
  }, [engineActions]);

  const handleOpenCeilingLightingPlan = (room, ceiling) => {
    ceilingPlanCameraSnapshotRef.current = engineActions.camera?.snapshot?.() || null;
    engineActions.camera?.focusRoom?.(room, 'ceiling-plan', 0.75);
    setCeilingPlanContext({ room, ceiling });
  };

  const handleCloseCeilingLightingPlan = () => {
    setCeilingPlanContext(null);
    if (ceilingPlanCameraSnapshotRef.current) {
      engineActions.camera?.restore?.(ceilingPlanCameraSnapshotRef.current, 0.65);
      ceilingPlanCameraSnapshotRef.current = null;
    }
  };

  const updateCeilingPlanDesign = (roomId, updater) => {
    const state = projectStateRef.current || {};
    const ceilings = Array.isArray(state.ceilingDesigns) ? state.ceilingDesigns : (state.ceilings || []);
    const nextCeilings = ceilings.map((item) => {
      if (String(item.roomId) !== String(roomId)) return item;
      return updater(item);
    });
    setRoomCeilingDesigns(nextCeilings);
    setCeilingPlanContext((current) => current?.room?.id === roomId
      ? { ...current, ceiling: nextCeilings.find((item) => String(item.roomId) === String(roomId)) || current.ceiling }
      : current);
  };

  const handlePlaceCeilingFixture = async ({ asset, position, roomId, mountType, opening }) => {
    beginHistoryTransaction(mountType === 'recessed' ? 'Place recessed ceiling light' : 'Place ceiling fixture');
    try {
      // Enforce the ceiling-plan default here as well as in the modal. This
      // prevents any caller from accidentally persisting a newly placed
      // ceiling fixture with its scene light switched on.
      const ceilingFixtureAsset = {
        ...asset,
        assetCategory: 'lighting',
        isLightFixture: true,
        lightEnabled: false,
        ceilingRoomId: roomId ? String(roomId) : asset?.ceilingRoomId,
        ceilingMountType: mountType || asset?.ceilingMountType || 'surface',
      };
      const placedModel = await spawnAsset(ceilingFixtureAsset, position, engineActions.loadIFCAssetIntoScene);
      if (opening) {
        updateCeilingPlanDesign(roomId, (design) => ({
          ...design,
          openings: [...(Array.isArray(design.openings) ? design.openings : []), opening],
          revision: (Number(design.revision) || 1) + 1,
        }));
      }
      endHistoryTransaction();
      return placedModel;
    } catch (error) {
      cancelHistoryTransaction();
      throw error;
    }
  };

  const handleRemoveCeilingFixture = async (fixture) => {
    beginHistoryTransaction('Remove ceiling fixture');
    try {
      // deleteAsset also removes the fixture's linked recessed opening.
      deleteAsset(refs.viewerRef, fixture.instanceId);
      endHistoryTransaction();
    } catch (error) {
      cancelHistoryTransaction();
      throw error;
    }
  };

  const handleToggleDesignedCeilings = () => {
    if (!renderableDesignedCeilings.length) return;
    const show = renderableDesignedCeilings.every((ceiling) => ceiling.visible === false);
    const renderableIds = new Set(renderableDesignedCeilings.map((ceiling) => String(ceiling.id)));
    setRoomCeilingDesigns(designedCeilings.map((ceiling) => (
      renderableIds.has(String(ceiling.id)) ? { ...ceiling, visible: show } : ceiling
    )));
  };

  const handleToggleCeiling = () => {
    const ids = ifcCeilingEntityIds.length ? ifcCeilingEntityIds : (engineActions.getCeilingEntityIds?.() || []).map(String);
    if (!ids.length) return;
    const currentHidden = new Set((projectState.ceiling_hidden_entity_ids || []).map(String));
    const anyHidden = ids.some((id) => currentHidden.has(String(id)));
    const showCeiling = anyHidden;
    const idSet = new Set(ids.map(String));
    const nextHiddenIds = showCeiling
      ? Array.from(currentHidden).filter((id) => !idSet.has(String(id)))
      : Array.from(new Set([...currentHidden, ...idSet]));
    engineActions.setCeilingEntityVisibility(ids, showCeiling);
    setCeilingHiddenEntityIds(nextHiddenIds);
    setToastMessage(showCeiling ? 'Original model ceiling shown.' : 'Original model ceiling hidden.');
    setTimeout(() => setToastMessage(null), 2200);
  };

  const hiddenIfcCeilings = new Set((projectState.ceiling_hidden_entity_ids || []).map(String));
  const areIfcCeilingsHidden = ifcCeilingEntityIds.length > 0
    && ifcCeilingEntityIds.some((id) => hiddenIfcCeilings.has(String(id)));

  const nativeReplaceDescriptor = (() => {
    const object = engineState.selectedObject;
    if (!object?.id || activeAsset || (engineState.selectedElements?.length || 0) > 1) return null;
    const type = String(object.type || object.ifcType || object.ifcClass || '');
    const kind = classifyNativeIfcReplacement(type, object.name);
    if (!kind) return null;
    return {
      ...object,
      replacementKind: kind,
      isNativeIfcElement: true,
      nativeEntityId: object.id,
    };
  })();
  const canReplaceSelectedAsset = Boolean(
    (activeAsset && selectedFurnitureItem &&
      !selectedFurnitureItem.doorHostWallId && !selectedFurnitureItem.windowHostWallId &&
      !selectedFurnitureItem.isNativeIsolation && !selectedFurnitureItem.nativeSourceId &&
      !activeAsset?._assetMeta?.isNativeIsolation && !activeAsset?._assetMeta?.windowHostWallId) || nativeReplaceDescriptor
  ) && (engineState.selectedElements?.length || 0) <= 1;

  const openReplaceAssetModal = () => {
    if (!canReplaceSelectedAsset) return;
    if (activeAsset && engineState.selectedAssetId && selectedFurnitureItem) {
      setReplaceTargetId(engineState.selectedAssetId);
      setReplaceTargetItem({ ...selectedFurnitureItem });
    } else if (nativeReplaceDescriptor) {
      setReplaceTargetId(null);
      setReplaceTargetItem({ ...nativeReplaceDescriptor, name: nativeReplaceDescriptor.name || 'IFC furniture' });
    } else {
      return;
    }
    setShowReplaceAssetModal(true);
  };

  const closeReplaceAssetModal = () => {
    setShowReplaceAssetModal(false);
    setReplaceTargetId(null);
    setReplaceTargetItem(null);
  };

  const handleReplaceAsset = async (catalogItem, preserveFinish) => {
    let targetId = replaceTargetId;
    const replacingNative = Boolean(replaceTargetItem?.isNativeIfcElement);
    if (replacingNative) {
      const entityId = replaceTargetItem.nativeEntityId || replaceTargetItem.id;
      const replacementKind = replaceTargetItem.replacementKind || 'furniture';
      if (!entityId) throw new Error('The selected IFC element could not be identified.');

      const existingStructuralEdit = projectState?.structural_edits?.[entityId];
      if (existingStructuralEdit?.visible === false) {
        throw new Error('This IFC element is already hidden by another edit. Restore it before replacing it.');
      }

      // Inspect the source IFC itself. Never use the selected mesh's screen
      // coordinates, an isolated model-origin matrix, or a default [0,0,0].
      const inspection = await engineActions.inspectNativeElement(entityId);
      if (!inspection || inspection.error) {
        throw new Error('Could not inspect the selected IFC element. Check the backend inspect endpoint and try again.');
      }
      const nativeInfo = normalizeNativeReplacementInfo(inspection, replacementKind);
      const frame = nativeInfo.frame;

      if (replacementKind === 'wall' && Number(nativeInfo.hostedOpeningCount || 0) > 0) {
        throw new Error(`This wall contains ${nativeInfo.hostedOpeningCount} IFC opening(s). Replacing it with a solid catalogue wall would destroy the door/window openings. Opening-aware wall replacement is not enabled yet.`);
      }

      if (replacementKind === 'window' && nativeInfo.hasOpeningRelationship !== true) {
        // Some generated IFC files contain a visual IfcWindow but no formal
        // IfcOpeningElement / IfcRelFillsElement relationship. We can position
        // the replacement from its measured source geometry, but cannot promise
        // a physical wall void without a supported host relationship.
        console.warn('[IFC Replacement] Window has no formal opening relationship; wall geometry will be left unchanged.', {
          entityId,
          replacement: nativeInfo,
        });
      }

      const remembered = engineActions.rememberNativeEntity?.(entityId);
      if (!remembered || remembered.originalVisible === false) {
        throw new Error('The original IFC element is not available or was already hidden. Replacement was cancelled.');
      }

      const rawModelUrl = catalogItem.model_url || catalogItem.url || catalogItem.src || catalogItem._modelUrl;
      if (!rawModelUrl) throw new Error('The selected catalogue asset has no model file.');
      const nativeReplacement = {
        sourceGlobalId: String(entityId),
        sourceIfcClass: String(nativeInfo.ifcClass || replaceTargetItem.type || replaceTargetItem.ifcType || replaceTargetItem.ifcClass || ''),
        sourceKind: replacementKind,
        hostWallGlobalId: nativeInfo.hostWallId || null,
        openingGlobalId: nativeInfo.openingGlobalId || null,
        hasOpeningRelationship: nativeInfo.hasOpeningRelationship === true,
        originalVisible: true,
        frameDimensions: [...frame.dimensions],
      };
      const placementAsset = {
        ...catalogItem,
        url: /^https?:\/\//i.test(String(rawModelUrl)) ? String(rawModelUrl) : `/${String(rawModelUrl).replace(/^\/+/, '')}`,
        file_type: catalogItem.file_type || catalogItem.fileType || catalogItem._fileType,
        fitDimensions: frame.dimensions,
        pivotMode: 'bottom-center',
        replacementKind,
        assetCategory: replacementKind,
        nativeReplacement,
      };

      beginHistoryTransaction(`Replace IFC ${replacementKind}: ${replaceTargetItem.name || replacementKind}`);
      let sourceHidden = false;
      try {
        sourceHidden = engineActions.setNativeEntityVisibleForEdit?.(entityId, false) === true;
        if (!sourceHidden) throw new Error('Could not hide the original IFC element safely.');
        updateStructuralEdit(entityId, 'visible', null, false);

        const placedModel = await spawnAsset(
          placementAsset,
          frame.position,
          engineActions.loadIFCAssetIntoScene,
          frame.rotation
        );
        if (!placedModel) throw new Error('The replacement catalogue model did not finish loading.');

        endHistoryTransaction();
        engineActions.clearSelection();
        const message = replacementKind === 'window' && !nativeInfo.hasOpeningRelationship
          ? `Window replaced with ${catalogItem.name}. The source IFC has no formal wall-opening relationship, so the wall itself was not cut.`
          : `IFC ${replacementKind} replaced with ${catalogItem.name}. Original IFC geometry is preserved; use Undo to restore it.`;
        setToastMessage(message);
        setTimeout(() => setToastMessage(null), 5200);
        return placedModel;
      } catch (error) {
        if (sourceHidden) engineActions.restoreNativeEntityVisibility?.(entityId);
        cancelHistoryTransaction();
        throw error;
      }
    }
    if (!targetId) throw new Error('The selected item is no longer available. Close this panel and select it again.');
    const replacement = replaceAsset(targetId, catalogItem, preserveFinish);
    engineActions.clearSelection();
    setToastMessage(`Replaced with ${replacement.name}. Position, rotation and scale were kept; use Undo to restore the previous item.`);
    setTimeout(() => setToastMessage(null), 3200);
    return replacement;
  };

  const activeSavedLayout = activeProject?.savedLayoutId
    ? savedLayouts.find((layout) => layout.id === activeProject.savedLayoutId || layout.renderJobId === activeProject.savedLayoutId) || {
        id: activeProject.savedLayoutId,
        renderJobId: activeProject.savedLayoutId,
        name: activeProject.savedLayoutName || 'Saved Layout',
        categoryName: '',
        subCategory: '',
      }
    : null;

  const handleDeleteSelection = () => {
    const targets = getSelectionTargets();
    if (!targets.length) return 0;

    const multi = targets.length > 1;
    beginHistoryTransaction(multi ? `Delete ${targets.length} selected elements` : 'Delete element');
    try {
      targets.forEach(target => {
        if (!target?.id) return;

        if (target.isAsset) {
          deleteAsset(refs.viewerRef, target.id, { silent: true });
          return;
        }

        // Capture the native entity reference before visibility/history changes.
        // Isolated IFCs may later shadow this GlobalId in scene.objects.
        engineActions.rememberNativeEntity(target.id);
        clearNativeIFCMaterialOverride(refs.viewerRef.current, target.id);
        updateStructuralEdit(target.id, 'visible', false, false);
        // Never use scene.objects[id] after isolated IFCs have been loaded: a
        // duplicate IFC GlobalId can point at the replacement model. Hide the
        // captured native entity through the direct-reference history helper.
        engineActions.setNativeEntityVisibleForEdit(target.id, false);
      });

      endHistoryTransaction();
      engineActions.destroyStretchHandles();
      engineActions.clearSelection();

      setToastMessage(
        multi
          ? `${targets.length} elements deleted.`
          : 'Element deleted.'
      );
      setTimeout(() => setToastMessage(null), 2200);
      return targets.length;
    } catch (error) {
      cancelHistoryTransaction();
      throw error;
    }
  };

  useEffect(() => {
    if (!engineState.roomPickMode) return undefined;
    const cancelRoomPick = (event) => {
      if (event.key !== 'Escape') return;
      engineActions.setRoomPickMode?.(false);
    };
    window.addEventListener('keydown', cancelRoomPick);
    return () => window.removeEventListener('keydown', cancelRoomPick);
  }, [engineState.roomPickMode, engineActions]);

  useEffect(() => {
    const handleSelectionDeleteKey = (event) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      const target = event.target;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (!getSelectionTargets().length) return;

      event.preventDefault();
      try {
        handleDeleteSelection();
      } catch (error) {
        console.error('[BIMViewer] Selection delete failed:', error);
      }
    };

    window.addEventListener('keydown', handleSelectionDeleteKey);
    return () => window.removeEventListener('keydown', handleSelectionDeleteKey);
  }, [engineState.selectedElements, engineState.selectedAssetId, engineState.selectedObject]);

  useEffect(() => {
    setWallSurfaceScope('both');
  }, [engineState.selectedObject?.id, engineState.selectedAssetId]);

  const updateCursorTooltip = (clientX, clientY, offsetX, offsetY, showCoordinates = false) => {
    if (!tooltipRef.current) return;
    // Coordinate readout is useful for precision work, but should never follow
    // the pointer during ordinary selection, placement or transform gestures.
    if (!showCoordinates || engineState.isStretching || engineState.placementMode || engineState.isMeasuring
      || !engineActions.getCursorWorldPosition || !refs.viewerRef.current?.scene?.models) {
      tooltipRef.current.style.display = 'none';
      return;
    }
    const canvasPos = [offsetX, offsetY];
    let worldPos = null;
    try { worldPos = engineActions.getCursorWorldPosition(canvasPos); } catch (_) { worldPos = null; }
    
    if (worldPos) {
      tooltipRef.current.style.display = 'flex';
      tooltipRef.current.style.transform = `translate(${clientX + 15}px, ${clientY + 15}px)`;
      tooltipRef.current.innerHTML = `
        <div class="flex flex-col gap-0.5">
          <span class="text-[9px] uppercase tracking-wider text-slate-500 font-bold mb-0.5 border-b border-slate-700 pb-0.5">3D Coordinates · Alt</span>
          <span class="text-rose-400 font-medium">X: ${worldPos[0].toFixed(3)}</span>
          <span class="text-emerald-400 font-medium">Y: ${worldPos[1].toFixed(3)}</span>
          <span class="text-cyan-400 font-medium">Z: ${worldPos[2].toFixed(3)}</span>
        </div>
      `;
    } else {
      tooltipRef.current.style.display = 'none';
    }
  };

  const handlePointerDown = (e) => {
    if (tooltipRef.current) tooltipRef.current.style.display = 'none';
    refs.canvasRef.current?.focus();

    const canvas = refs.canvasRef.current;
    const viewer = refs.viewerRef.current;
    if (!canvas || !viewer?.scene?.models) return;

    const rect = canvas.getBoundingClientRect();
    const canvasPos = [e.clientX - rect.left, e.clientY - rect.top];
    let picked = null;
    try { picked = viewer.scene.pick({ canvasPos, pickSurface: false }); } catch (_) { return; }

    // Do not move the contextual toolbar when interacting with a transform gizmo.
    if (picked?.entity?._stretchMeta?.isStretchHandle) return;

    setLastClickPos({ x: e.clientX, y: e.clientY });
  };

  const handlePointerUp = (e) => {
    refs.canvasRef.current?.focus();
  };
  
  const handlePointerMove = (e) => {
    updateCursorTooltip(e.clientX, e.clientY, e.nativeEvent.offsetX, e.nativeEvent.offsetY, e.altKey);
  };
  
  const handleDragOver = (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (tooltipRef.current) tooltipRef.current.style.display = 'none'; };
  const handlePointerLeave = () => { if (tooltipRef.current) tooltipRef.current.style.display = 'none'; };
  const handleDragEnter = (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };

  const handleDrop = async (e) => {
    e.preventDefault();
    try {
      const assetData = e.dataTransfer.getData('application/json');
      if (!assetData) return;
      const asset = JSON.parse(assetData);
      const canvasPos = [e.nativeEvent.offsetX, e.nativeEvent.offsetY];
      
      if (asset.type === 'door') {
        const dropData = engineActions.getDropPosition(canvasPos, asset.type);
        if (!dropData.snapped) {
          setToastMessage("Please drop the door onto a vertical wall.");
          setTimeout(() => setToastMessage(null), 3000);
          return;
        }
        await insertDoor(asset, dropData);
      } else if (asset.placementSurface === 'wall' || asset.wallPlacementKind) {
        const wallPlacement = engineActions.getWallHostData(canvasPos, asset);
        if (!wallPlacement?.wallHost) {
          setToastMessage(wallPlacement?.placementError || 'Drop this item onto a detected vertical wall surface.');
          setTimeout(() => setToastMessage(null), 3200);
          return;
        }
        if (asset.wallPlacementKind === 'opening' || asset.type === 'window') {
          await insertWindow(asset, wallPlacement);
          setIsRightPanelOpen(true);
          setRightTab('properties');
          return;
        }
        const wallMountedAsset = {
          ...asset,
          wallHost: wallPlacement.wallHost,
          placementSurface: 'wall',
          mountingSurface: 'wall',
          wallPlacementKind: 'surface',
          pivotMode: 'center',
        };
        await spawnAsset(
          attachActiveRoomMetadata(wallMountedAsset, wallPlacement.position),
          wallPlacement.position,
          engineActions.loadIFCAssetIntoScene,
          wallPlacement.rotation
        );
      } else if (asset.placementSurface === 'surface' || asset.mountingSurface === 'ceiling') {
        const ceilingPlacement = engineActions.getCeilingHostData(canvasPos, asset);
        if (!ceilingPlacement?.surfaceHost) {
          setToastMessage('Drop this item onto the underside of a detected ceiling or slab.');
          setTimeout(() => setToastMessage(null), 3200);
          return;
        }
        const ceilingMountedAsset = {
          ...asset,
          placementSurface: 'surface',
          mountingSurface: 'ceiling',
          mountingType: 'surface',
          surfaceHost: ceilingPlacement.surfaceHost,
          pivotMode: 'center',
        };
        await spawnAsset(
          attachActiveRoomMetadata(ceilingMountedAsset, ceilingPlacement.position),
          ceilingPlacement.position,
          engineActions.loadIFCAssetIntoScene,
          ceilingPlacement.rotation
        );
      } else {
        const placementSurface = asset.placementSurface === 'surface' ? 'surface' : null;
        const worldPos = engineActions.getDropPosition(canvasPos, placementSurface);
        if (!Array.isArray(worldPos) || worldPos.length !== 3) {
          setToastMessage(placementSurface === 'surface'
            ? 'Drop this light onto a visible horizontal ceiling surface.'
            : 'Could not determine a valid placement point.');
          return;
        }
        await spawnAsset(attachActiveRoomMetadata(asset, worldPos), worldPos, engineActions.loadIFCAssetIntoScene);
      }
      setIsRightPanelOpen(true);
      setRightTab('properties');
    } catch (error) {
      console.error('[BIMViewer] Error processing drop event:', error);
    }
  };

  const handleSaveAsLayout = async (metadata, renderResult, renderConfig) => {
    const savedLayout = await saveRenderedLayout(metadata, renderResult, renderConfig);
    // Associate the new stable layout ID with the active workspace so the next
    // Save design action updates this layout instead of creating a duplicate.
    onSavedLayoutCreated?.(savedLayout);
    setToastMessage(`Saved “${savedLayout.name}” to Layouts.`);
    setTimeout(() => setToastMessage(null), 2200);
    return savedLayout;
  };

  const handleUpdateSavedLayoutSnapshot = async (layoutId, renderResult, renderConfig) => {
    const updatedLayout = await updateSavedLayoutSnapshot(layoutId, renderResult, renderConfig);
    setToastMessage(`Updated “${updatedLayout.name}” in Layouts.`);
    setTimeout(() => setToastMessage(null), 2200);
    return updatedLayout;
  };

  const handleSaveLayout = async (metadata = null) => {
    if (!file || !jobId || isLayoutSaving) return null;

    const savingExistingLayout = !!activeSavedLayout?.id;
    if (!savingExistingLayout && !metadata) return null;

    setIsLayoutSaving(true);
    setToastMessage(savingExistingLayout ? `Saving “${activeSavedLayout.name}”…` : 'Creating saved layout…');

    try {
      // The project state is already auto-saved. The manual Layout action only
      // needs to produce the latest compiled snapshot + thumbnail, without
      // opening Render Studio or requiring the user to configure a render.
      const silentRenderResult = await renderCurrentProject();

      if (savingExistingLayout) {
        const updatedLayout = await updateSavedLayoutSnapshot(
          activeSavedLayout.id,
          silentRenderResult,
          silentRenderResult.renderConfig || renderConfig,
        );
        setToastMessage(`Layout “${updatedLayout.name}” saved.`);
        setTimeout(() => setToastMessage(null), 2200);
        return updatedLayout;
      }

      const savedLayout = await saveRenderedLayout(
        metadata,
        silentRenderResult,
        silentRenderResult.renderConfig || renderConfig,
      );

      // Associate the active workspace with the newly-created saved layout so
      // the same Save Layout button becomes Update Layout on the next click.
      onSavedLayoutCreated?.(savedLayout);
      setToastMessage(`Layout “${savedLayout.name}” saved.`);
      setTimeout(() => setToastMessage(null), 2200);
      return savedLayout;
    } catch (error) {
      console.error('[BIMViewer] Save layout failed:', error);
      setToastMessage(error?.message || 'Failed to save layout.');
      setTimeout(() => setToastMessage(null), 3200);
      return null;
    } finally {
      setIsLayoutSaving(false);
    }
  };

  // Project changes are persisted by useProjectSync immediately after every
  // committed state change. There is intentionally no second interval-based
  // save loop here; one owner prevents duplicate/racing save pipelines.

  useEffect(() => {
    roomAnalysisAbortRef.current?.abort();
    engineActions.syncRooms?.([]);
    setRoomAnalysisState({ status: 'idle', rooms: [], levels: [], warnings: [], error: '' });
    activeRoomContextRef.current = null;
    setActiveRoomContext(null);
    setIsRoomFocusEditing(false);
    setShowRoomBrowser(false);
    if (file && jobId) {
      engineActions.clearSelection?.();
      engineActions.setSelectedObject(null);
      engineActions.setSelectedAssetId(null);
      if (engineActions.clearMeasurements) engineActions.clearMeasurements();
      setIsLeftPanelOpen(true);
      setIsRightPanelOpen(true);
      setIsRoomNavigatorVisible(true);
    } else {
      setIsLeftPanelOpen(false);
      setIsRightPanelOpen(false);
      setShowRenderStudio(false);
      setIsRoomNavigatorVisible(true);
    }
  }, [file, jobId]);


  // Sync Engine Visual Transforms -> React State (so it saves to the cloud)
  useEffect(() => {
    engineActions.setStretchPersistCallback((targetId, type, axis, value, transformOptions = {}) => {
      if (type === 'position') {
        updateAsset(refs.viewerRef, targetId, axis, value, false, false, transformOptions);
      } else if (type === 'rotation') {
        updateAsset(refs.viewerRef, targetId, axis, value, true, false, transformOptions);
      } else if (type === 'scale') {
        updateAsset(refs.viewerRef, targetId, axis, value, false, true, transformOptions);
      }
    });
  }, [engineActions, updateAsset]);


  const captureEditorCameraPose = useCallback(() => {
    const camera = refs.viewerRef.current?.camera;
    if (!camera) return null;
    const room = activeRoomContext || engineState.selectedRoom || null;
    const vector = (value) => value ? Array.from(value).slice(0, 3).map(Number) : null;
    return normalizeEditorCameraPose({
      eye: vector(camera.eye),
      look: vector(camera.look),
      up: vector(camera.up),
      fov: Number(camera.perspective?.fov ?? camera.project?.fov ?? 74),
      projection: camera.projection || 'perspective',
      roomId: room?.id ? String(room.id) : null,
      roomLabel: room?.label || room?.semanticSpace?.name || null,
    });
  }, [refs.viewerRef, activeRoomContext, engineState.selectedRoom]);

  const handleExecuteRender = useCallback(async () => {
    const pose = renderConfig.type === '360' ? captureEditorCameraPose() : null;
    setRenderInitialCameraPose(pose);
    return executeRender();
  }, [renderConfig.type, captureEditorCameraPose, executeRender]);

  const handleOpen360Walkthrough = () => {
    setRenderInitialCameraPose(captureEditorCameraPose());
    setRenderConfig((previous) => ({ ...previous, type: '360' }));
    setShowRenderStudio(true);
  };

  const openSelectionAppearance = () => {
    setMaterialCatalogContext('general');
    openLeftPanelTab('materials');
  };
  const openFloorMaterialCatalogue = () => {
    setMaterialCatalogContext('floor');
    openLeftPanelTab('materials');
  };
  const updateFloorTileSettings = (patch) => {
    const next = normalizeFloorTileSettings({ ...floorTileSettings, ...patch });
    setFloorTileSettings(next);
    if (selectedMaterial && selectionTargets.length === 1) {
      const definition = withFloorTileSettings(selectedMaterial, next);
      const count = applyMaterialToSelection(definition, wallSurfaceScope, 'Update floor tile layout');
      if (count) {
        setToastMessage('Floor tile layout updated.');
        window.setTimeout(() => setToastMessage(null), 1800);
      }
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full bg-slate-100 dark:bg-[#090b14] overflow-hidden transition-colors duration-300
        ${engineState.isStretching ? (engineState.transformMode === 'move' ? 'cursor-move' : engineState.transformMode === 'rotate' ? 'cursor-grabbing' : 'cursor-ew-resize') : engineState.placementMode || engineState.isMeasuring ? 'cursor-crosshair' : 'cursor-default'}
        ${isFullscreen ? 'z-[100]' : ''}`}
    >
      {file && (
        <>
          <div
            className={`absolute top-[64px] z-[45] transition-all duration-200 ${isLeftPanelOpen ? 'left-[336px]' : 'left-4'}`}
          >
            <TransformModesHelp
              isDarkMode={isDarkMode}
              onOpenModel={() => openLeftPanelTab('explorer')}
              onOpenItems={() => openLeftPanelTab('assets')}
              onOpenDesigns={() => openLeftPanelTab('templates')}
              onShowOverview={() => { engineActions.camera.overview?.(0.85); setIsRoomFocusEditing(false); setRoomCameraMode('free'); setRoomVisibilityMode('full-building'); setCameraProjection('perspective'); }}
              onOpenRender={handleOpen360Walkthrough}
              hasSelection={!!(engineState.selectedAssetId || engineState.selectedObject || engineState.selectedRoom)}
              selectedName={activeAsset?.name || (projectState?.furniture || []).find((item) => item.instanceId === engineState.selectedAssetId)?.name || engineState.selectedRoom?.label || engineState.selectedObject?.name || activeRoomLabel || 'Selected element'}
              onShowAppearance={openSelectionAppearance}
              onFocusSelection={() => engineActions.camera.focusSelected()}
            />
          </div>

          <ViewportToolbar
          leftOffset={editorChromeInsets.left}
          rightOffset={editorChromeInsets.right}
          isMeasuring={engineState.isMeasuring}
          isClipping={engineState.isClipping}
          onOpenRooms={() => setShowRoomBrowser((open) => !open)}
          roomsOpen={showRoomBrowser}
          roomCount={roomAnalysisState.rooms.length}
          roomsLoading={roomAnalysisState.status === 'loading'}
          roomMapAvailable={Boolean(file)}
          cameraMapOpen={isRoomNavigatorVisible}
          onToggleCameraMap={() => setIsRoomNavigatorVisible((open) => !open)}
          isMaxView={isMaxView}
          isFullscreen={isFullscreen}
          navMode={engineState.navMode}
          onSelect={() => {
            engineActions.setPlacementMode(null);
            if (engineState.isMeasuring) engineActions.toggleMeasurementMode();
            if (engineState.isClipping) engineActions.toggleClipping();
            engineActions.setTransformMode('select');
          }}
          onNavMode={(next) => {
            if (next === 'planView') {
              const room = activeRoomContext || engineState.selectedRoom;
              if (room) showRoomPlan(room);
              else {
                engineActions.camera.preset('top');
                setIsRoomFocusEditing(false);
                setRoomCameraMode('free');
                setRoomVisibilityMode('full-building');
                setCameraProjection('ortho');
              }
            } else if (next === 'orbit') {
              if (engineState.navMode === 'firstPerson') {
                if (activeRoomContext) returnToRoomOverview();
                else exitRoomCamera();
              } else if (engineState.navMode === 'planView') {
                engineActions.camera.overview(0.65);
                setRoomCameraMode('free');
                setRoomVisibilityMode('full-building');
                setCameraProjection('perspective');
              } else {
                engineActions.setNavMode('orbit');
                engineActions.camera.setProjection('perspective');
                setCameraProjection('perspective');
              }
            } else if (next === 'firstPerson') {
              const room = activeRoomContext || engineState.selectedRoom;
              if (room) walkSelectedRoom();
              else setToastMessage('Choose a room from the Floor map before entering interior view.');
            }
          }}
          transformMode={engineState.transformMode}
          onMeasure={() => engineActions.toggleMeasurementMode()}
          onClip={() => engineActions.toggleClipping()}
          onMaxView={toggleMaxView}
          onFullscreen={toggleBrowserFullscreen}
          projection={cameraProjection}
          onFocus={() => engineActions.camera.focusSelected()}
          onCameraPreset={(preset) => {
            const room = activeRoomContext || engineState.selectedRoom;
            if (preset === 'top' && room) showRoomPlan(room);
            else {
              engineActions.camera.preset(preset);
              if (preset === 'top') { setIsRoomFocusEditing(false); setRoomCameraMode('free'); setRoomVisibilityMode('full-building'); }
              setCameraProjection(preset === 'top' ? 'ortho' : 'perspective');
            }
          }}
          onProjection={(projection) => {
            engineActions.camera.setProjection(projection);
            setCameraProjection(projection);
          }}
          onFit={() => { engineActions.camera.fitScene(); setIsRoomFocusEditing(false); setRoomCameraMode('free'); setRoomVisibilityMode('full-building'); setCameraProjection('perspective'); }}
          savedViews={savedCameraViews}
          onSaveView={saveCameraView}
          onRestoreView={restoreCameraView}
          onDeleteView={deleteCameraView}
          onResetCamera={() => { engineActions.camera.reset(); setIsRoomFocusEditing(false); setRoomCameraMode('free'); setRoomVisibilityMode('full-building'); setCameraProjection('perspective'); }}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          isDarkMode={isDarkMode}
          />
          <RoomBrowserPanel
            open={showRoomBrowser}
            onClose={() => setShowRoomBrowser(false)}
            rooms={roomNavigationModel.rooms}
            analysis={roomAnalysisState.analysis}
            onRefresh={() => loadRoomAnalysis({ forceRebuild: true })}
            levels={roomAnalysisState.levels}
            status={roomAnalysisState.status}
            error={roomAnalysisState.error}
            selectedRoomId={engineState.selectedRoom?.id || null}
            roomProperties={projectState.roomProperties || {}}
            onSelectRoom={(room) => selectRoomInEditor(room, { cameraMode: 'focus', focus: true })}
            onRetry={() => loadRoomAnalysis({ forceRebuild: true })}
            isDarkMode={isDarkMode}
            leftOffset={isLeftPanelOpen ? 352 : 16}
          />
        </>
      )}

      {!isLeftPanelOpen && file && (
        <button
          type="button"
          onClick={() => { setIsLeftPanelOpen(true); setIsMaxView(false); }}
          className={`absolute left-3 top-1/2 z-[55] flex h-11 -translate-y-1/2 items-center justify-center gap-2 rounded-xl border px-3 shadow-lg backdrop-blur-xl transition hover:scale-[1.02] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d] ${isDarkMode ? 'border-slate-700 bg-[#0b1322]/92 text-slate-200 hover:bg-slate-800' : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50'}`}
          title="Show model and item library"
          aria-label="Reopen model and item library"
        >
          <PanelLeftOpen className="h-4 w-4 text-[#ff914d]" />
          <span className="hidden 2xl:inline text-[11px] font-semibold">Library</span>
        </button>
      )}
      {!isRightPanelOpen && file && (
        <button
          type="button"
          onClick={() => { setIsRightPanelOpen(true); setIsMaxView(false); }}
          className={`absolute right-3 top-1/2 z-[55] flex h-11 -translate-y-1/2 items-center justify-center gap-2 rounded-xl border px-3 shadow-lg backdrop-blur-xl transition hover:scale-[1.02] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d] ${isDarkMode ? 'border-slate-700 bg-[#0b1322]/92 text-slate-200 hover:bg-slate-800' : 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50'}`}
          title="Show properties and settings"
          aria-label="Reopen properties and settings"
        >
          <PanelRightOpen className="h-4 w-4 text-[#ff914d]" />
          <span className="hidden 2xl:inline text-[11px] font-semibold">Properties</span>
        </button>
      )}

      <div 
        ref={tooltipRef}
        className="fixed z-[999] pointer-events-none hidden px-3 py-2 bg-slate-900/95 backdrop-blur-xl border border-slate-700/50 rounded-xl shadow-2xl transition-opacity duration-75 text-xs font-mono"
        style={{ top: 0, left: 0, willChange: 'transform' }}
      />
      
      {/* TOOLTIP OVERLAY FOR STRETCHING */}
      {!showRenderStudio && engineState.activeStretchData && (
        <StretchTooltipOverlay 
          visible={true}
          label={engineState.activeStretchData.label}
          status={engineState.activeStretchData.status || 'ready'}
          message={engineState.activeStretchData.message || ''}
          kind={engineState.activeStretchData.kind || null}
          x={engineState.activeStretchData.x}
          y={engineState.activeStretchData.y}
          guides={engineState.activeStretchData.guides || []}
          guideViewport={engineState.activeStretchData.guideViewport || null}
          smartAssistEnabled={engineState.objectEditSettings?.enabled !== false}
          smartAssistAvailable={engineState.activeStretchData.smartAssistAvailable !== false}
          onToggleSmartAssist={() => engineActions.updateObjectEditSettings({ enabled: engineState.objectEditSettings?.enabled === false })}
          onOpenAppearance={openSelectionAppearance}
        />
      )}
      {/* TOOLTIP OVERLAY FOR EDITING */}
      {!showRenderStudio && (engineState.selectedAssetId || engineState.selectedObject) && !engineState.isStretching && (
        <TransformModeTooltip
          mode={engineState.transformMode}
          onModeChange={engineActions.setTransformMode}
          resizeSubmode={engineState.resizeSubmode}
          onResizeSubmodeChange={engineActions.setResizeSubmode}
          assetName={activeAsset?.name || engineState.selectedObject?.name || 'Selected element'}
          anchorX={lastClickPos.x}
          anchorY={lastClickPos.y}
          isNative={!!engineState.selectedObject && !activeAsset}
          selectedElements={engineState.selectedElements}
          selectionCount={engineState.selectedElements?.length || 1}
          isMultiSelection={(engineState.selectedElements?.length || 0) > 1}
          multiSelectMode={engineState.multiSelectMode}
          onToggleMultiSelect={engineActions.toggleMultiSelectMode}
          onOpenAppearance={openSelectionAppearance}
          canReplaceAsset={canReplaceSelectedAsset}
          onReplaceAsset={openReplaceAssetModal}
          onFocusSelection={() => engineActions.camera.focusSelected()}
          onOpen360Walkthrough={handleOpen360Walkthrough}
          isDarkMode={isDarkMode}
          leftOffset={editorChromeInsets.left}
          rightOffset={editorChromeInsets.right}
          onClearSelection={engineActions.clearSelection}
          onIsolate={async () => {
            if (!engineState.selectedObject || activeAsset) return;

            beginHistoryTransaction('Unlock element');
            try {
              await engineActions.isolateAndMakeMoveable(
                engineState.selectedObject.id,
                adoptIsolatedAsset,
                updateStructuralEdit
              );
              endHistoryTransaction();
              setToastMessage('Element unlocked for editing.');
              setTimeout(() => setToastMessage(null), 2200);
            } catch (error) {
              console.error('[BIMViewer] Native unlock failed:', error);
              cancelHistoryTransaction();
              setToastMessage(error?.message || 'Could not unlock this IFC element.');
              setTimeout(() => setToastMessage(null), 3500);
            }
          }}
          onDelete={handleDeleteSelection}
        />
      )}
      
      {isLayoutSaving && (
        <div className="absolute inset-0 z-[180] flex items-center justify-center bg-slate-950/30 backdrop-blur-[1px] pointer-events-auto">
          <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-slate-900/90 px-5 py-3 text-white shadow-2xl">
            <Loader2 className="h-4 w-4 animate-spin text-[#ff914d]" />
            <div>
              <p className="text-xs font-bold">Saving Layout…</p>
              <p className="mt-0.5 text-[10px] text-slate-400">Compiling the latest 3D snapshot and thumbnail.</p>
            </div>
          </div>
        </div>
      )}

      <div className={`absolute inset-0 z-0 ${!file ? 'opacity-0' : 'opacity-100 transition-opacity duration-1000'}`}>
        <canvas
          ref={refs.canvasRef}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={handlePointerLeave}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handlePointerLeave}
          onDrop={handleDrop}
          style={{ width: '100%', height: '100%', display: 'block', outline: 'none', touchAction: 'none' }}
        />
        {engineState.roomPickMode && !showSketchEditor && (
          <div className="absolute top-[76px] left-1/2 z-30 -translate-x-1/2 pointer-events-none">
            <div className={`rounded-xl border px-3 py-2 shadow-xl backdrop-blur-xl ${isDarkMode ? 'border-sky-400/25 bg-slate-950/90 text-slate-100' : 'border-sky-200 bg-white/95 text-slate-800'}`}>
              <div className="flex items-center justify-center gap-2 text-[10px] font-extrabold tracking-wide">
                <MousePointerClick className="h-3.5 w-3.5 text-sky-400" /> 3D ROOM PICK · CLICK A ROOM FOOTPRINT
              </div>
              <p className={`mt-1 text-center text-[9px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>One room will be selected. Floor and furniture picking returns automatically.</p>
            </div>
          </div>
        )}
        {activeRoomContext && isRoomFocusEditing && engineState.navMode !== 'firstPerson' && !showSketchEditor && (
          <div className="absolute top-[76px] left-1/2 z-30 -translate-x-1/2 pointer-events-none">
            <div className={`rounded-xl border px-3 py-2 shadow-xl backdrop-blur-xl ${isDarkMode ? 'border-orange-400/25 bg-slate-950/88 text-slate-100' : 'border-orange-200 bg-white/95 text-slate-800'}`}>
              <div className="flex items-center justify-center gap-2 text-[10px] font-extrabold tracking-wide">
                <span className="h-1.5 w-1.5 rounded-full bg-orange-400" />
                ROOM FOCUS · {activeRoomLabel || 'SELECTED ROOM'}
                <span className="rounded px-1.5 py-0.5 text-[8px] font-bold bg-orange-500/15 text-orange-500">ORBIT EDIT</span>
              </div>
              <p className={`mt-1 text-center text-[9px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Orbit to inspect · Pan stays within the room · Scroll to zoom · Walk to enter at eye level
              </p>
            </div>
          </div>
        )}
        {activeRoomContext && engineState.navMode === 'firstPerson' && (
          <div className="absolute top-[76px] left-1/2 z-30 -translate-x-1/2 pointer-events-none">
            <div className={`rounded-xl border px-3 py-2 shadow-xl backdrop-blur-xl ${isDarkMode ? 'border-cyan-500/25 bg-slate-950/85 text-slate-100' : 'border-sky-200 bg-white/95 text-slate-800'}`}>
              <div className="flex items-center justify-center gap-2 text-[10px] font-extrabold tracking-wide">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                ROOM EDIT MODE · {activeRoomLabel || 'SELECTED ROOM'}
                <span className={`rounded px-1.5 py-0.5 text-[8px] ${roomCameraMode === 'locked' ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/15 text-slate-500'}`}>
                  {roomCameraMode === 'locked' ? 'ROOM LOCK' : 'FREE VIEW'}
                </span>
              </div>
              <p className={`mt-1 text-center text-[9px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Drag to look · W A S D to move · Scroll to walk · Select objects to edit
              </p>
            </div>
          </div>
        )}
        <div
          className={`absolute bottom-[88px] z-20 w-[152px] h-[152px] rounded-full border backdrop-blur-xl shadow-2xl flex items-center justify-center transition-all duration-200 ${isRightPanelOpen ? 'right-[336px]' : 'right-4'} ${isDarkMode ? 'bg-[#07111d]/72 border-slate-700/70 shadow-black/35' : 'bg-white/76 border-slate-200 shadow-slate-900/10'}`}
          aria-label="View orientation"
        >
          <div className={`absolute inset-[8px] rounded-full border ${isDarkMode ? 'border-slate-800/80' : 'border-slate-200/80'}`} />
          <canvas id="myNavCubeCanvas" ref={refs.navCubeCanvasRef} className="relative z-10 w-[128px] h-[128px]" />
        </div>
        {file && isRoomNavigatorVisible && !showSketchEditor && (
          <RoomWorkspaceNavigator
            rooms={roomNavigatorData.rooms}
            levels={roomNavigatorData.levels}
            activeRoom={activeRoomContext || engineState.selectedRoom || null}
            activeRoomId={activeRoomContext?.id || engineState.selectedRoom?.id || null}
            jobId={jobId}
            expectedSourceSha256={roomAnalysisState.analysis?.sourceIfcSha256 || null}
            roomProperties={projectState.roomProperties || {}}
            getCameraPose={getRoomCameraPose}
            getOrbitLocked={getRoomOrbitLocked}
            onMoveCamera={moveRoomCameraFromNavigator}
            onOrbitCamera={orbitRoomCameraFromNavigator}
            onPanCamera={panRoomCameraFromNavigator}
            onZoomCamera={zoomRoomCameraFromNavigator}
            onRotateCamera={rotateRoomCameraFromNavigator}
            onSetOrbitLock={setRoomOrbitLockFromNavigator}
            onSelectRoom={selectRoomInEditor}
            onFitRoom={returnToRoomOverview}
            onWalk={walkSelectedRoom}
            onOpenFloorPlan={showRoomPlan}
            isWalking={engineState.navMode === 'firstPerson'}
            isPlanView={engineState.navMode === 'planView'}
            isRoomFocusEditing={isRoomFocusEditing}
            isRightPanelOpen={isRightPanelOpen}
            isFocusLayout={isRoomWorkspaceFocusLayout}
            onToggleFocusLayout={toggleRoomWorkspaceFocusLayout}
            roomVisibilityMode={roomVisibilityMode}
            onRoomVisibilityModeChange={setRoomVisibilityMode}
            roomPickMode={engineState.roomPickMode}
            onRoomPickModeChange={engineActions.setRoomPickMode}
            isDarkMode={isDarkMode}
          />
        )}
      </div>

      {engineState.placementMode && !engineState.isMeasuring && (
        <div className="absolute top-8 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-5 py-2.5 bg-[#ff914d] text-white rounded-full shadow-lg animate-in slide-in-from-top-2 fade-in duration-200">
          <MousePointerClick className="w-4 h-4 animate-pulse" />
          <span className="font-semibold text-sm">
            {engineState.placementMode.placementSurface === 'wall'
              ? (engineState.placementMode.wallPlacementKind === 'opening'
                ? `Select a wall to validate the host for ${engineState.placementMode.name}`
                : (engineState.placementMode.isWallArt || engineState.placementMode.assetCategory === 'wall-art'
                ? `Click the wall where the centre of ${engineState.placementMode.name} should sit. It will face into the room.`
                : `Click a vertical wall to mount ${engineState.placementMode.name}`))
              : engineState.placementMode.placementSurface === 'surface'
                ? `Click a ceiling surface to place ${engineState.placementMode.name}`
                : `Click canvas to place ${engineState.placementMode.name}`}
          </span>
          <button onClick={() => engineActions.setPlacementMode(null)} className="ml-1 hover:bg-[#ff7a28] p-1 rounded-full cursor-pointer">
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {selectedIsLightFixture && (
        <div className={`absolute top-[82px] z-40 ${isRightPanelOpen ? 'right-[360px]' : 'right-5'}`}>
          <button
            type="button"
            onClick={handleToggleSelectedLight}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2.5 text-xs font-bold shadow-xl backdrop-blur-md transition ${selectedFurnitureItem.lightEnabled ? 'border-amber-400/70 bg-amber-300 text-amber-950 hover:bg-amber-200' : 'border-slate-300 bg-white/95 text-slate-700 hover:border-amber-300 hover:text-amber-700 dark:border-slate-600 dark:bg-slate-900/95 dark:text-slate-100 dark:hover:border-amber-400'}`}
          >
            <Lightbulb className="h-4 w-4" />
            {selectedFurnitureItem.lightEnabled ? 'Turn light off' : 'Turn light on'}
          </button>
        </div>
      )}

      {engineState.isMeasuring && engineState.measurementHover && (
        <div
          className="absolute z-50 pointer-events-none px-2 py-1 rounded-md bg-slate-950/90 text-white text-[10px] font-bold shadow-lg border border-white/10"
          style={{ left: `${engineState.measurementHover.x + 14}px`, top: `${engineState.measurementHover.y + 14}px` }}
        >
          <span className={engineState.measurementHover.snapped ? 'text-cyan-300' : 'text-slate-200'}>
            {engineState.measurementHover.snapType}
          </span>
          {engineState.measurementHover.snapped && <span className="ml-1 text-slate-400">SNAP</span>}
        </div>
      )}

      {engineState.isMeasuring && (
        <MeasurementPanel
          measurementsList={engineState.measurementsList}
          measurementUnit={engineState.measurementUnit}
          setMeasurementUnit={engineActions.setMeasurementUnit}
          snappingEnabled={engineState.snappingEnabled}
          toggleSnapping={engineActions.toggleSnapping}
          axisBreakdownVisible={engineState.axisBreakdownVisible}
          toggleAxisBreakdown={engineActions.toggleAxisBreakdown}
          formatLength={engineActions.formatLength}
          totalMeasuredLength={engineState.totalMeasuredLength}
          deleteMeasurement={engineActions.deleteMeasurement}
          flyToMeasurement={engineActions.flyToMeasurement}
          clearMeasurements={engineActions.clearMeasurements}
          onClose={engineActions.toggleMeasurementMode}
          scaleModelByMeasurement={engineActions.scaleModelByMeasurement}
          sceneScaleFactor={engineState.sceneScaleFactor}
          measurementPhase={engineState.measurementPhase}
          measurementMode={engineState.measurementMode}
          setMeasurementMode={engineActions.setMeasurementMode}
          orthogonalConstraint={engineState.orthogonalConstraint}
          setOrthogonalConstraint={engineActions.setOrthogonalConstraint}
        />
      )}

      {file && (
        <div className={`absolute inset-y-0 left-0 w-[300px] z-30 transition-transform duration-300 ${isLeftPanelOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <LeftPanel
            isOpen={isLeftPanelOpen}
            activeTab={leftTab}
            onActiveTabChange={setLeftTab}
            onClose={() => { setIsLeftPanelOpen(false); setIsMaxView(false); }}
            treeRef={refs.treeContainerRef}
            availableAssets={availableAssets}
            catalogTree={catalogTree} 
            catalogLoading={catalogLoading} 
            catalogError={catalogError} 
            homeTemplates={homeTemplates}
            availableLayouts={availableLayouts}
            layoutsLoading={layoutsLoading}
            layoutsError={layoutsError}
            savedLayouts={savedLayouts}
            savedLayoutsLoading={savedLayoutsLoading}
            savedLayoutsError={savedLayoutsError}
            onOpenSavedLayout={onOpenSavedLayout}
            onEditSavedLayout={updateSavedLayout}
            onDeleteSavedLayout={deleteSavedLayout}
            fileNameForLayoutMetadata={fileName}
            activeSavedLayout={activeSavedLayout}
            onSelectLayout={onReplaceProject}
            onApplyTemplate={(templateId) => applyTemplate(templateId, engineActions.loadIFCAssetIntoScene)}
            placementMode={engineState.placementMode}
            setPlacementMode={engineActions.setPlacementMode}
            resetSelection={() => {
              engineActions.clearSelection();
            }}
            fileName={fileName}
            catalogSearchTerm={catalogSearchTerm}
            onCatalogSearchTermChange={setCatalogSearchTerm}
            activeRoomLabel={activeRoomLabel}
            projectState={projectState}
            isCeilingHidden={areIfcCeilingsHidden}
            hasIfcCeilings={ifcCeilingEntityIds.length > 0}
            onToggleCeiling={handleToggleCeiling}
            onOpenCeilingDesigner={() => setShowCeilingDesigner(true)}
            hasDesignedCeilings={renderableDesignedCeilings.length > 0}
            designedCeilingCount={renderableDesignedCeilings.length}
            detectedAreaCount={roomAnalysisState.rooms.length}
            areDesignedCeilingsHidden={renderableDesignedCeilings.length > 0 && renderableDesignedCeilings.every((ceiling) => ceiling.visible === false)}
            onToggleDesignedCeilings={handleToggleDesignedCeilings}
            materialLibrary={materialLibrary}
            materialLibraryLoading={materialLibraryLoading}
            materialLibraryError={materialLibraryError}
            selectedMaterial={selectedMaterial}
            materialCatalogContext={materialCatalogContext}
            materialSelectionLabel={activeAsset?.name || engineState.selectedObject?.name || (engineState.selectedObject?.type ? String(engineState.selectedObject.type).replace(/^Ifc/, '') : 'Selected element')}
            hasMaterialSelection={selectionTargets.length > 0}
            hasWallSelection={selectionTargets.some((target) => target?.isWall || /ifcwall|wall/i.test(String(target?.type || target?.elementType || target?.name || ''))) || /ifcwall|wall/i.test(String(engineState.selectedObject?.type || engineState.selectedObject?.elementType || engineState.selectedObject?.name || ''))}
            wallSurfaceScope={wallSurfaceScope}
            onWallSurfaceScopeChange={setWallSurfaceScope}
            onApplyMaterial={applyLibraryMaterial}
            onApplyMaterialToAllWalls={applyLibraryMaterialToAllWalls}
            currentColor={customColor}
            onApplyCustomColor={(hex) => {
              const targetKey = getSelectionTargets().map((target) => target?.id).filter(Boolean).sort().join('|');
              applyColorToSelection(hex, wallSurfaceScope, { coalesceKey: `material-color-picker:${wallSurfaceScope}:${targetKey}` });
            }}
          />
        </div>
      )}

      {file && (
        <div className={`absolute inset-y-0 right-0 w-[320px] z-30 transition-transform duration-300 ${isRightPanelOpen ? 'translate-x-0' : 'translate-x-full'}`}>
          <RightPanel
            isOpen={isRightPanelOpen}
            onClose={() => { setIsRightPanelOpen(false); setIsMaxView(false); }}
            rightTab={rightTab}
            setRightTab={setRightTab}
            selectedObject={engineState.selectedObject}
            selectedRoom={engineState.selectedRoom}
            roomContext={roomContextForPanel}
            onReturnToRoom={returnToRoomOverview}
            roomPickMode={engineState.roomPickMode}
            onSetTransformMode={engineActions.setTransformMode}
            roomFurniture={roomFurniture}
            nativeRoomElements={nativeRoomElements}
            onSelectNativeRoomElement={(element) => {
              const selected = engineActions.selectNativeElement?.(element?.globalId);
              if (!selected) setToastMessage('This native IFC element is not available in the loaded scene. Check that the active IFC matches the room-analysis source, then reload Rooms.');
            }}
            onSelectRoomAsset={handleSelectRoomAsset}
            onReplaceRoomAsset={openReplaceRoomAsset}
            onDeleteRoomAsset={deleteRoomAsset}
            roomProperties={projectState.roomProperties || {}}
            onUpdateRoom={setRoomProperties}
            isRoomFocusEditing={isRoomFocusEditing}
            onPlanRoom={() => showRoomPlan(activeRoomContext || engineState.selectedRoom)}
            onPlanCamera={() => {
              const room = activeRoomContext || engineState.selectedRoom;
              if (room) showRoomPlan(room);
              else {
                engineActions.camera.preset('top');
                setIsRoomFocusEditing(false);
                setRoomCameraMode('free');
                setRoomVisibilityMode('full-building');
                setCameraProjection('ortho');
              }
            }}
            onOpenRoomCeilingDesigner={() => setShowCeilingDesigner(true)}
            onSelectRoomBoundaryWalls={() => {
              const count = engineActions.selectRoomBoundaryWalls?.(activeRoomContext || engineState.selectedRoom) || 0;
              if (!count) setToastMessage('No matching boundary wall objects were found in the loaded IFC scene.');
              else setToastMessage(`Selected ${count} boundary wall${count === 1 ? '' : 's'}. Edit them individually or use multi-wall appearance controls.`);
            }}
            hasDesignedCeiling={renderableDesignedCeilings.some((item) => item?.roomId === (activeRoomContext || engineState.selectedRoom)?.id || item?.roomId === (activeRoomContext || engineState.selectedRoom)?.navigationRoomId)}
            selectedElements={engineState.selectedElements}
            multiSelectMode={engineState.multiSelectMode}
            onToggleMultiSelect={engineActions.toggleMultiSelectMode}
            onToggleRoomItemSelection={toggleRoomItemSelection}
            onSelectRoomItems={selectRoomItems}
            onOpenSelectionAppearance={openSelectionAppearance}
            onClearSelection={engineActions.clearSelection}
            selectedAssetTransform={selectedAssetTransform}
            canEditSelectedTransform={canEditSelectedTransform}
            selectedTransformEditReason={selectedAssetTransformBlockReason}
            onApplyAssetTransform={commitSelectedAssetTransform}
            onAdjustMountedAsset={(change) => adjustMountedAssetPlacement(refs.viewerRef, engineState.selectedAssetId, change)}
            objectEditSettings={engineState.objectEditSettings}
            objectEditFeedback={engineState.objectEditFeedback}
            onObjectEditSettingsChange={engineActions.updateObjectEditSettings}
            canAlignSelectedAssetToWall={canAlignSelectedAssetToWall}
            wallAlignmentLabel={wallAlignmentLabel}
            wallAlignmentHint={wallAlignmentHint}
            showWallAlignmentAction={Boolean(activeAsset && selectedAssetSupportsWallAlignment)}
            onAlignSelectedAssetToWall={alignSelectedAssetToNearestWall}
            canAlignSelectedAssetToFurniture={canAlignSelectedAssetToFurniture}
            onAlignSelectedAssetToFurniture={alignSelectedAssetToNearestFurniture}
            onRotateSelectedAsset90={rotateSelectedAssetBy90}
            batchTransformCanEdit={batchTransformSelection.canEdit}
            batchTransformEditReason={batchTransformSelection.reason}
            batchGroupId={batchGroupId}
            onBatchTranslate={(delta) => runBatchTransform((assets) => buildBatchTranslation(assets, delta), 'Move selected assets together')}
            onBatchRotate={(degrees) => runBatchTransform((assets) => buildBatchRotationY(assets, degrees), 'Rotate selected assets together')}
            onBatchScale={(factor) => runBatchTransform((assets) => buildBatchUniformScale(assets, factor), 'Scale selected assets together')}
            onBatchAlign={(axis, alignment) => runBatchTransform((assets) => buildBatchAlignment(assets, axis, alignment), 'Align selected assets')}
            onBatchDistribute={(axis) => runBatchTransform((assets) => buildBatchDistribution(assets, axis), 'Distribute selected assets')}
            onGroupSelection={handleGroupSelection}
            onUngroupSelection={handleUngroupSelection}
            activeAsset={activeAsset}
            selectedAssetId={engineState.selectedAssetId}
            selectedMaterial={selectedMaterial}
            wallSurfaceScope={wallSurfaceScope}
            onWallSurfaceScopeChange={setWallSurfaceScope}
            onBrowseMaterials={openSelectionAppearance}
            onBrowseFloorMaterials={openFloorMaterialCatalogue}
            floorTileSettings={floorTileSettings}
            onFloorTileSettingsChange={updateFloorTileSettings}
            smartPlacementDisabledReason={!canEditSelectedTransform ? (selectedAssetTransformBlockReason || 'Select a movable catalogue item to use Smart Assist.') : !selectedAssetBoundsReady ? 'This item has no valid 3D bounds yet. Wait for its GLB to finish loading, then reselect it.' : ''}
            smartAssistAvailable={canUseSmartPlacement}
            onEnableSurfaceSelection={() => {
              engineActions.setRoomPickMode?.(false);
              engineActions.setTransformMode?.('select');
              setToastMessage('Select the floor face in the viewport, then choose a finish from the Materials catalogue.');
              window.setTimeout(() => setToastMessage(null), 2400);
            }}
            updateSelectedAsset={(axis, val, rot) =>
              updateAsset(refs.viewerRef, engineState.selectedAssetId, axis, val, rot)
            }
            deleteSelectedAsset={() => {
  deleteAsset(refs.viewerRef, engineState.selectedAssetId);
  engineActions.destroyStretchHandles();
  engineActions.clearSelection();
}}
            onDeleteSelected={handleDeleteSelection}
            onBrowseItems={(searchTerm = '') => openLeftPanelTab('assets', typeof searchTerm === 'string' ? searchTerm : '')}
            projectState={projectState}
            engineState={engineState}
            engineActions={engineActions}
            isSelectedLightFixture={selectedIsLightFixture}
            selectedLightEnabled={selectedFurnitureItem?.lightEnabled === true}
            selectedLightIntensity={selectedFurnitureItem?.lightIntensity ?? 0.30}
            selectedLightTemperature={selectedFurnitureItem?.lightTemperature ?? 4000}
            onToggleSelectedLight={handleToggleSelectedLight}
            onSetSelectedLightIntensity={handleSetSelectedLightIntensity}
            adoptIsolatedAsset={adoptIsolatedAsset}
            updateStructuralEdit={updateStructuralEdit}
            onDeleteProject={onDelete}
            isDarkMode={isDarkMode}
            toggleTheme={toggleTheme}
            activeSavedLayout={activeSavedLayout}
            onSaveLayout={handleSaveLayout}
            isLayoutSaving={isLayoutSaving}
            fileNameForLayoutMetadata={fileName}
            existingSavedLayouts={savedLayouts}
            saveStatus={saveStatus}
            lastSavedTime={lastSavedTime}
          />
        </div>
      )}

      {file && (
        <div
          className="pointer-events-none absolute bottom-4 z-40 flex justify-center px-2"
          style={{ left: `${editorChromeInsets.left}px`, right: `${editorChromeInsets.right}px` }}
        >
          <BottomDock
            onAdd={onAdd}
            onDelete={onDelete}
            onRenderClick={() => setShowRenderStudio(!showRenderStudio)}
            viewMode={showSketchEditor ? '2d' : '3d'}
            onViewModeChange={handleEditorViewChange}
            toggleMaxView={toggleMaxView}
            isMaxView={isMaxView}
            isFullscreen={isFullscreen}
            toggleBrowserFullscreen={toggleBrowserFullscreen}
            isDarkMode={isDarkMode}
          />
        </div>
      )}

      {toastMessage && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 bg-slate-800/95 backdrop-blur-md text-white rounded-full shadow-2xl border border-slate-700 text-sm font-semibold animate-in slide-in-from-bottom-2 fade-in duration-200">
          {toastMessage}
        </div>
      )}

      <ParametricFloorPlanEditor
        open={showSketchEditor}
        onClose={() => handleEditorViewChange('3d')}
        onSwitchTo3D={() => handleEditorViewChange('3d')}
        detectedRooms={roomAnalysisState.rooms}
        levels={roomAnalysisState.levels}
        sketchDocument={projectState.sketchDocument}
        roomProperties={projectState.roomProperties || {}}
        onDocumentChange={handleSketchDocumentChange}
        saveStatus={saveStatus}
        onSave={saveNow}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        isDarkMode={isDarkMode}
        jobId={jobId}
        expectedSourceSha256={roomAnalysisState.analysis?.sourceIfcSha256 || null}
      />

      <CeilingDesignerModal
        open={showCeilingDesigner}
        jobId={jobId}
        initialRoomId={activeRoomContext?.id || activeRoomContext?.navigationRoomId || engineState.selectedRoom?.id || engineState.selectedRoom?.navigationRoomId || ''}
        existingCeilings={designedCeilings}
        authoredRooms={ceilingAuthoredRooms}
        onClose={() => { engineActions.clearRoomCeilingPreview?.(); setShowCeilingDesigner(false); }}
        onApply={handleApplyRoomCeilings}
        onPreview={handlePreviewRoomCeiling}
        onOpenLightingPlan={handleOpenCeilingLightingPlan}
        materialLibrary={materialLibrary}
        materialLibraryLoading={materialLibraryLoading}
        materialLibraryError={materialLibraryError}
      />

      <CeilingPlanModal
        open={Boolean(ceilingPlanContext)}
        room={ceilingPlanContext?.room || null}
        ceiling={ceilingPlanContext?.ceiling || null}
        lightingAssets={ceilingLightingAssets}
        furniture={projectState.furniture || []}
        onClose={handleCloseCeilingLightingPlan}
        onPlaceFixture={handlePlaceCeilingFixture}
        onRemoveFixture={handleRemoveCeilingFixture}
      />

      <ReplaceAssetModal
        open={showReplaceAssetModal}
        currentItem={replaceTargetItem}
        replacementKind={replaceTargetItem?.isNativeIfcElement ? replaceTargetItem.replacementKind : null}
        catalogTree={catalogTree}
        onClose={closeReplaceAssetModal}
        onReplace={handleReplaceAsset}
      />

      <RenderStudioModal
        show={showRenderStudio}
        onClose={() => { setShowRenderStudio(false); setRenderInitialCameraPose(null); }}
        renderConfig={renderConfig}
        setRenderConfig={setRenderConfig}
        onExecute={handleExecuteRender}
        initialCameraPose={renderInitialCameraPose}
        {...renderState}
        setRenderResult={setRenderResult}
        setRenderError={setRenderError}
        onSaveAsLayout={handleSaveAsLayout}
        onUpdateSavedLayoutSnapshot={handleUpdateSavedLayoutSnapshot}
        currentSavedLayout={savedLayouts.find((layout) => layout.id === activeProject?.savedLayoutId) || activeSavedLayout || null}
        activeFileName={fileName}
        existingSavedLayouts={savedLayouts}
      />
      
      {engineState.isWebGLContextLost && (
        <div className="absolute inset-0 z-[400] flex items-center justify-center bg-slate-950/75 px-4 backdrop-blur-md" role="alertdialog" aria-modal="true" aria-labelledby="webgl-context-title">
          <div className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${isDarkMode ? 'border-slate-700 bg-[#0b1322] text-white' : 'border-slate-200 bg-white text-slate-900'}`}>
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-orange-500/15 text-[#ff914d]"><Hexagon className="h-6 w-6" /></div>
            <h2 id="webgl-context-title" className="text-lg font-bold">The 3D view was interrupted</h2>
            <p className={`mt-2 text-sm leading-6 ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>Your browser stopped the graphics session, so the model can no longer be edited safely in this tab. Reload the workspace to start a fresh 3D session. Any unsaved changes may not be recoverable.</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#ff914d] px-4 text-sm font-bold text-white transition hover:bg-[#f17b33]"><RotateCcw className="h-4 w-4" /> Reload 3D workspace</button>
          </div>
        </div>
      )}

      {engineState.isLoading && (
        <div className="absolute inset-0 z-[200] flex flex-col items-center justify-center bg-slate-900/60 backdrop-blur-md animate-in fade-in duration-300">
          <div className="relative flex flex-col items-center">
            <div className="w-32 h-32 border-4 border-indigo-500/30 rounded-3xl flex items-center justify-center relative overflow-hidden shadow-[0_0_50px_rgba(99,102,241,0.3)] bg-slate-900/80">
              <div className="absolute top-0 left-0 w-full h-1 bg-cyan-400 shadow-[0_0_30px_rgba(34,211,238,1)]" style={{ animation: 'scan 1.5s ease-in-out infinite alternate' }} />
              <style>{`
                @keyframes scan {
                  0% { transform: translateY(0); }
                  100% { transform: translateY(128px); }
                }
              `}</style>
              <div className="rounded-xl bg-white/95 px-2 py-1.5 shadow-lg"><img src="/hci-logo.svg" alt="High Creation Interiors" className="hci-logo-badge hci-logo-badge--processing animate-pulse" /></div>
            </div>
            <h3 className="mt-8 text-2xl font-bold text-white tracking-wide drop-shadow-md">Recalculating Geometry</h3>
            <p className="mt-2 text-sm text-slate-300 font-medium max-w-sm text-center leading-relaxed">
              Applying structural edits and updating constraints...
            </p>
            <div className="flex items-center gap-2 mt-5 text-cyan-400">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-xs font-bold uppercase tracking-widest">Processing</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BIMViewer;