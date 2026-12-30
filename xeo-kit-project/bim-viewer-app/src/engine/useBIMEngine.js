import { useEffect, useRef, useState } from 'react';
import { Viewer } from '@xeokit/xeokit-sdk/src/viewer/Viewer';
import { XKTLoaderPlugin } from '@xeokit/xeokit-sdk/src/plugins/XKTLoaderPlugin/XKTLoaderPlugin';
import { GLTFLoaderPlugin } from '@xeokit/xeokit-sdk/src/plugins/GLTFLoaderPlugin/GLTFLoaderPlugin';
import { WebIFCLoaderPlugin } from '@xeokit/xeokit-sdk/src/plugins/WebIFCLoaderPlugin/WebIFCLoaderPlugin';
import { TreeViewPlugin } from '@xeokit/xeokit-sdk/src/plugins/TreeViewPlugin/TreeViewPlugin';
import { NavCubePlugin } from '@xeokit/xeokit-sdk/src/plugins/NavCubePlugin/NavCubePlugin';
import { SectionPlanesPlugin } from '@xeokit/xeokit-sdk/src/plugins/SectionPlanesPlugin/SectionPlanesPlugin';
import { DistanceMeasurementsPlugin } from '@xeokit/xeokit-sdk/src/plugins/DistanceMeasurementsPlugin/DistanceMeasurementsPlugin';
import { DistanceMeasurementsMouseControl } from '@xeokit/xeokit-sdk/src/plugins/DistanceMeasurementsPlugin/DistanceMeasurementsMouseControl';
import * as WebIFC from 'web-ifc';
import { initializeWebIFCApi } from '../utils/webIfcRuntime';

import { API_BASE_URL, AXIS_HANDLE_COLORS, STRETCH_HANDLE_DRAG_SCALE, STRETCH_HANDLE_HOVER_SCALE } from './utils/constants';
import { brightenColor } from './utils/helpers';
import { animateHandleTo, buildStretchHandles, destroyStretchHandles, hideRevealedGroup, revealGroupForFace } from './stretch/StretchHandles';
import { applyScale, cursorForAxes, resetHoveredStretchHandle } from './stretch/StretchController';
import { toggleMeasurementMode, clearMeasurements, syncMeasurementsList, deleteMeasurement, flyToMeasurement, toggleSnapping, toggleAxisBreakdown, formatLength, cancelActiveMeasurement, applyMeasurementUnitToPlugin, MEASUREMENT_MODES, ORTHOGONAL_CONSTRAINTS, pickMeasurementReference, createProgrammaticDistanceMeasurement } from './measurements/MeasurementController';
import { scaleModelByMeasurement, calibrateWallHeight } from './calibration/CalibrationController';
import { getDropPosition, getWallSnapData, getWallHostData, getCeilingHostData, getCursorWorldPosition } from './placement/PlacementController';
import { loadIFCAssetIntoScene, isolateAndMakeMoveable, inspectNativeElement, updateStructuralTransform, updateNativeOffset, updateDynamicTransform } from './assets/AssetManager';
import { rememberNativeEntityRef, setNativeEntityVisibleForEdit as setNativeEntityVisible, restoreNativeEntityVisibility as restoreNativeEntityVisible, reconcileNativeEntityVisibility } from './nativeEntityHistory';
import { calculateGrabPoint, translateMatrixWorld } from './stretch/TranslationController';
import { CameraManager } from './CameraManager';
import { configureXeokitColorOutput } from './utils/xeokitColorManagement';
import { installGLBStudioLighting } from './utils/glbStudioLighting';
import { createThreeGLBFurnitureRenderer } from './assets/ThreeGLBFurnitureRenderer';
import { isThreeGLBFurnitureRendererRequested, setThreeGLBFurnitureRendererRuntimeActive } from './assets/threeGLBRendererConfig.mjs';
import { applyGLBPlacementTransform, getGLBPlacementTarget, getGLBRotation, getGLBScale, isGLBModel, GLB_TRANSFORM_VERSION } from './assets/GLBAssetTransform';
import { assetTransformSignature, markAssetTransformApplied, isAssetTransformPending } from './assets/assetTransformIdentity';
import { beginIFCRotation, updateIFCRotation, commitIFCRotationState, projectWorldToCanvas } from './assets/IFCRotationController';
import { beginIFCResize, updateIFCResize, commitIFCResize, isIFCModel } from './stretch/IFCResizeController';
import { applyMaterialDefinitionToSceneTarget, reconcileMaterialDefinitionsToScene, configureNativeIFCMaterialController, configureNativeIFCMaterialControllerForSceneModel, disposeNativeIFCMaterialController } from '../utils/materialScene';
import { perfFetch, perfLog, perfTimer } from '../utils/perfLogger';
import { createLightFixtureController } from './assets/LightFixtureController';
import { createRoomCeilingController } from './assets/RoomCeilingController';
import { createRoomSelectionController } from './assets/RoomSelectionController';
import { createSketchGeometryController } from './assets/SketchGeometryController';
import { findCeilingEntities } from './utils/ceilingVisibility';
import { resolveVisibleNativeIsolationSceneTarget } from './materialTargetIdentity.mjs';

const getNavCubeTheme = (isDarkMode) => ({
  color: isDarkMode ? '#1a2435' : '#eef2f7',
  frontColor: isDarkMode ? '#202d40' : '#ffffff',
  backColor: isDarkMode ? '#1a2435' : '#eef2f7',
  leftColor: isDarkMode ? '#152033' : '#e2e8f0',
  rightColor: isDarkMode ? '#152033' : '#e2e8f0',
  topColor: isDarkMode ? '#26364b' : '#f8fafc',
  bottomColor: isDarkMode ? '#152033' : '#e2e8f0',
  hoverColor: 'rgba(255,145,77,0.45)',
});


export const useBIMEngine = (activeProject, projectStateRef, projectState, onAssetPlaced, setIsRightPanelOpen, setRightTab, transformFurnitureForCalibration, repairLegacyCalibrationState, isDarkMode = true, projectStateHydratedRef = null) => {
  const { file, jobId, fileName } = activeProject || {};

  const canvasRef = useRef(null);
  const treeContainerRef = useRef(null);
  const navCubeCanvasRef = useRef(null);
  const navCubeRef = useRef(null);
  const viewerRef = useRef(null);
  const lightFixtureControllerRef = useRef(null);
  const roomCeilingControllerRef = useRef(null);
  const roomRegistryRef = useRef(null);
  useEffect(() => {
    roomRegistryRef.current = null;
  }, [jobId]);
  const roomSelectionControllerRef = useRef(null);
  const sketchGeometryControllerRef = useRef(null);
  const selectRoomBoundaryWallsRef = useRef(null);
  const selectPlacedAssetRef = useRef(null);
  const selectNativeElementRef = useRef(null);
  const loadersRef = useRef({});
  const ifcLoaderOwnerRef = useRef(null);
  const ifcAPIRef = useRef(null);
  const registerNativeIsolationMaterialSource = (ifcBytes, sceneModel) => {
    if (!viewerRef.current || !ifcAPIRef.current || !ifcBytes || !sceneModel?.id) return null;
    try {
      return configureNativeIFCMaterialControllerForSceneModel(
        viewerRef.current,
        ifcAPIRef.current,
        ifcBytes,
        sceneModel.id,
      );
    } catch (error) {
      console.warn('[BIM Engine] Failed to configure isolated IFC material source:', {
        sceneModelId: sceneModel.id,
        error: error?.message || String(error),
      });
      return null;
    }
  };
  const sectionPlanesRef = useRef(null);
  const currentModelRef = useRef(null);
  // Keep direct references to native IFC entities before isolated/cut IFC models
  // introduce duplicate GlobalIds into xeokit's scene.objects index. Looking up a
  // host wall by id after that point can return the isolated copy, not the original.
  const nativeEntityRefsRef = useRef(new Map());
  const currentPlaneRef = useRef(null);
  const measurementsPluginRef = useRef(null);
  const measurementControlRef = useRef(null);
  const isMeasuringRef = useRef(false);
  const [measurementPhase, setMeasurementPhase] = useState('idle');
  const globalScaleFactorRef = useRef({ x: 1, y: 1, z: 1 });
  
  // NEW: Concurrency lock for async asset loading to prevent duplication
  const loadingModelsRef = useRef(new Set());
  const legacyCalibrationRepairInFlightRef = useRef(false);

  // Hard rendering boundary lock
  const isModelLoadedRef = useRef(false);
  // Prevent stale async FileReader/loader work from creating duplicate main models.
  // React StrictMode intentionally mounts effects twice in development; without
  // a generation guard both readers can finish and both can create
  // `main_structure`, leaving two copies of the IFC in the viewer.
  const mainLoadGenerationRef = useRef(0);

  const [sceneScaleFactor, setSceneScaleFactor] = useState({ x: 1, y: 1, z: 1 });
  const [isLoading, setIsLoading] = useState(false);
  const [isWebGLContextLost, setIsWebGLContextLost] = useState(false);
  const [isXRay, setIsXRay] = useState(false);
  const [isClipping, setIsClipping] = useState(false);
  const [navMode, setNavMode] = useState('orbit');
  const cameraManagerRef = useRef(null);
  const [selectedObject, setSelectedObject] = useState(null);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const selectedRoomRef = useRef(null);
  const [roomPickMode, setRoomPickModeState] = useState(false);
  const roomPickModeRef = useRef(false);
  const updateRoomPickMode = (enabled) => {
    const next = Boolean(enabled);
    roomPickModeRef.current = next;
    setRoomPickModeState(next);
    roomSelectionControllerRef.current?.setPickMode?.(next);
    return next;
  };
  const [selectedAssetId, setSelectedAssetId] = useState(null);
  const [selectedElements, setSelectedElements] = useState([]);
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const selectedElementsRef = useRef([]);
  const multiSelectModeRef = useRef(false);
  useEffect(() => { selectedElementsRef.current = selectedElements; }, [selectedElements]);
  useEffect(() => { multiSelectModeRef.current = multiSelectMode; }, [multiSelectMode]);

  useEffect(() => {
    const handleMultiSelectEscape = (event) => {
      if (event.key !== 'Escape' || !multiSelectModeRef.current) return;
      multiSelectModeRef.current = false;
      setMultiSelectMode(false);
    };

    window.addEventListener('keydown', handleMultiSelectEscape);
    return () => window.removeEventListener('keydown', handleMultiSelectEscape);
  }, []);

  const toggleMultiSelectMode = () => {
    const next = !multiSelectModeRef.current;
    multiSelectModeRef.current = next;
    setMultiSelectMode(next);
    return next;
  };
  const selectedAssetIdRef = useRef(null);
  const setSelectedAssetIdSafe = (id) => {
    selectedAssetIdRef.current = id ?? null;
    setSelectedAssetId(id ?? null);
  };
  const [placementMode, setPlacementMode] = useState(null);
  const placementModeRef = useRef(null);

  const stretchHandlesRef = useRef([]);
  const selectionCageRef = useRef(null);
  const hoveredStretchMeshRef = useRef(null);
  const stretchDragRef = useRef(null);
  const isStretchingRef = useRef(false);
  const stretchPersistCallbackRef = useRef(null);
  const stretchFaceAdjacencyRef = useRef(new Map());
  const revealedFaceKeyRef = useRef(null);
  const revealedHandlesRef = useRef([]);
  const activeResizeFaceKeyRef = useRef(null);
  const stretchAnimFramesRef = useRef(new Set());
  const hideTimeoutRef = useRef(null);
  const [isStretching, setIsStretching] = useState(false);
  const [activeStretchData, setActiveStretchData] = useState(null);
  const [transformMode, setTransformMode] = useState('move');
  const transformModeRef = useRef('move');
  const [resizeSubmode, setResizeSubmode] = useState('face');
  const resizeSubmodeRef = useRef('face');
  const buildStretchHandlesRef = useRef(null);
  const destroyStretchHandlesRef = useRef(null);
  
  const [isMeasuring, setIsMeasuring] = useState(false);
  const [measurementsList, setMeasurementsList] = useState([]); 
  const [measurementMode, setMeasurementMode] = useState('point');
  const measurementModeRef = useRef('point');
  const [orthogonalConstraint, setOrthogonalConstraint] = useState('horizontal');
  const orthogonalConstraintRef = useRef('horizontal');
  const pointMeasurementOriginRef = useRef(null);
  const pointMeasurementPreviewRef = useRef(null);
  const pointMeasurementPreviewIdRef = useRef(`hci_measurement_preview_${Math.random().toString(36).slice(2)}`);
  const [measurementHover, setMeasurementHover] = useState(null);
  const [measurementUnit, setMeasurementUnit] = useState('m');
  const measurementUnitRef = useRef('m');
  const [snappingEnabled, setSnappingEnabled] = useState(true);
  const snappingEnabledRef = useRef(true);
  const [axisBreakdownVisible, setAxisBreakdownVisible] = useState(false);
  const [measurementDisplayMode, setMeasurementDisplayMode] = useState('distance');

  useEffect(() => {
    snappingEnabledRef.current = snappingEnabled;
  }, [snappingEnabled]);

  useEffect(() => {
    measurementUnitRef.current = measurementUnit;
    applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnit);
  }, [measurementUnit]);

  const stretchCtx = {
    viewerRef, stretchHandlesRef, selectionCageRef, stretchFaceAdjacencyRef,
    revealedFaceKeyRef, revealedHandlesRef, stretchAnimFramesRef,
    hoveredStretchMeshRef, activeResizeFaceKeyRef, canvasRef
  };

  // One selection-visual contract for every editable asset model (GLB or
  // isolated/native IFC). Transform implementations remain separate; only the
  // presentation layer is shared. We deliberately do not use selected/
  // highlighted/xrayed emphasis on these objects because GLB emphasis shaders
  // can replace textured materials with a strong cyan fill. Instead we apply a
  // restrained, reversible visual treatment directly to the object entities.
  const editableSelectionVisualsRef = useRef(new Map());

  const getEditableModelObjects = (viewer, model) => {
    const objects = new Set();
    if (!viewer || !model) return objects;

    Object.values(viewer.scene?.objects || {}).forEach((object) => {
      if (object?.model === model) objects.add(object);
    });
    Object.values(model?.objects || {}).forEach((object) => objects.add(object));
    return objects;
  };

  const setEditableAssetSelectionVisual = (viewer, model, active) => {
    if (!viewer || !model) return;

    const modelObjects = getEditableModelObjects(viewer, model);
    const isGLBSceneModel = ['glb', 'gltf'].includes(String(
      model?._assetMeta?.assetFormat || model?._assetMeta?.fileType || model?._assetMeta?.file_type || ''
    ).toLowerCase());

    // Editable asset models must never participate in Xeokit's filled selection
    // emphasis. This also clears stale emphasis that may have been left behind
    // by a previous selection path.
    try { model.selected = false; } catch (_) {}
    try { model.highlighted = false; } catch (_) {}
    try { model.xrayed = false; } catch (_) {}

    if (active) {
      editableSelectionVisualsRef.current.set(model.id, model);

      modelObjects.forEach((object) => {
        if (!object) return;
        // Material-preview overlays are the visible replacement surfaces for
        // GLB meshes. Do not tint/fade/edge them as selection decoration, or
        // the user cannot judge the finish that was just applied.
        if (object._hciMaterialOverlay) return;

        if (!object._hciSelectionVisualBackup) {
          let colorize = null;
          try {
            const current = object.colorize;
            colorize = Array.isArray(current) ? [...current] : current ?? null;
          } catch (_) {}

          object._hciSelectionVisualBackup = {
            opacity: typeof object.opacity === 'number' ? object.opacity : 1,
            edges: typeof object.edges === 'boolean' ? object.edges : false,
            colorize,
          };
        }

        try { object.selected = false; } catch (_) {}
        try { object.highlighted = false; } catch (_) {}
        try { object.xrayed = false; } catch (_) {}

        if (isGLBSceneModel) {
          // Product furniture must retain its authored appearance while selected.
          // Forcing object.edges=true draws every qualifying mesh edge and turns
          // high-poly/UV furniture into a technical wireframe; lowering opacity
          // also makes textures look washed-out or unnaturally dark against the
          // viewport. The contextual toolbar + transform gizmo already indicate
          // selection, so leave GLB materials fully opaque and disable edges.
          const baseline = object._hciSelectionVisualBackup;
          try { object.opacity = Number.isFinite(baseline?.opacity) ? baseline.opacity : 1; } catch (_) {}
          try { object.edges = false; } catch (_) {}
          // GLB colorize is used for live solid-finish behavior; never tint it
          // from the selection state.
          return;
        }

        // Keep the existing technical selection treatment for IFC/native objects.
        try {
          const baseOpacity = object._hciSelectionVisualBackup.opacity;
          object.opacity = Math.max(0.64, Math.min(0.78, baseOpacity * 0.78));
        } catch (_) {}
        try { object.colorize = [0.88, 0.92, 0.96]; } catch (_) {}
        try { object.edges = true; } catch (_) {}
      });

      return;
    }

    modelObjects.forEach((object) => {
      if (!object) return;
      if (object._hciMaterialOverlay) return;

      try { object.selected = false; } catch (_) {}
      try { object.highlighted = false; } catch (_) {}
      try { object.xrayed = false; } catch (_) {}

      const backup = object._hciSelectionVisualBackup;
      if (backup) {
        const isGLBSceneModel = ['glb', 'gltf'].includes(String(
          model?._assetMeta?.assetFormat || model?._assetMeta?.fileType || model?._assetMeta?.file_type || ''
        ).toLowerCase());
        try { object.opacity = isGLBSceneModel ? (Number.isFinite(backup.opacity) ? backup.opacity : 1) : backup.opacity; } catch (_) {}
        // GLB product models should never acquire technical edge emphasis simply
        // because they were selected. Restore a clean render on deselection too.
        try { object.edges = isGLBSceneModel ? false : backup.edges; } catch (_) {}
        // Preserve GLB material colorize across deselection instead of restoring
        // an obsolete selection-time snapshot. IFC retains its established path.
        if (!isGLBSceneModel) {
          try { object.colorize = backup.colorize ?? null; } catch (_) {}
        }
        try { delete object._hciSelectionVisualBackup; } catch (_) {}
      } else if (['glb', 'gltf'].includes(String(
        model?._assetMeta?.assetFormat || model?._assetMeta?.fileType || model?._assetMeta?.file_type || ''
      ).toLowerCase())) {
        try { object.edges = false; } catch (_) {}
      }
    });

    editableSelectionVisualsRef.current.delete(model.id);
  };

  const clearEditableAssetSelectionVisuals = (viewer) => {
    if (!viewer) return;
    [...editableSelectionVisualsRef.current.values()].forEach((model) => {
      setEditableAssetSelectionVisual(viewer, model, false);
    });
    editableSelectionVisualsRef.current.clear();
  };

  const clearSelection = () => {
    selectedRoomRef.current = null;
    setSelectedRoom(null);
    roomSelectionControllerRef.current?.setSelectedRoom(null);
    const viewer = viewerRef.current;
    if (!viewer) return;

    // First restore any editable-asset visual overrides. This is what prevents
    // the previous GLB/isolated-IFC from remaining dark/translucent after the
    // user clicks another element.
    clearEditableAssetSelectionVisuals(viewer);

    // Clear Xeokit's own object emphasis registries as well as model-level
    // emphasis. Batch APIs keep Scene.selectedObjects/highlightedObjects in
    // sync with the Entity flags instead of relying on ad-hoc property writes.
    try {
      const selectedIds = [...(viewer.scene.selectedObjectIds || [])];
      if (selectedIds.length) viewer.scene.setObjectsSelected(selectedIds, false);
    } catch (_) {}
    try {
      const highlightedIds = [...(viewer.scene.highlightedObjectIds || [])];
      if (highlightedIds.length) viewer.scene.setObjectsHighlighted(highlightedIds, false);
    } catch (_) {}
    try {
      const xrayedIds = [...(viewer.scene.xrayedObjectIds || [])];
      if (xrayedIds.length) viewer.scene.setObjectsXRayed(xrayedIds, false);
    } catch (_) {}

    Object.values(viewer.scene.objects || {}).forEach((object) => {
      try { object.selected = false; } catch (_) {}
      try { object.highlighted = false; } catch (_) {}
      try { object.xrayed = false; } catch (_) {}
    });

    Object.values(viewer.scene.models || {}).forEach((model) => {
      if (!model) return;
      try { model.selected = false; } catch (_) {}
      try { model.highlighted = false; } catch (_) {}
      try { model.xrayed = false; } catch (_) {}
    });

    setSelectedElements([]);
    selectedElementsRef.current = [];
    setSelectedObject(null);
    setSelectedAssetIdSafe(null);

    // Clearing the selection also leaves multi-select mode. This gives the
    // user one predictable reset action (Clear / Esc / blank canvas click).
    setMultiSelectMode(false);
    multiSelectModeRef.current = false;

    destroyStretchHandlesRef.current?.(stretchCtx);

    transformModeRef.current = 'select';
    setTransformMode('select');
  };

  const measureOriginalProjectCenter = async () => {
    if (!activeProject?.jobId || !loadersRef.current.ifc) return null;
    const tempId = `__hci_original_reference_${Date.now()}`;
    try {
      const res = await fetch(`${API_BASE_URL}/jobs/${encodeURIComponent(activeProject.jobId)}/original.ifc?v=${Date.now()}`);
      if (!res.ok) return null;
      const buffer = await res.arrayBuffer();
      const model = loadersRef.current.ifc.load({
        id: tempId,
        ifc: new Uint8Array(buffer),
        edges: false,
        globalizeCoordinates: false,
      });
      return await new Promise((resolve) => {
        model.on('loaded', () => {
          const aabb = model.aabb;
          const center = aabb && aabb.length >= 6
            ? [(aabb[0] + aabb[3]) / 2, (aabb[1] + aabb[4]) / 2, (aabb[2] + aabb[5]) / 2]
            : null;
          try { model.destroy(); } catch (_) {}
          resolve(center);
        });
        model.on('error', () => {
          try { model.destroy(); } catch (_) {}
          resolve(null);
        });
      });
    } catch (error) {
      console.warn('[Calibration] Unable to inspect original IFC for legacy-state repair.', error);
      return null;
    }
  };


  const snapshotFurnitureMatrices = () => {
    const snapshot = {};
    const state = projectStateRef.current || {};
    (state.furniture || []).forEach(item => {
      // Runtime matrices are persisted only for native-isolated IFCs. GLB
      // catalogue assets use normalized pivot + semantic position/rotation/
      // scale, even when the live resize gizmo temporarily writes model.matrix.
      if (item?.isNativeIsolation !== true && !item?.nativeSourceId) return;
      const model = item?.instanceId ? viewerRef.current?.scene?.models?.[item.instanceId] : null;
      if (model?.matrix && model.matrix.length === 16) snapshot[item.instanceId] = Array.from(model.matrix);
    });
    return snapshot;
  };

  const nativeEntityHistoryContext = { viewerRef, currentModelRef, nativeEntityRefsRef };
  const rememberNativeEntity = (entityId) => rememberNativeEntityRef(nativeEntityHistoryContext, entityId);
  const setNativeEntityVisibleForEdit = (entityId, visible) => (
    setNativeEntityVisible(nativeEntityHistoryContext, entityId, visible)
  );
  const restoreNativeEntityVisibilityFromState = (state) => (
    reconcileNativeEntityVisibility(nativeEntityHistoryContext, state)
  );


  const restoreProjectStateToScene = (stateOverride) => {
    if (!viewerRef.current || !currentModelRef.current) return Promise.resolve([]);
    const state = stateOverride || projectStateRef.current;
    if (!state) return Promise.resolve([]);

    const restoreEnd = perfTimer('BIM_ENGINE', 'restore persisted project state', {
      jobId,
      mainModelId: currentModelRef.current?.id || null,
      materials: Object.keys(state.materials || {}).length,
      furniture: Array.isArray(state.furniture) ? state.furniture.length : 0,
      structuralEdits: Object.keys(state.structural_edits || {}).length,
    });

    // Hydrate the cumulative scene calibration from persisted project state.
    // This is display/scene metadata only; furniture.scale is already stored in
    // the current scene frame and must NOT be multiplied by this value on restore.
    const persistedScale = state.scene_calibration?.scaleFactor;
    if (persistedScale &&
        Number.isFinite(persistedScale.x) && Number.isFinite(persistedScale.y) && Number.isFinite(persistedScale.z) &&
        persistedScale.x > 0 && persistedScale.y > 0 && persistedScale.z > 0) {
      globalScaleFactorRef.current = {
        x: persistedScale.x,
        y: persistedScale.y,
        z: persistedScale.z,
      };
      setSceneScaleFactor({ ...globalScaleFactorRef.current });
    }

    const legacyState = !state.scene_calibration?.migratedToFrameScale
      && (state.furniture || []).some(item => Array.isArray(item.calibrationSourceScale))
      && (() => {
        const s = state.scene_calibration?.scaleFactor;
        return s && [s.x, s.y, s.z].every(Number.isFinite) && [s.x, s.y, s.z].some(v => Math.abs(v - 1) > 1e-9);
      })();

    if (legacyState && !legacyCalibrationRepairInFlightRef.current) {
      legacyCalibrationRepairInFlightRef.current = true;
      const currentCenter = currentModelRef.current?.aabb;
      const newCenter = currentCenter && currentCenter.length >= 6
        ? [(currentCenter[0] + currentCenter[3]) / 2, (currentCenter[1] + currentCenter[4]) / 2, (currentCenter[2] + currentCenter[5]) / 2]
        : null;
      measureOriginalProjectCenter().then(oldCenter => {
        if (oldCenter && newCenter && repairLegacyCalibrationState) {
          return repairLegacyCalibrationState(oldCenter, newCenter);
        }
        return null;
      }).finally(() => {
        legacyCalibrationRepairInFlightRef.current = false;
      });
      return Promise.resolve([]);
    }

    // Reconcile visual materials against the full persisted snapshot. Merely
    // applying entries that still exist leaves stale overrides visible after
    // undoing the first application. Hidden/deleted native walls keep their
    // material in project state for undo, but their viewport overlay is removed
    // until visibility is restored.
    const sceneMaterialDefinitions = Object.fromEntries(
      Object.entries(state.materials || {}).filter(([targetId]) => (
        state.structural_edits?.[targetId]?.visible !== false
        // A hidden original wall can have a visible door/window-cut isolation.
        // Keep its saved material in reconciliation so the finish is restored
        // to that live preview instead of being discarded with the source.
        || Boolean(resolveVisibleNativeIsolationSceneTarget(viewerRef.current?.scene?.models, targetId))
      ))
    );
    reconcileMaterialDefinitionsToScene(viewerRef.current, sceneMaterialDefinitions);

    // Reconstruct the exact model matrix after an asset/isolation finishes loading.
  // Resize writes model.matrix directly (the authoritative Xeokit transform).
  // SceneModel.matrix overrides position/rotation/scale setters, so restoring only
  // item.scale would not reliably restore the persisted resize.
  const applyPersistedModelMatrix = (model, item) => {
    if (!model || !item) return;

    // GLB assets are restored by the normalized pivot-aware loader contract.
    if (isGLBModel(model) || item.fileType === 'glb' || item.file_type === 'glb') return;
    if (!item.isNativeIsolation) return;

    // Native-isolated IFCs now persist the exact runtime matrix produced by the
    // rotation/transform controller. Prefer that matrix so reload/undo reproduces
    // the visual transform exactly. Older records without a matrix fall back to
    // the semantic TRS reconstruction for backwards compatibility.
    if (Array.isArray(item.matrix) && item.matrix.length === 16) {
      try { model.matrix = Array.from(item.matrix, Number); } catch (_) {}
      return;
    }

    const position = Array.isArray(item.position) && item.position.length === 3
      ? [...item.position]
      : [0, 0, 0];
    const rotation = Array.isArray(item.rotation) && item.rotation.length === 3
      ? item.rotation
      : [0, 0, 0];
    const scale = Array.isArray(item.scale) && item.scale.length === 3
      ? item.scale
      : [1, 1, 1];

    const ry = (rotation[1] || 0) * Math.PI / 180;
    const c = Math.cos(ry);
    const s = Math.sin(ry);

    model.matrix = [
      scale[0] * c, 0, -scale[0] * s, 0,
      0, scale[1], 0, 0,
      scale[2] * s, 0, scale[2] * c, 0,
      position[0], position[1], position[2], 1,
    ];
  };

  const applyPersistedMaterialToModel = (model, item, state) => {
    if (!model || !state?.materials) return;
    const material = state.materials[item.instanceId] || state.materials[item.nativeSourceId];
    if (!material) return;
    void applyMaterialDefinitionToSceneTarget(viewerRef.current, model.id, material);
  };

  // Reconcile an already-loaded furniture model from project state. Undo/redo
  // changes projectState without necessarily destroying/recreating the model,
  // so an existing SceneModel must be updated in-place as well.
  const applyFurnitureStateToExistingModel = (model, item) => {
    if (!model || !item) return;

    const isLightFixture = item.isLightFixture === true || item.assetCategory === 'lighting';
    if (isLightFixture) {
      model._assetMeta = {
        ...(model._assetMeta || {}),
        isLightFixture: true,
        assetCategory: 'lighting',
        lightEnabled: item.lightEnabled === true,
        lightIntensity: item.lightIntensity ?? 0.30,
        lightTemperature: item.lightTemperature ?? 4000,
      };
      lightFixtureControllerRef.current?.setSettings(model, {
        intensity: item.lightIntensity ?? 0.30,
        temperature: item.lightTemperature ?? 4000,
      });
      lightFixtureControllerRef.current?.setEnabled(model, item.lightEnabled === true);
    }

    if (item.wallHost) {
      model._assetMeta = {
        ...(model._assetMeta || {}),
        wallHost: item.wallHost,
        wallPlacementKind: item.wallPlacementKind || 'surface',
        isWallArt: item.isWallArt === true || item.assetCategory === 'wall-art',
        wallArtDimensions: item.wallArtDimensions || null,
        ...(item.windowHostWallId ? { windowHostWallId: item.windowHostWallId, windowDimensions: item.windowDimensions || null } : {}),
      };
    }

    if (item.surfaceHost) {
      model._assetMeta = {
        ...(model._assetMeta || {}),
        surfaceHost: item.surfaceHost,
        mountingSurface: item.mountingSurface || 'ceiling',
        mountingType: item.mountingType || 'surface',
        ceilingMountAxis: item.surfaceHost.mountingAxis || item.ceilingMountAxis || '+Y',
        ceilingLengthAxis: item.surfaceHost.lengthAxis || item.ceilingLengthAxis || '+X',
      };
    }

    const isNativeIsolation = !!item.isNativeIsolation;
    const transformKey = assetTransformSignature(item);

    // Scene reconciliation runs after many unrelated project edits (for example,
    // deleting a different IFC object). Do not reapply an unchanged transform:
    // doing so can turn the world-space AABB target back into a model-origin offset
    // on matrix-authored IFCs, making a hosted door jump between two locations.
    if (model._assetMeta?.lastAppliedTransformKey === transformKey) return;

    const fileType = String(item.fileType || item.file_type || '').toLowerCase();
    const isGLB = isGLBModel(model) || fileType === 'glb' || fileType === 'gltf';
    const position = Array.isArray(item.position) && item.position.length === 3
      ? [...item.position]
      : [0, 0, 0];
    const rotation = Array.isArray(item.rotation) && item.rotation.length === 3
      ? [...item.rotation]
      : [0, 0, 0];
    const scale = Array.isArray(item.scale) && item.scale.length === 3
      ? [...item.scale]
      : [1, 1, 1];

    if (isGLB) {
      applyGLBPlacementTransform(model, position, rotation, scale);
      markAssetTransformApplied(model, item);
      return;
    }

    if (item.isNativeIsolation) {
      // Native isolation keeps its established matrix-based representation.
      applyPersistedModelMatrix(model, item);
      markAssetTransformApplied(model, item);
      return;
    }

    // Placed IFC assets use the proven TRS contract. The saved `position` is a
    // semantic target (floor/contact center), not the internal IFC model origin.
    // First apply rotation/scale, then derive the local target offset from the
    // current AABB relative to model.position so undo/redo does not teleport the
    // asset by applying an already-translated AABB as though it were local space.
    try { model.rotation = rotation; } catch (_) {}
    try { model.scale = scale; } catch (_) {}

    const currentPos = Array.isArray(model.position) ? [...model.position] : [0, 0, 0];
    const aabb = model.aabb;
    if (aabb && aabb.length >= 6) {
      const localCenterX = ((aabb[0] + aabb[3]) / 2) - currentPos[0];
      const localBottomY = aabb[1] - currentPos[1];
      const localCenterZ = ((aabb[2] + aabb[5]) / 2) - currentPos[2];
      model.position = [
        position[0] - localCenterX,
        position[1] - localBottomY,
        position[2] - localCenterZ,
      ];
    } else {
      model.position = position;
    }

    markAssetTransformApplied(model, item);
  };


    // Reconcile direct native references before isolated models are reconciled.
    // A cut-wall IFC repeats the host wall's GlobalId; once loaded it may shadow
    // the original in scene.objects. Direct references make undo/redo independent
    // of that id-indexed lookup and restore the original wall even after shadowing.
    restoreNativeEntityVisibilityFromState(state);

  // Restore native IFC edits FIRST, before loading any isolated IFC assets.
    //
    // An isolated IFC contains the same GlobalId as its native source. If the
    // isolated model is loaded first, xeokit may replace/override the object
    // accessible from scene.objects[entityId], making it impossible to reliably
    // hide the original native geometry. That was the exact reload regression:
    // the editable/stretched isolation existed, but the original wall remained
    // visible underneath it.
    //
    // The original main IFC is guaranteed to be available here because this
    // function is only called from the main model's `loaded` callback.
    if (state.structural_edits) {
      Object.entries(state.structural_edits).forEach(([entityId, edit]) => {
        const remembered = nativeEntityRefsRef.current.get(entityId);
        const entity = remembered?.model === currentModelRef.current && remembered.entity?.destroyed !== true
          ? remembered.entity
          : (currentModelRef.current
            ? Object.values(viewerRef.current.scene.objects || {})
                .find(object => object?.id === entityId && object.model === currentModelRef.current)
            : null);
        if (entity && remembered?.model !== currentModelRef.current) rememberNativeEntity(entityId);

        if (!entity) {
          console.warn('[NativeEdit][RESTORE] Original native entity not found in main model:', {
            entityId,
            mainModelId: currentModelRef.current?.id || null,
          });
          return;
        }

        if (edit.scale) {
          try { entity.scale = edit.scale; } catch (error) {
            console.warn('[NativeEdit][RESTORE] Ignoring unsupported native scale:', entityId, error);
          }
        }

        if (edit.visible === false) {
          try {
            entity.visible = false;
            console.info('[NativeEdit][RESTORE] Hid original native entity before isolation load:', {
              entityId,
              mainModelId: currentModelRef.current?.id || null,
            });
          } catch (error) {
            console.warn('[NativeEdit][RESTORE] Failed to hide original native entity:', entityId, error);
          }
        }
      });
    }

    // Ceiling visibility is a project-level presentation choice. Reapply it
    // after native IFC visibility edits so the persisted ceiling state wins.
    const hiddenCeilingIds = new Set(
      Array.isArray(state.ceiling_hidden_entity_ids) ? state.ceiling_hidden_entity_ids.map(String) : []
    );
    if (hiddenCeilingIds.size) {
      findCeilingEntities(viewerRef.current, currentModelRef.current).forEach((entity) => {
        if (hiddenCeilingIds.has(String(entity.id))) {
          try { entity.visible = false; } catch (_) {}
        }
      });
    }

    // Reconcile separately loaded editable assets. Existing SceneModels must be
    // updated in place for undo/redo; they must not simply be skipped because
    // the model already exists. Models that no longer belong to projectState are
    // destroyed so undoing a placement/delete removes the visual counterpart.
    const furnitureItems = Array.isArray(state.furniture) ? state.furniture : [];
    const furnitureById = new Map(
      furnitureItems
        .filter(item => item?.instanceId)
        .map(item => [item.instanceId, item])
    );

    Object.values(viewerRef.current.scene.models || {}).forEach(model => {
      if (!model || model === currentModelRef.current) return;

      const instanceId = model._assetMeta?.instanceId || model.id;
      const isManagedAsset = Boolean(model._assetMeta?.instanceId) || furnitureById.has(model.id);
      if (!isManagedAsset) return;

      const desiredItem = furnitureById.get(instanceId);
      if (desiredItem) {
        // Live placement inserts the SceneModel into scene.models before its GLB
        // meshes/AABB are ready. Do not apply the semantic target using an
        // origin fallback here: that moves the model before AssetManager captures
        // its runtime bounds, causing only the first (not reloaded) hosted window
        // to inherit a bad pivot. AssetManager applies the initial transform and
        // the next committed project-state pass handles any subsequent edits.
        if (isAssetTransformPending(model)) return;
        applyFurnitureStateToExistingModel(model, desiredItem);
        applyPersistedMaterialToModel(model, desiredItem, state);
        return;
      }

      // A native-isolation model is created slightly before adoptIsolatedAsset
      // inserts its furniture entry into state. Keep it alive while its source
      // native element is still marked hidden; destroy it when undo restores the
      // native element and removes the isolation record.
      if (model._assetMeta?.isNativeIsolation) {
        const sourceId = model._assetMeta?.nativeSourceId;
        const sourceEdit = sourceId ? state.structural_edits?.[sourceId] : null;
        if (sourceEdit?.visible === false) return;
      }

      try { model.destroy(); } catch (_) {}
    });

    const restorePromises = [];
    if (state.furniture) {
      furnitureItems.forEach(item => {
      if (!item?.instanceId || !item?.src) return;

      if (viewerRef.current.scene.models[item.instanceId]) return;
      if (loadingModelsRef.current.has(item.instanceId)) return;

        loadingModelsRef.current.add(item.instanceId);

        const isNativeIsolation = !!item.isNativeIsolation;
        const isGLBAsset = ['glb', 'gltf'].includes(String(item.fileType || item.file_type || '').toLowerCase());
        const hasGLBNormalization = item?.glbNormalization?.version === GLB_TRANSFORM_VERSION &&
          Array.isArray(item?.glbNormalization?.pivotLocal) &&
          item.glbNormalization.pivotLocal.length === 3;

        // GLB assets use the semantic normalized pivot target. Legacy GLBs with
        // a persisted matrix are migrated from that exact matrix by AssetManager.
        // Native-isolated IFCs retain the existing matrix/position restoration path.
        // Legacy GLBs may still need their matrix migrated by AssetManager.
        // For IFCs, only native-isolated geometry has an authoritative runtime
        // matrix; catalogue IFC furniture/doors restore from semantic target TRS.
        const hasPersistedMatrix = Array.isArray(item.matrix) && item.matrix.length === 16;
        const hasPersistedNativeIFCMatrix = isNativeIsolation && hasPersistedMatrix;
        const targetPosition = isGLBAsset
          ? (hasGLBNormalization || !hasPersistedMatrix
            ? (Array.isArray(item.position) ? [...item.position] : [0, 0, 0])
            : null)
          : (isNativeIsolation ? null : (Array.isArray(item.position) ? [...item.position] : [0, 0, 0]));

        const assetRestoreEnd = perfTimer('BIM_ENGINE', `restore asset ${item.instanceId}`, {
          jobId,
          instanceId: item.instanceId,
          src: item.src,
          fileType: item.fileType || item.file_type || null,
        });
        const restorePromise = loadIFCAssetIntoScene(
          loadersRef,
          globalScaleFactorRef,
          item.instanceId,
          item.src,
          targetPosition,
          item.rotation || [0, 0, 0],
          {
            fileType: item.fileType || item.file_type,
            scale: item.scale || [1, 1, 1],
            fitDimensions: item.fitDimensions || null,
            nativeReplacement: item.nativeReplacement || null,
            nativeSourceId: item.nativeSourceId || item.id || null,
            isNativeIsolation,
            onIFCLoaded: isNativeIsolation ? registerNativeIsolationMaterialSource : undefined,
            doorHostWallId: item.doorHostWallId || null,
            windowHostWallId: item.windowHostWallId || null,
            windowDimensions: item.windowDimensions || null,
            wallPlacementKind: item.wallPlacementKind || null,
            wallHost: item.wallHost || null,
            surfaceHost: item.surfaceHost || null,
            mountingSurface: item.mountingSurface || null,
            mountingType: item.mountingType || null,
            ceilingMountAxis: item.ceilingMountAxis || null,
            ceilingLengthAxis: item.ceilingLengthAxis || null,
            pivotMode: (item.wallHost?.anchorMode === 'center' || item.surfaceHost?.anchorMode === 'center') ? 'center' : (item.pivotMode || null),
            assetCategory: item.assetCategory || null,
            isWallArt: item.isWallArt === true || item.assetCategory === 'wall-art',
            wallArtDimensions: item.wallArtDimensions || null,
            isLightFixture: item.isLightFixture === true || item.assetCategory === 'lighting',
            lightEnabled: item.lightEnabled === true,
            persistedMatrix: (isGLBAsset || hasPersistedNativeIFCMatrix) && hasPersistedMatrix ? item.matrix : null,
            glbNormalization: isGLBAsset ? item.glbNormalization : null,
            onLoaded: (model) => {
              // A restore can finish after undo/redo or another edit has changed
              // the same item's transform. Never apply the stale item captured
              // when loading began; use the latest committed state instead.
              const latestState = projectStateRef.current || state;
              const latestItem = (latestState.furniture || [])
                .find(currentItem => currentItem?.instanceId === item.instanceId);
              if (!latestItem) {
                try { model.destroy(); } catch (_) {}
                return;
              }

              const sameTransformAsLoadSnapshot = (
                assetTransformSignature(latestItem) === assetTransformSignature(item)
              );
              // AssetManager has already applied the state used to start this load:
              // TRS + semantic target for catalogue assets/doors, GLB normalization
              // for GLBs, and the saved matrix for native-isolated IFCs that have one.
              // Re-running the AABB-based reconciler with the identical state is
              // redundant and can shift a hosted IFC door to its alternate position.
              const loaderAppliedPersistedTransform = !isNativeIsolation || hasPersistedNativeIFCMatrix;
              if (sameTransformAsLoadSnapshot && loaderAppliedPersistedTransform) {
                markAssetTransformApplied(model, latestItem);
              } else {
                // State changed while the asynchronous load was in flight, or this is
                // a legacy native isolation without a persisted matrix. Reconcile the
                // current state exactly once.
                applyFurnitureStateToExistingModel(model, latestItem);
              }
              applyPersistedMaterialToModel(model, latestItem, latestState);
            },
          }
        ).then((model) => {
          loadingModelsRef.current.delete(item.instanceId);
          if (!model) throw new Error('Asset restore returned no model.');
          assetRestoreEnd({ loaded: true, modelId: model.id });
          return model;
        }).catch(error => {
          loadingModelsRef.current.delete(item.instanceId);
          assetRestoreEnd({ loaded: false, error: error?.message || String(error) });
          console.error('[BIM Engine] Failed to restore asset:', item.instanceId, error);
          throw error;
        });

        restorePromises.push({ instanceId: item.instanceId, promise: restorePromise });
      });
    }

    return Promise.allSettled(restorePromises.map((entry) => entry.promise))
      .then((results) => {
        const models = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
        const failures = results
          .map((result, index) => result.status === 'rejected'
            ? { instanceId: restorePromises[index]?.instanceId || null, error: result.reason?.message || String(result.reason) }
            : null)
          .filter(Boolean);
        restoreEnd({
          restoredModels: models.length,
          failedModels: failures.length,
          failures,
          sceneModels: Object.keys(viewerRef.current?.scene?.models || {}).length,
        });
        if (failures.length) {
          console.error('[BIM Engine] Some saved furniture could not be restored; saved state was retained for retry:', failures);
          try {
            window.dispatchEvent(new CustomEvent('hci:assets-restore-warning', {
              detail: { jobId, failures },
            }));
          } catch (_) {}
        }
        return models;
      });
  };

  // Strictly controlled effect: Never process the state until the scene finishes loading completely.
  // This physically prevents race conditions where the state load finishes slightly before the 
  // geometry finishes being instantiated into `viewerRef.current.scene.objects`.
  useEffect(() => {
    if (isModelLoadedRef.current && (!projectStateHydratedRef || projectStateHydratedRef.current)) {
      perfLog('BIM_ENGINE', 'projectState changed after model load; restoring scene', {
        jobId,
        furniture: Array.isArray(projectState?.furniture) ? projectState.furniture.length : 0,
        materials: Object.keys(projectState?.materials || {}).length,
      });
      // Ceiling geometry is independent of catalogue furniture restoration.
      // Sync it immediately, rather than hiding it behind potentially slow GLB loads.
      const ceilingsNow = projectState?.ceilingDesigns || projectState?.ceilings || [];
      roomCeilingControllerRef.current?.sync(ceilingsNow, roomRegistryRef.current).catch((error) => {
        console.error('[BIM Engine] Could not sync room ceilings before furniture restore:', error);
      });
      // Sketch geometry is a separate authored scene layer; reconcile it immediately
      // on document edits instead of waiting for catalogue furniture restoration.
      const sketchResult = sketchGeometryControllerRef.current?.sync(projectState?.sketchDocument);
      if (sketchResult?.errors?.length) {
        console.warn('[BIM Engine] Some manually authored sketch rooms could not be generated:', sketchResult.errors);
      }
      restoreProjectStateToScene(projectState).then(() => {
        const latestState = projectStateRef.current || projectState;
        roomCeilingControllerRef.current?.sync(latestState?.ceilingDesigns || latestState?.ceilings || [], roomRegistryRef.current).catch((error) => {
          console.error('[BIM Engine] Could not sync room ceilings after furniture restore:', error);
        });
      }).catch(error => {
        console.error('[BIM Engine] Failed to restore persisted project state:', error);
      });
    }
  }, [projectState]);

  useEffect(() => { placementModeRef.current = placementMode; }, [placementMode]);
  useEffect(() => { transformModeRef.current = transformMode; }, [transformMode]);

  const configureTransformHandles = (mode) => {
    const baseMode = mode === 'stretch' ? 'stretch' : mode;
    const activeResizeType =
      resizeSubmodeRef.current === 'edge' ? 'edge' :
      resizeSubmodeRef.current === 'corner' ? 'corner' :
      'face';

    // Always start from a fully hidden state. This prevents stale gizmos from
    // surviving a mode switch and makes the active tool the single source of
    // truth for what is visible/pickable.
    stretchHandlesRef.current.forEach(mesh => {
      if (!mesh?._stretchMeta) return;
      mesh.visible = false;
      mesh.pickable = false;
    });

    stretchHandlesRef.current.forEach(mesh => {
      const meta = mesh._stretchMeta;
      if (!meta) return;

      let active = false;
      if (meta.transformMode === 'move' && baseMode === 'move') active = true;
      if (meta.transformMode === 'rotate' && baseMode === 'rotate') active = true;
      if (meta.transformMode === 'stretch' && baseMode === 'stretch') {
        // Resize is explicit: Face = 1 axis, Edge = 2 axes, Corner = 3 axes.
        // Only the selected family is visible/pickable; no hover-based disclosure.
        active = meta.type === activeResizeType;
      }

      if (active) {
        mesh.visible = true;
        mesh.pickable = true;
      }
    });

    if (selectionCageRef.current) {
      selectionCageRef.current.visible = baseMode === 'stretch';
    }
  };

  useEffect(() => {
    configureTransformHandles(transformMode);
  }, [transformMode]);

  // Keep asset gizmo activation deterministic. Selection and toolbar clicks can
  // happen in the same React tick, so do not rely on the render cycle to create
  // or reveal handles. This helper only manages gizmo lifecycle/visibility; it
  // does not change any GLB/IFC transform math.
  const ensureSelectedAssetGizmos = (mode = 'move') => {
    const viewer = viewerRef.current;
    const selectedId = selectedAssetIdRef.current;
    if (!viewer || !selectedId || mode === 'select') return false;

    const model = viewer.scene.models?.[selectedId];
    if (!model) return false;

    if (model?._assetMeta?.windowHostWallId) {
      stretchHandlesRef.current
        .filter((mesh) => mesh?._stretchMeta?.targetId === selectedId)
        .forEach((mesh) => {
          try { mesh.visible = false; mesh.pickable = false; } catch (_) {}
        });
      if (selectionCageRef.current) selectionCageRef.current.visible = false;
      return false;
    }

    if (!stretchHandlesRef.current.some((mesh) => mesh?._stretchMeta?.targetId === selectedId)) {
      buildStretchHandlesRef.current?.(stretchCtx, selectedId, true);
    }

    if (!stretchHandlesRef.current.some((mesh) => mesh?._stretchMeta?.targetId === selectedId)) {
      return false;
    }

    transformModeRef.current = mode;
    configureTransformHandles(mode);
    return true;
  };

  const destroyPointMeasurementPreview = () => {
    const plugin = measurementsPluginRef.current;
    const preview = pointMeasurementPreviewRef.current;
    if (plugin && preview?.id) {
      try { plugin.destroyMeasurement(preview.id); } catch (e) {}
    }
    pointMeasurementPreviewRef.current = null;
    pointMeasurementOriginRef.current = null;
    setMeasurementHover(null);
  };

  const setMeasurementInteractionMode = (nextMode) => {
    const safeMode = MEASUREMENT_MODES[nextMode] ? nextMode : 'point';
    measurementModeRef.current = safeMode;
    setMeasurementMode(safeMode);
    destroyPointMeasurementPreview();

    if (!isMeasuringRef.current) return;

    const viewer = viewerRef.current;
    const control = measurementControlRef.current;

    try { control?.reset?.(); } catch (e) {}

    if (safeMode === 'point' || safeMode === 'orthogonal') {
      try { control?.deactivate(); } catch (e) {}
      if (viewer?.cameraControl) viewer.cameraControl.active = false;
      setMeasurementPhase('ready');
      return;
    }

    if (viewer?.cameraControl) viewer.cameraControl.active = true;
    control?.activate();
    setMeasurementPhase(control?.currentMeasurement ? 'selecting-target' : 'ready');
  };

  const setOrthogonalMeasurementConstraint = (nextConstraint) => {
    const safeConstraint = ORTHOGONAL_CONSTRAINTS[nextConstraint] ? nextConstraint : 'horizontal';
    orthogonalConstraintRef.current = safeConstraint;
    setOrthogonalConstraint(safeConstraint);
    destroyPointMeasurementPreview();
    if (isMeasuringRef.current && measurementModeRef.current === 'orthogonal') {
      setMeasurementPhase('ready');
    }
  };

  useEffect(() => {
    isMeasuringRef.current = isMeasuring;

    const control = measurementControlRef.current;
    const viewer = viewerRef.current;

    if (!isMeasuring) {
      destroyPointMeasurementPreview();
      try { control?.deactivate(); } catch (e) {}
      if (viewer?.cameraControl) viewer.cameraControl.active = true;
      setMeasurementPhase('idle');
      return;
    }

    if (measurementModeRef.current === 'point' || measurementModeRef.current === 'orthogonal') {
      try { control?.deactivate(); } catch (e) {}
      if (viewer?.cameraControl) viewer.cameraControl.active = false;
      setMeasurementPhase('ready');
    } else {
      if (viewer?.cameraControl) viewer.cameraControl.active = true;
      control?.activate();
      setMeasurementPhase(control?.currentMeasurement ? 'selecting-target' : 'ready');
    }
  }, [isMeasuring]);

  const constrainOrthogonalPoint = (origin, target, constraint) => {
    if (constraint === 'vertical') {
      return [origin[0], target[1], origin[2]];
    }
    return [target[0], origin[1], target[2]];
  };

  useEffect(() => {
    if (!isMeasuring || !canvasRef.current) return undefined;

    const canvas = canvasRef.current;

    const handlePointMove = (event) => {
      if (!viewerRef.current?.scene?.models) return;
      const activeMode = measurementModeRef.current;
      if (activeMode !== 'point' && activeMode !== 'orthogonal') return;

      const point = pickMeasurementReference(
        viewerRef.current,
        [event.offsetX, event.offsetY],
        snappingEnabledRef.current,
      );

      if (!point) {
        setMeasurementHover(null);
        const preview = pointMeasurementPreviewRef.current;
        if (preview) preview.targetVisible = false;
        return;
      }

      setMeasurementHover({
        x: point.canvasPos[0],
        y: point.canvasPos[1],
        snapType: point.snapType,
        snapped: point.snapped,
      });

      const preview = pointMeasurementPreviewRef.current;
      if (preview) {
        const origin = pointMeasurementOriginRef.current;
        let displayTarget = point;
        if (activeMode === 'orthogonal' && origin) {
          displayTarget = { ...point, worldPos: constrainOrthogonalPoint(origin.worldPos, point.worldPos, orthogonalConstraintRef.current) };
        }
        preview.target.entity = displayTarget.entity;
        preview.target.worldPos = displayTarget.worldPos;
        preview.targetVisible = true;
      }
    };

    const handlePointDown = (event) => {
      if (!viewerRef.current?.scene?.models) return;
      const activeMode = measurementModeRef.current;
      if ((activeMode !== 'point' && activeMode !== 'orthogonal') || event.button !== 0) return;

      event.preventDefault();
      event.stopImmediatePropagation();

      const point = pickMeasurementReference(
        viewerRef.current,
        [event.offsetX, event.offsetY],
        snappingEnabledRef.current,
      );
      if (!point?.entity) return;

      const origin = pointMeasurementOriginRef.current;

      if (!origin) {
        pointMeasurementOriginRef.current = point;
        const preview = createProgrammaticDistanceMeasurement(
          measurementsPluginRef,
          point,
          point,
          {
            id: pointMeasurementPreviewIdRef.current,
            axisVisible: false,
            visible: true,
            wireVisible: true,
            kind: activeMode === 'orthogonal' ? 'orthogonal' : 'point',
            constraint: activeMode === 'orthogonal' ? orthogonalConstraintRef.current : null,
          },
        );

        if (preview) {
          preview.target.entity = point.entity;
          preview.target.worldPos = point.worldPos;
          preview.targetVisible = true;
          preview.labelStringFormat = (len) => formatLength(len, measurementUnitRef.current);
          pointMeasurementPreviewRef.current = preview;
        }

        setMeasurementPhase('selecting-target');
        return;
      }

      const finalTarget = activeMode === 'orthogonal'
        ? { ...point, worldPos: constrainOrthogonalPoint(origin.worldPos, point.worldPos, orthogonalConstraintRef.current) }
        : point;

      const dx = finalTarget.worldPos[0] - origin.worldPos[0];
      const dy = finalTarget.worldPos[1] - origin.worldPos[1];
      const dz = finalTarget.worldPos[2] - origin.worldPos[2];
      if (Math.hypot(dx, dy, dz) < 1e-6) return;

      const previewId = pointMeasurementPreviewRef.current?.id;
      if (previewId) {
        try { measurementsPluginRef.current?.destroyMeasurement(previewId); } catch (e) {}
      }

      const finalMeasurement = createProgrammaticDistanceMeasurement(
        measurementsPluginRef,
        origin,
        finalTarget,
        {
          axisVisible: false,
          visible: true,
          wireVisible: true,
          kind: activeMode === 'orthogonal' ? 'orthogonal' : 'point',
          constraint: activeMode === 'orthogonal' ? orthogonalConstraintRef.current : null,
        },
      );

      if (finalMeasurement) {
        finalMeasurement.labelStringFormat = (len) => formatLength(len, measurementUnitRef.current);
      }

      pointMeasurementPreviewRef.current = null;
      pointMeasurementOriginRef.current = null;
      setMeasurementPhase('ready');
      setMeasurementHover(null);
      applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnitRef.current);
      syncMeasurementsList(measurementsPluginRef, setMeasurementsList);
    };

    canvas.addEventListener('mousemove', handlePointMove);
    canvas.addEventListener('mousedown', handlePointDown, { capture: true });

    return () => {
      canvas.removeEventListener('mousemove', handlePointMove);
      canvas.removeEventListener('mousedown', handlePointDown, { capture: true });
      setMeasurementHover(null);
    };
  }, [isMeasuring]);

  // Escape cancels only the unfinished measurement and keeps Measure active.
  useEffect(() => {
    if (!isMeasuring) return undefined;

    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      if ((measurementModeRef.current === 'point' || measurementModeRef.current === 'orthogonal') && pointMeasurementOriginRef.current) {
        event.preventDefault();
        destroyPointMeasurementPreview();
        setMeasurementPhase('ready');
        return;
      }

      const control = measurementControlRef.current;
      if (!control?.active || !control.currentMeasurement) return;
      event.preventDefault();
      cancelActiveMeasurement(measurementControlRef);
      setMeasurementPhase('ready');
      applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnitRef.current);
      syncMeasurementsList(measurementsPluginRef, setMeasurementsList);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMeasuring]);

  useEffect(() => {
    if (!canvasRef.current) return;

    // Keep asynchronous cube-map uploads tied to the active Viewer instance.
    // React StrictMode replays mount effects in development; the first Viewer
    // can be destroyed before its Image onload callbacks complete.
    let studioLighting = null;
    let studioLightingFrame = 0;
    let hybridGLBRenderer = null;

    // Runtime renderer state must be reset for every Viewer lifecycle. In
    // React StrictMode, the previous Viewer is destroyed before the next one
    // is initialized; never let a stale renderer flag affect a new GLB load.
    setThreeGLBFurnitureRendererRuntimeActive(false);

    const viewer = new Viewer({
      canvasElement: canvasRef.current,
      transparent: true,
      antialias: true,
    });

    // GLB base-color maps are decoded from sRGB to linear for PBR lighting.
    // Enable the matching display conversion after Viewer construction; xeokit
    // 2.6.114 does not forward a gammaOutput option through Viewer config.
    // Keep this global output conversion separate from the scene illumination.
    const gammaOutputEnabled = import.meta.env.VITE_XEOKIT_GAMMA_OUTPUT !== 'false';
    const colorOutput = configureXeokitColorOutput(viewer.scene, {
      enabled: gammaOutputEnabled,
      gammaFactor: 2.2,
    });
    console.info('[BIM Engine] Xeokit color output configured:', colorOutput);

    // Optional hybrid GLB path: Xeokit remains responsible for BIM geometry,
    // picking and IFC depth, while Three.js renders authored GLB PBR materials
    // with the same GLTFLoader + LightingDirector pipeline as HCI Presentation.
    // This stays opt-in until the local Xeokit skip-textures patch and browser
    // compositing checks have been verified.
    if (isThreeGLBFurnitureRendererRequested()) {
      try {
        hybridGLBRenderer = createThreeGLBFurnitureRenderer(viewer, {
          canvas: canvasRef.current,
        });
        loadersRef.current.threeGLBFurnitureRenderer = hybridGLBRenderer;
        setThreeGLBFurnitureRendererRuntimeActive(true);
        console.info('[BIM Engine] Hybrid GLB renderer initialized:', hybridGLBRenderer.getDiagnostics?.());
      } catch (error) {
        hybridGLBRenderer = null;
        delete loadersRef.current.threeGLBFurnitureRenderer;
        setThreeGLBFurnitureRendererRuntimeActive(false);
        console.error('[BIM Engine] Hybrid GLB renderer initialization failed; using native Xeokit GLB rendering:', error);
      }
    } else {
      console.info('[BIM Engine] Native Xeokit GLB renderer active (hybrid renderer is opt-in).');
    }

    // Native Xeokit PBR remains enabled for the main GLB model and as the
    // fallback path when the hybrid renderer is disabled.
    try {
      viewer.scene.pbrEnabled = true;
      viewer.scene.colorTextureEnabled = true;
    } catch (error) {
      console.warn('[BIM Engine] Could not enable native GLB PBR rendering:', error?.message || error);
    }
    
    viewer.cameraControl.navMode = 'orbit';
    viewer.cameraControl.followPointer = true;
    viewer.cameraControl.smartPivot = true;
    viewer.cameraControl.doublePickFlyTo = false;
    viewer.cameraControl.mouseWheelDollyRate = 0; // zoom handled by our non-passive wheel listener
    viewer.scene.camera.project.fov = 65;
    cameraManagerRef.current = new CameraManager(viewer);

    // Modern BIM selection treatment: preserve the asset's real materials
    // and show a subtle cool outline/tint instead of xeokit's default
    // opaque green selection wash. This keeps furniture readable while
    // making the active object obvious.
    const selectionMaterial = viewer.scene.selectedMaterial;
    selectionMaterial.fill = false;
    selectionMaterial.edges = true;
    selectionMaterial.edgeColor = [0.12, 0.78, 0.95];
    selectionMaterial.edgeAlpha = 0.96;
    selectionMaterial.edgeWidth = 2.2;
    selectionMaterial.glowThrough = false;

    // Hover/preselection stays lighter than a committed selection.
    const highlightMaterial = viewer.scene.highlightMaterial;
    highlightMaterial.fill = false;
    highlightMaterial.edges = true;
    highlightMaterial.edgeColor = [0.35, 0.9, 1.0];
    highlightMaterial.edgeAlpha = 0.9;
    highlightMaterial.edgeWidth = 1.5;
    highlightMaterial.glowThrough = false;

    viewer.camera.eye = [-3.93, 2.85, 27.01];
    viewer.camera.look = [4.4, 3.72, 8.89];
    viewer.camera.up = [-0.01, 0.99, 0.039];
    
    const safeTreeContainer = treeContainerRef.current || document.createElement('div');
    new TreeViewPlugin(viewer, {
      containerElement: safeTreeContainer,
      autoExpandDepth: 2,
      hierarchy: 'containment',
    });
    
    navCubeRef.current = new NavCubePlugin(viewer, {
      canvasElement: navCubeCanvasRef.current,
      ...getNavCubeTheme(isDarkMode),
    });
    
    sectionPlanesRef.current = new SectionPlanesPlugin(viewer);
    loadersRef.current.xkt = new XKTLoaderPlugin(viewer);
    loadersRef.current.gltf = new GLTFLoaderPlugin(viewer);
    
    const measurementContainer = canvasRef.current.parentElement || document.body;

    measurementsPluginRef.current = new DistanceMeasurementsPlugin(viewer, {
      container: measurementContainer,
      defaultColor: '#22d3ee',
      defaultAxisVisible: false,
      defaultLabelsVisible: true,
      defaultLengthLabelEnabled: true,
      defaultLabelsOnWires: true,
      zIndex: 10000,
    });

    applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnitRef.current);

    // Use an explicit control instance. Xeokit's plugin.control is a deprecated
    // convenience getter; keeping our control as a ref gives the editor one
    // authoritative measurement input controller and makes lifecycle/debugging
    // deterministic.
    measurementControlRef.current = new DistanceMeasurementsMouseControl(
      measurementsPluginRef.current,
      { snapping: true },
    );

    // Keep the plugin's event stream as the source of truth for React state.
    measurementsPluginRef.current.on('measurementStart', (measurement) => {
      console.debug('[Measurement] start', {
        id: measurement?.id,
        origin: measurement?.origin?.worldPos,
      });
      setMeasurementPhase('selecting-target');
      applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnitRef.current);
      syncMeasurementsList(measurementsPluginRef, setMeasurementsList);
    });

    measurementsPluginRef.current.on('measurementEnd', (measurement) => {
      console.debug('[Measurement] end', {
        id: measurement?.id,
        origin: measurement?.origin?.worldPos,
        target: measurement?.target?.worldPos,
      });
      setMeasurementPhase('ready');
      applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnitRef.current);
      syncMeasurementsList(measurementsPluginRef, setMeasurementsList);
    });

    measurementsPluginRef.current.on('measurementCancel', (measurement) => {
      console.debug('[Measurement] cancel', { id: measurement?.id });
      setMeasurementPhase('ready');
      applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnitRef.current);
      syncMeasurementsList(measurementsPluginRef, setMeasurementsList);
    });

    measurementsPluginRef.current.on('measurementCreated', (measurement) => {
      console.debug('[Measurement] created', { id: measurement?.id });
      applyMeasurementUnitToPlugin(measurementsPluginRef, measurementUnitRef.current);
      syncMeasurementsList(measurementsPluginRef, setMeasurementsList);
    });

    measurementsPluginRef.current.on('measurementDestroyed', (measurement) => {
      console.debug('[Measurement] destroyed', { id: measurement?.id });
      syncMeasurementsList(measurementsPluginRef, setMeasurementsList);
    });

    
    let viewerAlive = true;
    setIsWebGLContextLost(false);

    // Xeokit destroys its WebGL resources when a Viewer is torn down. If the
    // browser loses the context while this Viewer is still active, show a clear
    // recovery state and stop canvas handlers from picking against a dead Scene.
    const handleWebGLContextLost = (event) => {
      if (!viewerAlive || viewerRef.current !== viewer) return;
      event.preventDefault();
      viewerAlive = false;
      try { viewer.cameraControl.active = false; } catch (_) {}
      setIsWebGLContextLost(true);
      setIsLoading(false);
      setSelectedObject(null);
      setSelectedAssetIdSafe(null);
      selectedElementsRef.current = [];
      setSelectedElements([]);
      isStretchingRef.current = false;
      setIsStretching(false);
      stretchDragRef.current = null;
      setActiveStretchData(null);
    };
    const handleWebGLContextRestored = () => {
      // Do not resume editing on a scene whose GPU resources may be invalid.
      // A fresh page load creates a consistent Viewer and Scene instance.
      if (viewerRef.current === viewer) setIsWebGLContextLost(true);
    };
    canvasRef.current?.addEventListener('webglcontextlost', handleWebGLContextLost, false);
    canvasRef.current?.addEventListener('webglcontextrestored', handleWebGLContextRestored, false);

    const initializeIFCEngine = async () => {
      try {
        const ifcAPI = new WebIFC.IfcAPI();
        await initializeWebIFCApi(ifcAPI);

        // StrictMode/layout switches can destroy this viewer while WASM init
        // is still pending. Never attach a loader to a dead/stale viewer.
        if (!viewerAlive || viewerRef.current !== viewer) return;

        ifcAPIRef.current = ifcAPI;
        loadersRef.current.ifc = new WebIFCLoaderPlugin(viewer, {
          WebIFC: WebIFC,
          IfcAPI: ifcAPI,
        });
        ifcLoaderOwnerRef.current = viewer;
      } catch (error) {
        console.error('[BIM Engine] Failed to boot IFC Engine.', error);
      }
    };

    viewerRef.current = viewer;

    // Install IBL on the next animation frame, not synchronously during the
    // effect body. In React StrictMode's development replay, the first effect
    // is cleaned up before this callback runs; cancelAnimationFrame then
    // prevents six cube-face Image requests from targeting a disposed WebGL
    // texture. CubeTexture is additionally patched to ignore late callbacks.
    studioLightingFrame = window.requestAnimationFrame(() => {
      if (!viewerAlive || viewerRef.current !== viewer) return;
      try {
        studioLighting = installGLBStudioLighting(viewer);
        studioLighting.ready.then((status) => {
          if (!viewerAlive || viewerRef.current !== viewer) return;
          if (!status.loaded) {
            console.warn('[BIM Engine] Studio IBL is unavailable; xeokit default lights remain active.', status);
          }
        }).catch((error) => {
          if (viewerAlive && viewerRef.current === viewer) {
            console.warn('[BIM Engine] Studio IBL initialization failed:', error?.message || error);
          }
        });
      } catch (error) {
        console.warn('[BIM Engine] Could not initialize native GLB PBR lighting:', error?.message || error);
      }
    });

    lightFixtureControllerRef.current = createLightFixtureController(viewer);
    roomCeilingControllerRef.current = createRoomCeilingController(viewer);
    roomSelectionControllerRef.current = createRoomSelectionController(viewer);
    roomSelectionControllerRef.current.setPickMode?.(roomPickModeRef.current);
    sketchGeometryControllerRef.current = createSketchGeometryController(viewer);
    initializeIFCEngine();

    // GLTF/GLB picks are not guaranteed to have the same entity shape: depending
    // on loader representation, xeokit can return the SceneModel root itself or
    // one of its drawable child entities. Resolve the owning asset model before
    // converting the pick into React selection state.
    const resolvePickedAssetModel = (entity) => {
      if (!entity) return null;

      // Textured GLB previews are legacy Xeokit Meshes paired with a hidden
      // GLTFLoaderPlugin SceneModel. Route overlay picks back to the original
      // placed asset so selection, Properties, transforms, and saved identity
      // continue to use the same instanceId.
      const materialTargetId = entity?._hciMaterialTargetId
        || entity?.parent?._hciMaterialTargetId
        || entity?._hciSourceModel?._assetMeta?.instanceId;
      if (materialTargetId) {
        const materialModel = viewer.scene.models?.[materialTargetId]
          || viewer.scene.objects?.[materialTargetId]?.model
          || null;
        if (materialModel?._assetMeta?.instanceId || materialModel?._assetMeta?.assetFormat === 'glb') {
          return materialModel;
        }
      }

      if (entity?.model) return entity.model;

      // The model root can itself be the picked entity.
      if (entity.isModel || entity._assetMeta?.instanceId) return entity;

      const models = viewer.scene.models || {};
      const hintedModelId = entity?.modelId || entity?.sceneModelId || entity?._modelId;
      if (hintedModelId && models[hintedModelId]) return models[hintedModelId];

      // Last-resort child lookup. This path is selection-only and is not used by
      // any move/rotate/resize calculation.
      const entityId = entity?.id;
      if (entityId) {
        for (const model of Object.values(models)) {
          if (!model) continue;
          if (model.id === entityId) return model;
          if (model.objects?.[entityId] || model.meshes?.[entityId]) return model;
        }
      }

      return null;
    };

    const isPlacedAssetEntity = (entity) => {
      const model = resolvePickedAssetModel(entity);
      if (!model) return false;

      if (model._assetMeta?.instanceId || model._assetMeta?.assetFormat === 'glb') return true;

      // During placement/reconciliation, the model may be live before the GLB
      // metadata marker is visible on the picked drawable. The furniture state
      // is then the safe secondary identity for the selected SceneModel.
      return (projectStateRef.current?.furniture || [])
        .some(item => item?.instanceId === model.id);
    };

    const buildSelectionRecord = (entity, isPlacedAsset) => {
      if (!entity) return null;

      const metaObject = viewer.metaScene.metaObjects[entity.id];

      if (isPlacedAsset) {
        const model = resolvePickedAssetModel(entity);
        const assetId = model?.id;
        if (!assetId) return null;

        const furnitureItem = (projectStateRef.current.furniture || [])
          .find(item => item.instanceId === assetId);
        const modelMeta = model?._assetMeta || {};
        const isNativeIsolation = modelMeta.isNativeIsolation === true || furnitureItem?.isNativeIsolation === true;
        const nativeSourceId = isNativeIsolation
          ? String(modelMeta.nativeSourceId || furnitureItem?.nativeSourceId || furnitureItem?.id || '').trim() || null
          : null;
        const nativeSourceMeta = nativeSourceId ? viewer.metaScene.metaObjects[nativeSourceId] : null;
        const nativeSourceType = nativeSourceMeta?.type || furnitureItem?.nativeSourceType || modelMeta.nativeSourceType || null;
        const resolvedType = nativeSourceType || metaObject?.type || (furnitureItem?.fileType === 'glb' || furnitureItem?.file_type === 'glb' ? 'GLB Furniture' : '3D Asset');

        const groupedProperties = {};
        groupedProperties['General Details'] = [
          { name: 'Element Name', value: nativeSourceMeta?.name || metaObject?.name || furnitureItem?.name || 'Unnamed Asset' },
          { name: 'IFC Class', value: resolvedType },
          { name: 'Global ID', value: nativeSourceMeta?.id || nativeSourceId || metaObject?.id || assetId },
        ];

        const propertySets = nativeSourceMeta?.propertySets || metaObject?.propertySets;
        if (propertySets) {
          propertySets.forEach((propSet) => {
            const groupName = propSet?.name || 'Other Properties';
            if (!groupedProperties[groupName]) groupedProperties[groupName] = [];
            (propSet.properties || []).forEach((prop) => {
              groupedProperties[groupName].push({
                name: prop?.name || 'Property',
                value: prop?.value,
              });
            });
          });
        }

        return {
          id: assetId,
          sceneModelId: assetId,
          nativeSourceId,
          nativeSourceType,
          isNativeIsolation,
          name: nativeSourceMeta?.name || metaObject?.name || furnitureItem?.name || modelMeta.fileType?.toUpperCase() || '3D Asset',
          type: resolvedType,
          groupedProperties,
          isAsset: true,
          isWall: /ifcwall|ifccurtainwall/i.test(String(resolvedType || '')),
          isFloorSlab: /ifc(?:slab|floor|covering)/i.test(String(resolvedType || '')),
        };
      }

      const pickedModel = resolvePickedAssetModel(entity);
      const pickedModelMeta = pickedModel?._assetMeta || {};
      const isNativeIsolation = pickedModelMeta.isNativeIsolation === true;
      const nativeSourceId = isNativeIsolation
        ? String(pickedModelMeta.nativeSourceId || '').trim() || null
        : null;
      const nativeSourceMeta = nativeSourceId ? viewer.metaScene.metaObjects[nativeSourceId] : null;
      const type = nativeSourceMeta?.type || metaObject?.type || entity.type || 'Generic Component';
      const groupedProperties = {};
      groupedProperties['General Details'] = [
        { name: 'Element Name', value: metaObject?.name || 'Unnamed Object' },
        { name: 'IFC Class', value: metaObject?.type || type },
        { name: 'Global ID', value: metaObject?.id || entity.id },
      ];

      if (metaObject?.propertySets) {
        metaObject.propertySets.forEach((propSet) => {
          const groupName = propSet?.name || 'Other Properties';
          if (!groupedProperties[groupName]) groupedProperties[groupName] = [];
          (propSet.properties || []).forEach((prop) => {
            groupedProperties[groupName].push({
              name: prop?.name || 'Property',
              value: prop?.value,
            });
          });
        });
      }

      return {
        id: isNativeIsolation && nativeSourceId ? nativeSourceId : entity.id,
        sceneModelId: pickedModel?.id || entity?.sceneModelId || entity?.modelId || null,
        nativeSourceId,
        nativeSourceType: nativeSourceMeta?.type || pickedModelMeta.nativeSourceType || null,
        isNativeIsolation,
        name: nativeSourceMeta?.name || metaObject?.name || 'Unnamed Object',
        type,
        groupedProperties,
        isAsset: false,
        isWall: /ifcwall|ifccurtainwall/i.test(String(type || '')),
        isFloorSlab: /ifc(?:slab|floor|covering)/i.test(String(type || '')),
      };
    };

    const applySelectionState = (records) => {
      selectedElementsRef.current = records;
      setSelectedElements(records);
      if (!records.length) {
        setSelectedObject(null);
        setSelectedAssetIdSafe(null);
        destroyStretchHandlesRef.current?.(stretchCtx);
        transformModeRef.current = 'select';
        setTransformMode('select');
        return;
      }
      if (records.length === 1) {
        const record = records[0];
        setSelectedAssetIdSafe(record.isAsset ? record.id : null);
        setSelectedObject(record);
        return;
      }
      const allWalls = records.every(record => record.isWall);
      setSelectedAssetIdSafe(null);
      setSelectedObject({
        id: '__multi_selection__',
        name: `${records.length} elements selected`,
        type: allWalls ? 'IFCWALLMULTI' : 'Multiple Elements',
        groupedProperties: {},
      });
      destroyStretchHandlesRef.current?.(stretchCtx);
      transformModeRef.current = 'select';
      setTransformMode('select');
    };

    selectRoomBoundaryWallsRef.current = (room) => {
      const ids = Array.isArray(room?.boundaryWallGlobalIds) ? room.boundaryWallGlobalIds.map(String) : [];
      if (!ids.length) return 0;
      const objects = viewer.scene.objects || {};
      const entities = ids.map((globalId) => {
        const remembered = nativeEntityRefsRef.current.get(globalId);
        if (remembered?.entity && remembered.model === currentModelRef.current && remembered.entity.destroyed !== true) return remembered.entity;
        if (objects[globalId]) return objects[globalId];
        return Object.values(objects).find((candidate) => {
          const meta = viewer.metaScene?.metaObjects?.[candidate?.id];
          return String(meta?.id || '') === globalId;
        }) || null;
      }).filter((entity, index, all) => entity && all.findIndex((other) => other.id === entity.id) === index);
      const wallEntities = entities.filter((entity) => String(entity.type || viewer.metaScene?.metaObjects?.[entity.id]?.type || '').toLowerCase().includes('wall'));
      const records = wallEntities.map((entity) => buildSelectionRecord(entity, false)).filter((record) => record?.id);
      if (!records.length) return 0;
      clearSelection();
      wallEntities.forEach((entity) => {
        try { entity.selected = true; } catch (_) {}
        if (entity.model) { try { entity.model.selected = false; } catch (_) {} }
      });
      applySelectionState(records);
      setIsRightPanelOpen(true);
      setRightTab('properties');
      return records.length;
    };

    // Select one native IFC element from the active room contents list. Native
    // elements remain non-transformable until the user explicitly chooses
    // "Enable editing" in Properties; this avoids silently mutating the source IFC.
    selectNativeElementRef.current = (globalId) => {
      const targetGlobalId = String(globalId || '').trim();
      if (!targetGlobalId) return false;
      const objects = viewer.scene?.objects || {};
      const remembered = nativeEntityRefsRef.current.get(targetGlobalId);
      const entity = remembered?.entity && remembered.model === currentModelRef.current && remembered.entity.destroyed !== true
        ? remembered.entity
        : objects[targetGlobalId] || Object.values(objects).find((candidate) => {
          const meta = viewer.metaScene?.metaObjects?.[candidate?.id];
          return String(meta?.id || '') === targetGlobalId;
        }) || null;
      if (!entity) return false;
      const record = buildSelectionRecord(entity, false);
      if (!record?.id) return false;

      clearSelection();
      try { entity.selected = true; } catch (_) {}
      if (entity.model) { try { entity.model.selected = false; } catch (_) {} }
      applySelectionState([record]);
      setIsRightPanelOpen(true);
      setRightTab('properties');
      requestAnimationFrame(() => cameraManagerRef.current?.focus(entity.id, true));
      return true;
    };

    // The room contents list must use the exact same selection pipeline as a
    // viewport pick so that selection visuals, Move/Rotate/Stretch gizmos,
    // Properties and undo-safe transforms all behave identically.
    selectPlacedAssetRef.current = (instanceId) => {
      const model = viewer.scene?.models?.[String(instanceId)];
      if (!model) return false;
      const record = buildSelectionRecord(model, true);
      if (!record?.id) return false;

      clearSelection();
      setEditableAssetSelectionVisual(viewer, model, true);
      applySelectionState([record]);
      setIsRightPanelOpen(true);
      setRightTab('properties');
      requestAnimationFrame(() => {
        ensureSelectedAssetGizmos('move');
        transformModeRef.current = 'move';
        setTransformMode('move');
        cameraManagerRef.current?.focus(instanceId, true);
      });
      return true;
    };

    viewer.cameraControl.on('picked', (pickResult) => {
      if (isMeasuringRef.current) return;
      if (pickResult.entity?._stretchMeta?.isStretchHandle) return;
      if (placementModeRef.current) {
        if (placementModeRef.current.type === 'door') {
          const wallSnap = getWallSnapData(viewerRef, pickResult.canvasPos);
          if (!wallSnap) return;
          onAssetPlaced(placementModeRef.current, wallSnap);
          setPlacementMode(null);
          return;
        }
        const activePlacement = placementModeRef.current;
        if (activePlacement.placementSurface === 'wall' || activePlacement.wallPlacementKind) {
          const wallHostPlacement = getWallHostData(viewerRef, pickResult.canvasPos, activePlacement);
          if (!wallHostPlacement?.wallHost) {
            window.dispatchEvent(new CustomEvent('hci:placement-warning', {
              detail: { message: wallHostPlacement?.placementError || 'Select a vertical wall surface. Furniture fronts and unsupported surfaces cannot host this item.' },
            }));
            return;
          }
          if (activePlacement.wallPlacementKind === 'opening' || activePlacement.type === 'window') {
            onAssetPlaced(activePlacement, wallHostPlacement);
            setPlacementMode(null);
            return;
          }
          const wallMountedAsset = {
            ...activePlacement,
            placementSurface: 'wall',
            wallPlacementKind: 'surface',
            pivotMode: activePlacement.pivotMode || 'center',
            wallHost: wallHostPlacement.wallHost,
          };
          onAssetPlaced(wallMountedAsset, wallHostPlacement);
          setPlacementMode(null);
          return;
        }
        let pickedWorldPos = pickResult.worldPos && typeof pickResult.worldPos.length === 'number' && pickResult.worldPos.length >= 3
          ? Array.from(pickResult.worldPos).slice(0, 3).map(Number)
          : null;
        if (activePlacement.placementSurface === 'surface' || activePlacement.mountingSurface === 'ceiling') {
          const ceilingPlacement = getCeilingHostData(viewerRef, pickResult.canvasPos, activePlacement);
          if (!ceilingPlacement?.surfaceHost) {
            window.dispatchEvent(new CustomEvent('hci:placement-warning', {
              detail: { message: 'Select the underside of a detected ceiling or slab to mount this fixture.' },
            }));
            return;
          }
          const ceilingMountedAsset = {
            ...activePlacement,
            placementSurface: 'surface',
            mountingSurface: 'ceiling',
            pivotMode: 'center',
            surfaceHost: ceilingPlacement.surfaceHost,
          };
          onAssetPlaced(ceilingMountedAsset, ceilingPlacement);
          setPlacementMode(null);
          return;
        }
        onAssetPlaced(activePlacement, pickedWorldPos || [0, 0, 0]);
        setPlacementMode(null);
        return;
      }
      if (!pickResult.entity) return;

      const entity = pickResult.entity;
      if (entity?._hciRoomSelection?.roomId) {
        const room = roomSelectionControllerRef.current?.getRoom(entity._hciRoomSelection.roomId);
        if (room) {
          // One room pick is enough. Return to surface-first selection so the
          // next click can target the room's real slab/floor or an object.
          updateRoomPickMode(false);
          clearSelection();
          selectedRoomRef.current = room;
          setSelectedRoom(room);
          roomSelectionControllerRef.current?.setSelectedRoom(room.id);
          setIsRightPanelOpen(true);
          setRightTab('properties');
          transformModeRef.current = 'select';
          setTransformMode('select');
          setNavMode('firstPerson');
          cameraManagerRef.current?.enterRoom(room, { duration: 1.05 });
        }
        return;
      }
      // Generated room ceilings remain pickable for surface placement of lights,
      // but are not selectable as ordinary furniture/IFC objects.
      if (entity?._hciRoomCeiling) return;
      setIsRightPanelOpen(true);
      setRightTab('properties');
      const isPlacedAsset = isPlacedAssetEntity(entity);
      const record = buildSelectionRecord(entity, isPlacedAsset);
      if (!record?.id) return;

      if (multiSelectModeRef.current) {
        const currentSelection = selectedElementsRef.current;
        const existing = currentSelection.find(item => item.id === record.id);
        if (existing) {
          if (isPlacedAsset) {
            setEditableAssetSelectionVisual(viewer, resolvePickedAssetModel(entity), false);
          } else {
            entity.selected = false;
          }
          applySelectionState(currentSelection.filter(item => item.id !== record.id));
          return;
        }

        if (isPlacedAsset) {
          setEditableAssetSelectionVisual(viewer, resolvePickedAssetModel(entity), true);
        } else {
          entity.selected = true;
          if (entity.model) entity.model.selected = false;
        }
        applySelectionState([...currentSelection, record]);
        return;
      }

      clearSelection();
      if (isPlacedAsset) {
        const assetModel = resolvePickedAssetModel(entity);
        if (!assetModel) return;
        setEditableAssetSelectionVisual(viewer, assetModel, true);
      } else {
        if (entity.model) entity.model.selected = false;
        entity.selected = true;
      }
      applySelectionState([record]);

      if (isPlacedAsset) {
        // Selection state is now committed to the refs before we create/reveal
        // the GLB gizmos. Move is the default editing tool.
        requestAnimationFrame(() => {
          ensureSelectedAssetGizmos('move');
          setTransformMode('move');
        });
      }
    });

    const onMultiSelectionKeyDown = (event) => {
      if (event.key === 'Escape' && selectedElements.length) clearSelection();
    };
    window.addEventListener('keydown', onMultiSelectionKeyDown);
    
    const canvas = canvasRef.current;
    
    const projectMoveGizmoHit = (canvasPos) => {
      const selectedId = selectedAssetIdRef.current || selectedAssetId;
      if (!selectedId || multiSelectModeRef.current || transformModeRef.current !== 'move') return null;

      const model = viewer.scene.models[selectedId];
      if (!model) return null;

      let best = null;
      let bestDistanceSq = Infinity;
      const moveHandles = stretchHandlesRef.current.filter((mesh) => {
        const meta = mesh?._stretchMeta;
        return meta?.isStretchHandle && meta?.transformMode === 'move' && meta?.targetId === selectedId;
      });

      moveHandles.forEach((mesh) => {
        const meta = mesh._stretchMeta;
        const worldPoint = meta.moveInteractionPointWorld || meta.moveInteractionCenterWorld;
        if (!worldPoint) return;
        const projected = projectWorldToCanvas(viewerRef, canvas, worldPoint);
        if (!projected || !Number.isFinite(projected[0]) || !Number.isFinite(projected[1])) return;
        const dx = canvasPos[0] - projected[0];
        const dy = canvasPos[1] - projected[1];
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq < bestDistanceSq) {
          bestDistanceSq = distanceSq;
          best = {
            entity: mesh,
            meta,
            projected,
          };
        }
      });

      const anchorMeta = moveHandles[0]?._stretchMeta;
      const hitRadius = Number.isFinite(anchorMeta?.moveHitRadiusPx) ? anchorMeta.moveHitRadiusPx : 34;
      return best && bestDistanceSq <= hitRadius * hitRadius ? best : null;
    };

    const startMoveDrag = (e, canvasPos, meta) => {
      if (!meta || meta.transformMode !== 'move') return false;

      const targetId = meta.targetId;
      const targetObj = viewer.scene.models[targetId];
      if (!targetObj || targetObj?._assetMeta?.windowHostWallId) return false;

      const isIFCMove = isIFCModel(targetObj);
      const startPosition = isGLBModel(targetObj)
        ? [...getGLBPlacementTarget(targetObj)]
        : [...(targetObj.position || [0, 0, 0])];
      const startGrab = calculateGrabPoint(viewerRef, canvas, canvasPos, startPosition[1]);
      if (!startGrab) return false;

      const moveGizmoMeshes = stretchHandlesRef.current.filter((mesh) => {
        const handleMeta = mesh?._stretchMeta;
        return handleMeta?.isStretchHandle
          && handleMeta?.transformMode === 'move'
          && handleMeta?.targetId === targetId;
      });
      const moveGizmoStartPositions = moveGizmoMeshes.map((mesh) => (
        mesh?.position && typeof mesh.position.length === 'number'
          ? Array.from(mesh.position, Number)
          : [0, 0, 0]
      ));

      e.stopPropagation();
      e.preventDefault();
      viewer.cameraControl.active = false;

      stretchDragRef.current = {
        type: 'move',
        targetId,
        isAsset: true,
        isIFCMove,
        startPosition,
        startGrab: [...startGrab],
        startMatrix: isIFCMove && targetObj.matrix?.length === 16
          ? Array.from(targetObj.matrix, Number)
          : null,
        moveGizmoMeshes,
        moveGizmoStartPositions,
      };
      isStretchingRef.current = true;
      setIsStretching(true);
      canvas.style.cursor = 'grabbing';
      setActiveStretchData({ label: 'Move • drag to reposition', x: e.clientX, y: e.clientY });
      return true;
    };

    const onCanvasMouseDown = (e) => {
      if (!viewerAlive || viewerRef.current !== viewer || !viewer.scene?.models) return;
      if (isMeasuringRef.current && (measurementModeRef.current === 'point' || measurementModeRef.current === 'orthogonal')) {
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const canvasPos = [e.clientX - rect.left, e.clientY - rect.top];
      let pick = null;
      try { pick = viewer.scene.pick({ canvasPos, pickSurface: false }); } catch (_) { return; }
      let meta = pick?.entity?._stretchMeta;
      
      const mode = transformModeRef.current;

      // Move is allowed to use both real Xeokit gizmo hits and a screen-space
      // fallback. The fallback matters when the selected IFC is visually in
      // front of the tiny gizmo geometry, causing Scene.pick() to return the IFC
      // mesh instead of the control.
      if (mode === 'move') {
        const moveHit = meta?.isStretchHandle && meta.transformMode === 'move'
          ? { entity: pick.entity, meta }
          : projectMoveGizmoHit(canvasPos);
        if (moveHit?.meta && startMoveDrag(e, canvasPos, moveHit.meta)) return;

        const selectedId = selectedAssetIdRef.current || selectedAssetId;
        const selectedModel = selectedId ? viewer.scene.models[selectedId] : null;
        const pickedModel = pick?.entity?.model;
        const pickedSelectedAsset = !!selectedModel && (pick?.entity === selectedModel || pickedModel === selectedModel);
        if (pickedSelectedAsset) {
          const moveMetaFromScene = stretchHandlesRef.current.find((mesh) => {
            const handleMeta = mesh?._stretchMeta;
            return handleMeta?.isStretchHandle && handleMeta?.transformMode === 'move' && handleMeta?.targetId === selectedId;
          })?._stretchMeta;
          if (moveMetaFromScene && startMoveDrag(e, canvasPos, moveMetaFromScene)) return;
        }

        return;
      }

      if (!meta?.isStretchHandle) return;
      const baseMetaMode = mode === 'stretch' ? 'stretch' : mode;
      if (meta.transformMode !== baseMetaMode) return;
      
      e.stopPropagation();
      e.preventDefault();
      viewer.cameraControl.active = false;
      const { targetId, isAsset, type, axes } = meta;
      
      // Native IFC elements are intentionally NOT transform targets. They must
      // first go through Unlock -> isolated asset before Move/Rotate/Stretch.
      if (!isAsset) {
        viewer.cameraControl.active = true;
        return;
      }

      const targetObj = viewer.scene.models[targetId];
      if (!targetObj) return;
      if (targetObj?._assetMeta?.windowHostWallId) {
        viewer.cameraControl.active = true;
        return;
      }

      if (mode === 'rotate' && type === 'rotate') {
        const center = isAsset && isGLBModel(targetObj)
          ? getGLBPlacementTarget(targetObj)
          : (targetObj.aabb
            ? [(targetObj.aabb[0] + targetObj.aabb[3]) / 2, (targetObj.aabb[1] + targetObj.aabb[4]) / 2, (targetObj.aabb[2] + targetObj.aabb[5]) / 2]
            : [...(targetObj.position || [0, 0, 0])]);

        // GLB keeps the existing pointer-angle implementation. Native/isolated
        // IFC uses a dedicated screen-space rotation controller: the ring center
        // is projected once, the pointer angle is accumulated incrementally, and
        // the IFC model matrix is rotated around that fixed world pivot.
        let ifcRotationState = null;
        if (isAsset && !isGLBModel(targetObj)) {
          ifcRotationState = beginIFCRotation({
            viewerRef,
            canvas,
            pointer: canvasPos,
            pivotWorld: center,
            model: targetObj,
          });
          if (!ifcRotationState) {
            viewer.cameraControl.active = true;
            return;
          }
        }

        const startGrab = ifcRotationState
          ? null
          : calculateGrabPoint(viewerRef, canvas, canvasPos, center[1]);
        if (!ifcRotationState && !startGrab) {
          viewer.cameraControl.active = true;
          return;
        }

        stretchDragRef.current = {
          type: 'rotate',
          targetId,
          isAsset,
          center,
          startGrab: startGrab ? [...startGrab] : null,
          startRotationY: isGLBModel(targetObj) ? getGLBRotation(targetObj)[1] : (targetObj.rotation?.[1] || 0),
          rotationGizmoMeshes: stretchHandlesRef.current.filter(mesh => (
            mesh?._stretchMeta?.type === 'rotate' &&
            mesh?._stretchMeta?.targetId === targetId &&
            mesh?._stretchMeta?.isAsset === isAsset
          )),
          ifcRotationState,
        };
        
        isStretchingRef.current = true;
        setIsStretching(true);
        canvas.style.cursor = 'grabbing';
        setActiveStretchData({ label: 'Rotate • drag around the arrow', x: e.clientX, y: e.clientY });
        return;
      }

      if (mode === 'stretch' && (type === 'face' || type === 'edge' || type === 'corner')) {
        const rotationY = (((isGLBModel(targetObj) ? getGLBRotation(targetObj)[1] : (targetObj.rotation?.[1] || 0))) * Math.PI) / 180;
        const c = Math.cos(rotationY);
        const sn = Math.sin(rotationY);
        const localAxes = [
          [c, 0, -sn],
          [0, 1, 0],
          [sn, 0, c],
        ];
        
        const startAabb = targetObj.aabb;
        const startHalf = startAabb
          ? [
              (startAabb[3] - startAabb[0]) / 2,
              (startAabb[4] - startAabb[1]) / 2,
              (startAabb[5] - startAabb[2]) / 2,
            ]
          : [1, 1, 1];
          
        const getScale = (obj) => {
          if (!obj) return [1, 1, 1];
          const m = obj.matrix;
          if (!m || m.length < 11) return [1, 1, 1];
          const sx = Math.sqrt(m[0]*m[0] + m[1]*m[1] + m[2]*m[2]);
          const sy = Math.sqrt(m[4]*m[4] + m[5]*m[5] + m[6]*m[6]);
          const sz = Math.sqrt(m[8]*m[8] + m[9]*m[9] + m[10]*m[10]);
          return [sx || 1, sy || 1, sz || 1];
        };

        const isIFCResize = isAsset && isIFCModel(targetObj);
        const ifcResizeState = isIFCResize
          ? beginIFCResize({
              viewerRef,
              canvas,
              pointer: canvasPos,
              axesList: axes,
              model: targetObj,
              projectWorldToCanvas,
            })
          : null;

        if (isIFCResize && !ifcResizeState) {
          viewer.cameraControl.active = true;
          return;
        }

        const startScale = ifcResizeState
          ? [...ifcResizeState.currentScale]
          : (isGLBModel(targetObj) ? getGLBScale(targetObj) : getScale(targetObj));
        const startPosition = isAsset && isGLBModel(targetObj)
          ? getGLBPlacementTarget(targetObj)
          : (targetObj.position ? [...targetObj.position] : (targetObj.offset ? [...targetObj.offset] : [0, 0, 0]));
          
        stretchDragRef.current = {
          type: 'scale',
          axesList: axes,
          targetId,
          isAsset,
          startCanvasX: canvasPos[0],
          startCanvasY: canvasPos[1],
          startScale,
          startPosition,
          startHalf,
          startDimensions: startAabb ? [
            startAabb[3] - startAabb[0],
            startAabb[4] - startAabb[1],
            startAabb[5] - startAabb[2],
          ] : [1, 1, 1],
          localAxes,
          ifcResizeState,
        };

        isStretchingRef.current = true;
        setIsStretching(true);
        return;
      }
      viewer.cameraControl.active = true;
    };

    const onDocMouseMove = (e) => {
      if (!viewerAlive || viewerRef.current !== viewer || !viewer.scene?.models) return;
      if (!isStretchingRef.current || !stretchDragRef.current) return;
      const dragData = stretchDragRef.current;
      const rect = canvas.getBoundingClientRect();
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      
      const targetObj = dragData.isAsset ? viewer.scene.models[dragData.targetId] : viewer.scene.objects[dragData.targetId];
      if (!targetObj) return;

      if (dragData.type === 'move') {
        const currentGrab = calculateGrabPoint(viewerRef, canvas, [curX, curY], dragData.startPosition[1]);
        if (!currentGrab) return;

        const delta = [
          currentGrab[0] - dragData.startGrab[0],
          0,
          currentGrab[2] - dragData.startGrab[2],
        ];
        const next = [
          dragData.startPosition[0] + delta[0],
          dragData.startPosition[1],
          dragData.startPosition[2] + delta[2],
        ];

        if (dragData.isAsset && dragData.isIFCMove && dragData.startMatrix) {
          // Native/isolated IFCs use their full matrix as the authoritative
          // runtime transform. Move only the world translation column so the
          // existing IFC rotation/scale/pivot remain untouched.
          const nextMatrix = translateMatrixWorld(dragData.startMatrix, delta);
          if (nextMatrix) {
            try { targetObj.matrix = nextMatrix; } catch (_) {}
          }
        } else if (dragData.isAsset && isGLBModel(targetObj)) {
          applyGLBPlacementTransform(
            targetObj,
            next,
            getGLBRotation(targetObj),
            getGLBScale(targetObj)
          );
        } else if (dragData.isAsset) {
          targetObj.position = next;
        } else {
          targetObj.offset = next;
        }

        // Move the gizmo with the exact same world delta. This keeps the
        // interaction layer attached to the asset for the entire drag.
        if (dragData.moveGizmoMeshes?.length) {
          dragData.moveGizmoMeshes.forEach((mesh, index) => {
            const start = dragData.moveGizmoStartPositions?.[index] || mesh.position || [0, 0, 0];
            try {
              mesh.position = [
                start[0] + delta[0],
                start[1] + delta[1],
                start[2] + delta[2],
              ];
            } catch (_) {}
          });
        }

        setActiveStretchData({ label: 'Move', x: e.clientX, y: e.clientY });
        return;
      }

      if (dragData.type === 'rotate') {
        if (dragData.isAsset && !isGLBModel(targetObj) && dragData.ifcRotationState) {
          dragData.ifcRotationState = updateIFCRotation({
            state: dragData.ifcRotationState,
            viewerRef,
            canvas,
            pointer: [curX, curY],
            model: targetObj,
          });

          const nextRotation = dragData.ifcRotationState.currentRotationY ?? dragData.startRotationY;

          if (dragData.rotationGizmoMeshes?.length) {
            dragData.rotationGizmoMeshes.forEach(mesh => {
              try {
                mesh.position = [...dragData.center];
                mesh.rotation = [0, nextRotation, 0];
              } catch (_) {}
            });
          }

          setActiveStretchData({ label: `Rotate: ${nextRotation.toFixed(1)}°`, x: e.clientX, y: e.clientY });
          return;
        }

        const currentGrab = calculateGrabPoint(viewerRef, canvas, [curX, curY], dragData.center[1]);
        if (!currentGrab) return;
        
        const startAngle = Math.atan2(
          dragData.startGrab[2] - dragData.center[2],
          dragData.startGrab[0] - dragData.center[0]
        );
        const currentAngle = Math.atan2(
          currentGrab[2] - dragData.center[2],
          currentGrab[0] - dragData.center[0]
        );
        
        let delta = (startAngle - currentAngle) * 180 / Math.PI; 
        while (delta > 180) delta -= 360;
        while (delta < -180) delta += 360;
        
        let nextRotation = dragData.startRotationY + delta;
        while (nextRotation < 0) nextRotation += 360;
        nextRotation = nextRotation % 360;

        if (dragData.isAsset && isGLBModel(targetObj)) {
          const currentTarget = getGLBPlacementTarget(targetObj);
          const currentRotation = getGLBRotation(targetObj);
          applyGLBPlacementTransform(
            targetObj,
            currentTarget,
            [currentRotation[0], nextRotation, currentRotation[2]],
            getGLBScale(targetObj)
          );
        } else {
          const currentRotation = targetObj.rotation ? [...targetObj.rotation] : [0, 0, 0];
          targetObj.rotation = [currentRotation[0], nextRotation, currentRotation[2]];
        }

        if (dragData.rotationGizmoMeshes?.length) {
          dragData.rotationGizmoMeshes.forEach(mesh => {
            try {
              mesh.position = [...dragData.center];
              mesh.rotation = [0, nextRotation, 0];
            } catch (_) {}
          });
        }
        
        setActiveStretchData({ label: `Rotate: ${nextRotation.toFixed(1)}°`, x: e.clientX, y: e.clientY });
        return;
      }

      if (dragData.ifcResizeState && dragData.isAsset && isIFCModel(targetObj)) {
        dragData.ifcResizeState = updateIFCResize({
          state: dragData.ifcResizeState,
          pointer: [curX, curY],
          model: targetObj,
        });
        dragData.currentScale = [...(dragData.ifcResizeState.currentScale || dragData.startScale)];
        const names = dragData.axesList.map(({ axis }) => axis === 0 ? 'Width' : axis === 1 ? 'Height' : 'Depth');
        const activeValues = dragData.axesList.map(({ axis }) => dragData.currentScale[axis].toFixed(2));
        setActiveStretchData({
          label: `${names.join(' + ')}: ${activeValues.join(' × ')}`,
          x: e.clientX,
          y: e.clientY,
        });
        return;
      }

      const deltaScreenX = curX - dragData.startCanvasX;
      const deltaScreenY = dragData.startCanvasY - curY;

      const viewMatrix = viewer.scene.camera.viewMatrix;
      
      const s = [...dragData.startScale];
      let nextPosition = [...dragData.startPosition];
      
      dragData.axesList.forEach(({ axis, dir }) => {
        const v = dragData.localAxes[axis];
        
        const screenX = viewMatrix[0] * v[0] + viewMatrix[4] * v[1] + viewMatrix[8] * v[2];
        const screenY = viewMatrix[1] * v[0] + viewMatrix[5] * v[1] + viewMatrix[9] * v[2];
        const len = Math.hypot(screenX, screenY) || 1;
        
        const effectiveDelta = (deltaScreenX * screenX / len + deltaScreenY * screenY / len) * dir;
        
        s[axis] = Math.max(0.05, dragData.startScale[axis] + effectiveDelta * 0.005);
        
        // Keep the same anchored-face behaviour as the safe-point resize
        // implementation. The semantic GLB target is allowed to move here: it
        // is the equivalent of the old model.position update and keeps the
        // face opposite the dragged handle visually anchored.
        const startHalf = dragData.startHalf[axis];
        const scaleRatio = s[axis] / (dragData.startScale[axis] || 1);
        const halfDelta = startHalf * (scaleRatio - 1);
        
        nextPosition[0] += v[0] * halfDelta * dir;
        nextPosition[1] += v[1] * halfDelta * dir;
        nextPosition[2] += v[2] * halfDelta * dir;
      });
      
      applyScale(viewerRef, dragData.targetId, dragData.isAsset, s, nextPosition);
      dragData.currentScale = [...s];
      
      // IFC safe-point behavior: raw scale matrix first, then update model.position
      // to keep the opposite handle anchored. GLBs stay entirely on their normalized
      // transform path, so this setter is intentionally skipped for GLBs.
      if (dragData.isAsset && !isGLBModel(targetObj)) {
        targetObj.position = nextPosition;
      } else if (!dragData.isAsset) {
        targetObj.offset = nextPosition;
      }
      
      const names = dragData.axesList.map(({ axis }) => axis === 0 ? 'Width' : axis === 1 ? 'Height' : 'Depth');
      setActiveStretchData({
        label: `${names.join(' + ')}: ${dragData.axesList.map(({ axis }) => s[axis].toFixed(2)).join(' × ')}`,
        x: e.clientX,
        y: e.clientY,
      });
    };

    const onDocMouseUp = () => {
      if (!viewerAlive || viewerRef.current !== viewer || !viewer.scene?.models) {
        stretchDragRef.current = null;
        isStretchingRef.current = false;
        setIsStretching(false);
        setActiveStretchData(null);
        return;
      }
      if (!isStretchingRef.current || !stretchDragRef.current) return;
      const dragData = stretchDragRef.current;
      const targetObj = dragData.isAsset ? viewer.scene.models[dragData.targetId] : viewer.scene.objects[dragData.targetId];
      
      if (targetObj && stretchPersistCallbackRef.current) {
        if (dragData.type === 'move') {
          if (dragData.isAsset && dragData.isIFCMove) {
            const finalMatrix = targetObj.matrix && targetObj.matrix.length === 16
              ? Array.from(targetObj.matrix, Number)
              : null;
            const isNativeIsolation = !!targetObj._assetMeta?.isNativeIsolation;
            const aabb = targetObj.aabb;
            const semanticPosition = aabb && aabb.length >= 6
              ? [(aabb[0] + aabb[3]) / 2, aabb[1], (aabb[2] + aabb[5]) / 2]
              : (targetObj.position || [0, 0, 0]);
            // Native-isolated IFCs persist the exact matrix-origin translation.
            // Catalogue IFCs/hosted doors persist the world AABB center/bottom;
            // their SceneModel origin is not the semantic placement target.
            const position = isNativeIsolation && finalMatrix
              ? [finalMatrix[12], finalMatrix[13], finalMatrix[14]]
              : semanticPosition;
            const transformOptions = isNativeIsolation
              ? { matrixOverride: finalMatrix, preserveRuntimeTransform: true }
              : { preserveRuntimeTransform: true };
            position.forEach((value, axis) => {
              stretchPersistCallbackRef.current(dragData.targetId, 'position', axis, value, transformOptions);
            });
          } else {
            const position = dragData.isAsset && isGLBModel(targetObj)
              ? getGLBPlacementTarget(targetObj)
              : (dragData.isAsset ? (targetObj.position || [0, 0, 0]) : (targetObj.offset || [0, 0, 0]));
            position.forEach((value, axis) => {
              stretchPersistCallbackRef.current(dragData.targetId, 'position', axis, value);
            });
          }
        } else if (dragData.type === 'rotate') {
          if (dragData.isAsset && !isGLBModel(targetObj) && dragData.ifcRotationState) {
            const committed = commitIFCRotationState(targetObj, dragData.ifcRotationState);
            const rotationY = committed?.rotation?.[1] ?? dragData.ifcRotationState.currentRotationY ?? 0;
            stretchPersistCallbackRef.current(
              dragData.targetId,
              'rotation',
              1,
              rotationY,
              targetObj._assetMeta?.isNativeIsolation
                ? { matrixOverride: committed?.matrix || targetObj.matrix, preserveRuntimeTransform: true }
                : { preserveRuntimeTransform: true }
            );
          } else {
            const rotationY = dragData.isAsset && isGLBModel(targetObj)
              ? getGLBRotation(targetObj)[1]
              : (targetObj.rotation?.[1] || 0);
            stretchPersistCallbackRef.current(dragData.targetId, 'rotation', 1, rotationY);
          }
        } else {
          if (dragData.ifcResizeState && dragData.isAsset && isIFCModel(targetObj)) {
            const committed = commitIFCResize(targetObj, dragData.ifcResizeState);
            const currentScale = committed?.scale || dragData.ifcResizeState.currentScale || [1, 1, 1];
            const finalMatrix = committed?.matrix || targetObj.matrix;
            const isNativeIsolation = !!targetObj._assetMeta?.isNativeIsolation;
            dragData.ifcResizeState = null;
            dragData.currentScale = [...currentScale];
            dragData.axesList.forEach(({ axis }) => {
              stretchPersistCallbackRef.current(dragData.targetId, 'scale', axis, currentScale[axis], {
                ...(isNativeIsolation ? { matrixOverride: finalMatrix } : {}),
                preserveRuntimeTransform: true,
                scaleOverride: currentScale,
              });
            });
          } else {
            // GLBs are persisted through their normalized semantic scale. Do not
            // read it back from a raw matrix because that would reintroduce the
            // old matrix-vs-TRS conflict. Non-GLB assets keep the legacy matrix path.
            const currentScale = dragData.isAsset && isGLBModel(targetObj)
              ? (dragData.currentScale || getGLBScale(targetObj))
              : (() => {
                  const matrix = targetObj.matrix;
                  return matrix && matrix.length >= 11
                    ? [
                        Math.sqrt(matrix[0] * matrix[0] + matrix[1] * matrix[1] + matrix[2] * matrix[2]) || 1,
                        Math.sqrt(matrix[4] * matrix[4] + matrix[5] * matrix[5] + matrix[6] * matrix[6]) || 1,
                        Math.sqrt(matrix[8] * matrix[8] + matrix[9] * matrix[9] + matrix[10] * matrix[10]) || 1,
                      ]
                    : (targetObj.scale || [1, 1, 1]);
                })();

            if (dragData.isAsset && isGLBModel(targetObj)) {
              const finalTarget = getGLBPlacementTarget(targetObj);
              finalTarget.forEach((value, axis) => {
                const startValue = dragData.startPosition?.[axis] ?? value;
                if (Math.abs(value - startValue) > 1e-9) {
                  stretchPersistCallbackRef.current(dragData.targetId, 'position', axis, value);
                }
              });
            }

            dragData.axesList.forEach(({ axis }) => {
              stretchPersistCallbackRef.current(dragData.targetId, 'scale', axis, currentScale[axis]);
            });
          }
        }
      }
      
      stretchDragRef.current = null;
      isStretchingRef.current = false;
      setIsStretching(false);
      setActiveStretchData(null);
      canvas.style.cursor = '';
      viewer.cameraControl.active = true;

      buildStretchHandlesRef.current?.(stretchCtx, dragData.targetId, dragData.isAsset);
      setTimeout(() => {
        configureTransformHandles(transformModeRef.current);
      }, 0);
    };

    const onCanvasHoverMove = (e) => {
      if (!viewerAlive || viewerRef.current !== viewer || !viewer.scene?.models) return;
      if (isStretchingRef.current) return;
      if (isMeasuringRef.current && (measurementModeRef.current === 'point' || measurementModeRef.current === 'orthogonal')) return;
      if (!stretchHandlesRef.current.length) return;
      
      const canvasPos = [e.offsetX, e.offsetY];

      // Hover runs for every pointer movement. Xeokit can legitimately return
      // null when the pointer is over empty space, clipping gaps, or while the
      // scene is being updated. Treat that as a normal miss instead of allowing
      // the hover loop to throw and poison the rest of the interaction state.
      let pick = null;
      try {
        pick = viewer.scene.pick({ canvasPos, pickSurface: false }) || null;
      } catch (error) {
        // A transient pick failure must never break hover/transform controls.
        pick = null;
      }

      const pickedEntity = pick && pick.entity ? pick.entity : null;
      let meta = pickedEntity?._stretchMeta || null;

      let hoverEntity = pickedEntity && pickedEntity._stretchMeta === meta ? pickedEntity : null;
      if (!meta?.isStretchHandle && transformModeRef.current === 'move') {
        let moveHit = null;
        try {
          moveHit = projectMoveGizmoHit(canvasPos);
        } catch (error) {
          // Projection can briefly fail while camera/model state changes.
          // Hover should simply behave as a miss in that frame.
          moveHit = null;
        }
        meta = moveHit?.meta || null;
        hoverEntity = moveHit?.entity || null;
      }
      
      if (meta?.isStretchHandle) {
        if (hideTimeoutRef.current) {
          clearTimeout(hideTimeoutRef.current);
          hideTimeoutRef.current = null;
        }
        
        // Resize disclosure is click-driven. Hover only highlights the grip;
        // it must never reveal additional controls unexpectedly.

        if (hoverEntity && hoveredStretchMeshRef.current !== hoverEntity) {
          resetHoveredStretchHandle(hoveredStretchMeshRef, stretchAnimFramesRef);
          
          const hoverColor = brightenColor(meta.type === 'rotate' ? (meta.hoverColor || meta.color) : meta.color);
          if (meta.type === 'rotate') {
            const group = meta.rotationGroup || [hoverEntity];
            group.forEach(mesh => {
              const color = brightenColor(meta.hoverColor || meta.color);
              mesh.material.diffuse = color;
              mesh.material.emissive = color;
              mesh.material.opacity = 1.0;
            });
          } else {
            hoverEntity.material.diffuse = hoverColor;
            hoverEntity.material.emissive = hoverColor;
            animateHandleTo(hoverEntity, stretchAnimFramesRef, { opacity: 1, scale: STRETCH_HANDLE_HOVER_SCALE });
          }
          hoveredStretchMeshRef.current = hoverEntity;
        }
        
        if (meta.type === 'rotate') {
          canvas.style.cursor = 'grab';
          setActiveStretchData({ label: 'Drag to rotate', x: e.clientX, y: e.clientY });
        } else if (meta.type === 'move') {
          canvas.style.cursor = 'grab';
          setActiveStretchData({ label: 'Move • drag to reposition', x: e.clientX, y: e.clientY });
        } else {
          canvas.style.cursor = cursorForAxes(meta.axes);
          const axisLabel = (axis) => axis === 0 ? 'Width' : axis === 1 ? 'Height' : 'Depth';
          const label = Array.isArray(meta.axes) && meta.axes.length
            ? `Drag to resize ${meta.axes.map(({ axis }) => axisLabel(axis)).join(' + ')}`
            : 'Drag to resize';
          setActiveStretchData({ label, x: e.clientX, y: e.clientY });
        }
      } else {
        if (hoveredStretchMeshRef.current) {
          resetHoveredStretchHandle(hoveredStretchMeshRef, stretchAnimFramesRef);
        }
        setActiveStretchData(null);
        // Keep any click-revealed resize controls visible until another face
        // is clicked or the selection is cleared.
        canvas.style.cursor = '';

      }
    };
    
    // Intercept wheel events with { passive: false } so we can call
    // preventDefault() and stop the browser from scrolling the page.
    // We then drive a smooth pointer-targeted zoom through CameraManager.
    const onCanvasWheel = (e) => {
      const cameraManager = cameraManagerRef.current;
      if (!cameraManager) return;
      // Xeokit's native CameraControl wheel dolly is configured to a slower
      // indoor walking speed while a room is active. Do not run the custom
      // pointer-targeted orbit zoom in first-person mode.
      if (cameraManager.isRoomInteriorNavigating?.()) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      cameraManager.zoomToPointer(
        e.deltaY,
        [e.clientX - rect.left, e.clientY - rect.top],
      );
    };

    canvas.addEventListener('mousedown', onCanvasMouseDown, { capture: true });
    canvas.addEventListener('mousemove', onCanvasHoverMove);
    canvas.addEventListener('wheel', onCanvasWheel, { passive: false });
    document.addEventListener('mousemove', onDocMouseMove);
    document.addEventListener('mouseup', onDocMouseUp);
    
    viewer.cameraControl.on('pickedNothing', () => {
      if (!viewerAlive || viewerRef.current !== viewer || !viewer.scene?.models) return;
      if (placementModeRef.current) { setPlacementMode(null); return; }
      clearSelection();
      setSelectedObject(null);
      setSelectedAssetIdSafe(null);
      destroyStretchHandlesRef.current?.(stretchCtx);
      stretchDragRef.current = null;
      isStretchingRef.current = false;
      setIsStretching(false);
      setActiveStretchData(null);
      activeResizeFaceKeyRef.current = null;
      hideRevealedGroup(revealedFaceKeyRef, revealedHandlesRef, stretchAnimFramesRef);
      
      transformModeRef.current = 'move';
      setTransformMode('move');
      
      if (hideTimeoutRef.current) {
          clearTimeout(hideTimeoutRef.current);
          hideTimeoutRef.current = null;
      }
    });
    
    return () => {
      window.removeEventListener('keydown', onMultiSelectionKeyDown);
      canvas.removeEventListener('mousedown', onCanvasMouseDown, { capture: true });
      canvas.removeEventListener('mousemove', onCanvasHoverMove);
      canvas.removeEventListener('wheel', onCanvasWheel, { passive: false });
      document.removeEventListener('mousemove', onDocMouseMove);
      document.removeEventListener('mouseup', onDocMouseUp);
      destroyPointMeasurementPreview();
      try { measurementControlRef.current?.deactivate(); } catch (e) {}
      try { measurementControlRef.current?.destroy(); } catch (e) {}
      try { viewer.cameraControl.active = true; } catch (e) {}
      measurementControlRef.current = null;
      try { measurementsPluginRef.current?.destroy(); } catch (e) {}
      measurementsPluginRef.current = null;
      try { navCubeRef.current?.destroy(); } catch (e) {}
      navCubeRef.current = null;
      setMeasurementPhase('idle');
      viewerAlive = false;
      if (studioLightingFrame) {
        window.cancelAnimationFrame(studioLightingFrame);
        studioLightingFrame = 0;
      }
      try { studioLighting?.destroy?.(); } catch (_) {}
      studioLighting = null;
      // Stop new GLB loads from choosing the hybrid path before releasing its
      // listeners, shared WebGL renderer, cached textures and PMREM resources.
      setThreeGLBFurnitureRendererRuntimeActive(false);
      try { hybridGLBRenderer?.destroy?.(); } catch (error) {
        console.warn('[BIM Engine] Hybrid GLB renderer cleanup failed:', error?.message || error);
      }
      hybridGLBRenderer = null;
      canvasRef.current?.removeEventListener('webglcontextlost', handleWebGLContextLost, false);
      canvasRef.current?.removeEventListener('webglcontextrestored', handleWebGLContextRestored, false);
      ifcLoaderOwnerRef.current = null;
      try { disposeNativeIFCMaterialController(viewer); } catch (_) {}
      ifcAPIRef.current = null;
      loadersRef.current = {};
      cameraManagerRef.current = null;
      try { lightFixtureControllerRef.current?.destroy(); } catch (_) {}
      lightFixtureControllerRef.current = null;
      try { roomCeilingControllerRef.current?.destroy(); } catch (_) {}
      roomCeilingControllerRef.current = null;
      try { roomSelectionControllerRef.current?.destroy(); } catch (_) {}
      roomSelectionControllerRef.current = null;
      try { sketchGeometryControllerRef.current?.destroy(); } catch (_) {}
      sketchGeometryControllerRef.current = null;
      selectRoomBoundaryWallsRef.current = null;
      selectPlacedAssetRef.current = null;
      selectNativeElementRef.current = null;
      selectedRoomRef.current = null;
      viewerRef.current = null;
      try { viewer.destroy(); } catch (e) {}
    };
  }, []);

  const navCubeThemeInitializedRef = useRef(false);

  useEffect(() => {
    if (!viewerRef.current || !navCubeCanvasRef.current) return undefined;

    // The viewer bootstrap creates the first cube. Recreate only when the theme
    // actually changes so we do not duplicate the plugin during initial mount.
    if (!navCubeThemeInitializedRef.current) {
      navCubeThemeInitializedRef.current = true;
      return undefined;
    }

    try { navCubeRef.current?.destroy(); } catch (e) {}
    navCubeRef.current = new NavCubePlugin(viewerRef.current, {
      canvasElement: navCubeCanvasRef.current,
      ...getNavCubeTheme(isDarkMode),
    });

    return () => {
      // Do not destroy here on every render; the next theme change replaces it.
    };
  }, [isDarkMode]);

  useEffect(() => {
    if (viewerRef.current) {
      const control = viewerRef.current.cameraControl;
      const roomFocusEditing = cameraManagerRef.current?.isRoomFocusEditing?.() === true;
      control.navMode = navMode;
      control.active = true;
      // Orbit mode normally follows the pointer and uses SDK smart pivots.
      // Room Focus deliberately disables both so the selected room remains the
      // stable pivot; the CameraManager also constrains that pivot to the room.
      control.followPointer = navMode === 'orbit' && !roomFocusEditing;
      control.smartPivot = navMode === 'orbit' && !roomFocusEditing;
      if (navMode === 'firstPerson') control.constrainVertical = true;
    }
  }, [navMode]);

  useEffect(() => {
    if (!viewerRef.current) return;

    const generation = ++mainLoadGenerationRef.current;
    let cancelled = false;
    let activeReader = null;

    const isCurrentLoad = () => (
      !cancelled &&
      generation === mainLoadGenerationRef.current &&
      !!viewerRef.current
    );

    const clearScene = () => {
      if (viewerRef.current && viewerRef.current.scene) {
        Object.keys(viewerRef.current.scene.models).forEach(id => {
          try { viewerRef.current.scene.models[id].destroy(); } catch (e) {}
        });
      }
      currentModelRef.current = null;
      nativeEntityRefsRef.current.clear();
      // Clear the render boundary lock to wait for the new model
      isModelLoadedRef.current = false;
    };

    if (!file || !jobId || !fileName) {
      clearScene();
      setSelectedElements([]);
      selectedElementsRef.current = [];
      setMultiSelectMode(false);
      multiSelectModeRef.current = false;
      setSelectedObject(null);
      setSelectedAssetIdSafe(null);
      return;
    }

    clearScene();
    setSelectedElements([]);
    selectedElementsRef.current = [];
    setSelectedObject(null);
    setSelectedAssetIdSafe(null);
    const fileExtension = activeProject?.savedLayoutId
      ? 'ifc'
      : fileName.split('.').pop().toLowerCase();

    setIsLoading(true);
    const mainLoadEnd = perfTimer('BIM_ENGINE', 'main model load lifecycle', {
      jobId,
      fileName,
      fileExtension,
      fileSizeBytes: file?.size || null,
    });

    const waitForLoader = async (key) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (loadersRef.current[key]) return loadersRef.current[key];
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return null;
    };

    const loadMainModel = async (buffer) => {
      if (!isCurrentLoad()) return;
      const loadViewer = viewerRef.current;
      if (!loadViewer || !loadViewer.scene) {
        console.error('[BIM Engine] Aborting model load: viewer scene is unavailable.');
        setIsLoading(false);
        return;
      }

      const requiredLoader = fileExtension === 'ifc'
        ? 'ifc'
        : fileExtension === 'xkt'
          ? 'xkt'
          : (fileExtension === 'glb' || fileExtension === 'gltf')
            ? 'gltf'
            : null;

      const loaderWaitEnd = perfTimer('BIM_ENGINE', 'wait for main model loader', { jobId, requiredLoader });
      if (requiredLoader && !(await waitForLoader(requiredLoader))) {
        loaderWaitEnd({ loaded: false });
        if (isCurrentLoad()) {
          console.error(`[BIM Engine] Timed out waiting for ${requiredLoader} loader.`);
          mainLoadEnd({ completed: false, phase: 'loader-timeout' });
          setIsLoading(false);
        }
        return;
      }
      loaderWaitEnd({ loaded: true });

      if (!isCurrentLoad()) return;

      const ifcData = new Uint8Array(buffer);

      if (fileExtension === 'ifc' && loadersRef.current.ifc) {
        if (!isCurrentLoad()) return;
        if (ifcLoaderOwnerRef.current !== loadViewer) {
          console.error('[BIM Engine] Aborting IFC load: loader belongs to a stale viewer.');
          setIsLoading(false);
          return;
        }
        try {
          const ifcLoadCallEnd = perfTimer('BIM_ENGINE', 'IFC loader.load call', { jobId, bytes: ifcData.byteLength });
          currentModelRef.current = loadersRef.current.ifc.load({
            id: 'main_structure',
            ifc: ifcData,
            edges: true,
            globalizeCoordinates: false,
          });
          ifcLoadCallEnd({ modelId: currentModelRef.current?.id || null });
          const materialControllerEnd = perfTimer('BIM_ENGINE', 'configure native IFC material controller', { jobId });
          configureNativeIFCMaterialController(loadViewer, ifcAPIRef.current, ifcData, 'main_structure');
          materialControllerEnd({ completed: true });
        } catch (error) {
          console.error('[BIM Engine] IFC load failed:', error);
          currentModelRef.current = null;
          if (isCurrentLoad()) setIsLoading(false);
          return;
        }
      } else if (fileExtension === 'xkt' && loadersRef.current.xkt) {
        if (!isCurrentLoad()) return;
        currentModelRef.current = loadersRef.current.xkt.load({
          id: 'main_structure',
          xkt: buffer,
          edges: true,
        });
      } else if ((fileExtension === 'glb' || fileExtension === 'gltf') && loadersRef.current.gltf) {
        if (!isCurrentLoad()) return;
        const objectUrl = URL.createObjectURL(new Blob([buffer], {
          type: fileExtension === 'glb' ? 'model/gltf-binary' : 'model/gltf+json',
        }));
        currentModelRef.current = loadersRef.current.gltf.load({
          id: 'main_structure',
          src: objectUrl,
          // GLB furniture/visual models should retain their designed silhouette;
          // wire/edge emphasis remains available for IFC technical models.
          edges: false,
          // Follow glTF's doubleSided flag instead of showing every backface.
          backfaces: false,
          pbrEnabled: true,
          colorTextureEnabled: true,
        });
        currentModelRef.current.on('destroyed', () => URL.revokeObjectURL(objectUrl));
      } else {
        console.error(`[BIM Engine] No loader for main model type: ${fileExtension}`);
        setIsLoading(false);
        return;
      }

      if (!currentModelRef.current) {
        console.error('[BIM Engine] Loader did not create main_structure.');
        setIsLoading(false);
        return;
      }

      currentModelRef.current.on('loaded', async () => {
        perfLog('BIM_ENGINE', 'MAIN_MODEL_LOADED', {
          jobId,
          modelId: currentModelRef.current?.id || null,
          objectCount: Object.keys(loadViewer.scene.objects || {}).length,
          modelCount: Object.keys(loadViewer.scene.models || {}).length,
        });
        if (!isCurrentLoad()) {
          try { currentModelRef.current?.destroy(); } catch (e) {}
          return;
        }

        // Do not reconcile the scene until the server/local project state has
        // finished hydrating. Earlier versions could restore the initial empty state
        // first, then race a second restore against GLB loads when saved furniture
        // arrived a moment later. This is the core "Continue project lost assets"
        // regression.
        try {
          if (projectStateHydratedRef) {
            let attempts = 0;
            while (!projectStateHydratedRef.current && attempts < 300 && isCurrentLoad()) {
              await new Promise((resolve) => setTimeout(resolve, 50));
              attempts += 1;
            }
            if (!projectStateHydratedRef.current) {
              throw new Error('Timed out waiting for saved project state hydration. The scene was not restored from an empty snapshot.');
            }
          }

          if (!isCurrentLoad()) return;
          isModelLoadedRef.current = true;
          await restoreProjectStateToScene(projectStateRef.current);
          roomCeilingControllerRef.current?.sync(projectStateRef.current?.ceilingDesigns || projectStateRef.current?.ceilings || [], roomRegistryRef.current).catch((error) => {
            console.error('[BIM Engine] Could not sync restored room ceilings:', error);
          });
          const sketchResult = sketchGeometryControllerRef.current?.sync(projectStateRef.current?.sketchDocument);
          if (sketchResult?.errors?.length) {
            console.warn('[BIM Engine] Some manually authored sketch rooms could not be generated:', sketchResult.errors);
          }
          if (!isCurrentLoad()) return;

          mainLoadEnd({
            completed: true,
            finalModelId: currentModelRef.current?.id || null,
            sceneModels: Object.keys(loadViewer.scene.models || {}).length,
            sceneObjects: Object.keys(loadViewer.scene.objects || {}).length,
          });
          perfLog('BIM_ENGINE', 'LAYOUT_READY', {
            jobId,
            mainModelId: currentModelRef.current?.id || null,
            sceneModels: Object.keys(loadViewer.scene.models || {}).length,
            sceneObjects: Object.keys(loadViewer.scene.objects || {}).length,
          });
        } catch (error) {
          if (!isCurrentLoad()) return;
          mainLoadEnd({ completed: false, error: error?.message || String(error) });
          console.error('[BIM Engine] Failed while restoring layout state:', error);
        } finally {
          if (isCurrentLoad()) {
            // Frame native structure and restored catalogue furniture together.
            // Use a three-quarter overview rather than the default front elevation.
            const framed = cameraManagerRef.current?.overview(0.9);
            if (!framed) cameraManagerRef.current?.fitScene(0.9);
            setIsLoading(false);
          }
        }
      });
    };

    const reader = new FileReader();
    const readerEnd = perfTimer('BIM_ENGINE', 'read main model File into ArrayBuffer', {
      jobId,
      fileName,
      fileSizeBytes: file?.size || null,
    });
    activeReader = reader;
    reader.onload = (e) => {
      if (!isCurrentLoad()) return;
      readerEnd({ completed: true, bufferBytes: e?.target?.result?.byteLength || null });
      loadMainModel(e.target.result);
    };
    reader.onerror = () => {
      readerEnd({ completed: false, error: 'FileReader error' });
      if (isCurrentLoad()) {
        setIsLoading(false);
        mainLoadEnd({ completed: false, error: 'FileReader error' });
        console.error('[BIM Engine] Failed to read IFC/model file.');
      }
    };
    reader.readAsArrayBuffer(file);

    return () => {
      cancelled = true;
      if (activeReader && activeReader.readyState === FileReader.LOADING) {
        try { activeReader.abort(); } catch (e) {}
      }
      // Invalidate any loader work that is still awaiting a plugin or model event.
      if (generation === mainLoadGenerationRef.current) {
        mainLoadGenerationRef.current += 1;
      }
    };
  }, [jobId, file, fileName]);

  const toggleXRay = () => {
    const scene = viewerRef.current.scene;
    scene.setObjectsXRayed(scene.objectIds, !isXRay);
    setIsXRay(!isXRay);
  };

  const toggleClipping = () => {
    const nextState = !isClipping;
    if (nextState) {
      const aabb = viewerRef.current.scene.getAABB();
      const center = [
        (aabb[0] + aabb[3]) / 2,
        (aabb[1] + aabb[4]) / 2,
        (aabb[2] + aabb[5]) / 2,
      ];
      currentPlaneRef.current = sectionPlanesRef.current.createSectionPlane({
        id: 'activeSlice',
        pos: center,
        dir: [0, -1, 0],
      });
      sectionPlanesRef.current.showControl('activeSlice');
    } else {
      if (currentPlaneRef.current) { currentPlaneRef.current.destroy(); currentPlaneRef.current = null; }
    }
    setIsClipping(nextState);
  };

  const calibrationCtx = {
    file, jobId, activeProject,
    viewerRef, currentModelRef, globalScaleFactorRef, setSceneScaleFactor,
    measurementsPluginRef, setMeasurementsList, setIsLoading,
    loadersRef, projectStateRef, inspectNativeElement, transformFurnitureForCalibration,
    restoreProjectStateToScene, snapshotFurnitureMatrices,
    setSelectedAssetIdSafe,
    setSelectedObject,
    destroyStretchHandles: () => destroyStretchHandles(stretchCtx),
  };

  const assetCtx = {
    activeProject,
    file,
    jobId,
    viewerRef,
    currentModelRef,
    loadersRef,
    globalScaleFactorRef,
    loadingModelsRef,
    rememberNativeEntity,
    onIFCLoaded: registerNativeIsolationMaterialSource,
    setSelectedAssetId: setSelectedAssetIdSafe,
    setSelectedObject,
  };

  buildStretchHandlesRef.current = buildStretchHandles;
  destroyStretchHandlesRef.current = destroyStretchHandles;

  return {
    refs: { canvasRef, treeContainerRef, navCubeCanvasRef, viewerRef },
    state: {
      isLoading,
      isWebGLContextLost,
      isXRay,
      isClipping,
      navMode,
      selectedObject,
      selectedRoom,
      roomPickMode,
      selectedAssetId,
      selectedElements,
      multiSelectMode,
      placementMode,
      isMeasuring,
      measurementPhase,
      measurementMode,
      orthogonalConstraint,
      measurementHover,
      measurementsList,
      measurementUnit,
      snappingEnabled,
      axisBreakdownVisible,
      measurementDisplayMode,
      totalMeasuredLength: measurementsList.reduce((sum, m) => sum + m.lengthMeters, 0),
      sceneScaleFactor,
      isStretching,
      activeStretchData,
      transformMode,
      resizeSubmode,
    },
    actions: {
      toggleXRay,
      toggleClipping,
      setNavMode,
      setSelectedObject,
      selectRoom: (room, { openProperties = true } = {}) => {
        if (!room?.id) return false;
        updateRoomPickMode(false);
        clearSelection();
        selectedRoomRef.current = room;
        setSelectedRoom(room);
        roomSelectionControllerRef.current?.setSelectedRoom(room.id);
        if (openProperties) {
          setIsRightPanelOpen(true);
          setRightTab('properties');
        }
        return true;
      },
      syncRooms: (rooms) => roomSelectionControllerRef.current?.sync(rooms) || 0,
      setRoomPickMode: (enabled) => updateRoomPickMode(enabled),
      selectRoomBoundaryWalls: (room) => selectRoomBoundaryWallsRef.current?.(room) || 0,
      selectPlacedAsset: (instanceId) => selectPlacedAssetRef.current?.(instanceId) || false,
      selectNativeElement: (globalId) => selectNativeElementRef.current?.(globalId) || false,
      setSelectedAssetId: setSelectedAssetIdSafe,
      setSelectedElements,
      toggleMultiSelectMode,
      setMultiSelectMode: (value) => {
        multiSelectModeRef.current = !!value;
        setMultiSelectMode(!!value);
      },
      clearSelection,
      setPlacementMode,
      camera: {
        fitScene: () => cameraManagerRef.current?.fitScene(),
        overview: (duration) => { setNavMode('orbit'); return cameraManagerRef.current?.overview(duration); },
        focusSelected: () => {
          const selectedAsset = selectedAssetIdRef.current;
          if (selectedAsset) return cameraManagerRef.current?.focus(selectedAsset, true);
          if (selectedRoomRef.current) return cameraManagerRef.current?.focusRoom(selectedRoomRef.current, 'perspective');
          const selected = selectedObject?.id;
          if (selected) return cameraManagerRef.current?.focus(selected, false);
          return cameraManagerRef.current?.fitScene();
        },
        focusRoom: (room, mode = 'perspective', duration) => {
          const isPlan = mode === 'plan' || mode === 'ceiling-plan';
          setNavMode(isPlan ? 'planView' : 'orbit');
          return cameraManagerRef.current?.focusRoom(room, mode, duration);
        },
        // Room Focus is the orbit-editing camera; Walk remains a separate
        // first-person mode with its own polygon movement clamp.
        focusRoomForEditing: (room, options = {}) => {
          if (!room?.id) return false;
          setNavMode('orbit');
          return cameraManagerRef.current?.focusRoomForEditing(room, options) || false;
        },
        updateRoomFocusRoom: (room) => cameraManagerRef.current?.updateRoomFocusRoom(room) || false,
        enterRoom: (room, options = {}) => {
          if (!room?.id) return false;
          setNavMode('firstPerson');
          return cameraManagerRef.current?.enterRoom(room, options);
        },
        setRoomBoundaryLock: (enabled, room = null) => cameraManagerRef.current?.setRoomBoundaryLock(enabled, room),
        isRoomBoundaryLocked: () => cameraManagerRef.current?.isRoomBoundaryLocked?.() || false,
        exitRoom: (duration) => {
          setNavMode('orbit');
          return cameraManagerRef.current?.exitRoom(duration);
        },
        preset: (name) => {
          setNavMode(name === 'top' ? 'planView' : 'orbit');
          return cameraManagerRef.current?.preset(name);
        },
        setProjection: (projection) => cameraManagerRef.current?.setProjection(projection),
        zoom: (direction) => cameraManagerRef.current?.zoom(direction),
        getProjection: () => cameraManagerRef.current?.getProjection() || 'perspective',
        snapshot: () => cameraManagerRef.current?.snapshot(),
        restore: (snapshot) => cameraManagerRef.current?.restore(snapshot),
        reset: () => cameraManagerRef.current?.reset(),
      },
      loadIFCAssetIntoScene: async (i, s, t, r, options) => {
        loadingModelsRef.current.add(i);
        try {
          const loadOptions = options?.isNativeIsolation === true
            ? { ...options, onIFCLoaded: registerNativeIsolationMaterialSource }
            : options;
          const model = await loadIFCAssetIntoScene(loadersRef, globalScaleFactorRef, i, s, t, loadOptions);
          loadingModelsRef.current.delete(i);
          return model;
        } catch (err) {
          loadingModelsRef.current.delete(i);
          throw err;
        }
      },
      rememberNativeEntity: (entityId) => rememberNativeEntity(entityId),
      setNativeEntityVisibleForEdit,
      restoreNativeEntityVisibility: (entityId) => (
        restoreNativeEntityVisible(nativeEntityHistoryContext, entityId)
      ),
      getDropPosition: (c, a) => getDropPosition(viewerRef, projectStateRef, c, a),
      getWallSnapData: (c) => getWallSnapData(viewerRef, c),
      getWallHostData: (c, asset) => getWallHostData(viewerRef, c, asset || {}),
      getCeilingHostData: (c, asset) => getCeilingHostData(viewerRef, c, asset || {}),
      setLightFixtureEnabled: (instanceId, enabled) => {
        const model = viewerRef.current?.scene?.models?.[instanceId];
        if (!model?._assetMeta?.isLightFixture) return false;
        model._assetMeta.lightEnabled = !!enabled;
        return lightFixtureControllerRef.current?.setEnabled(model, !!enabled) ?? false;
      },
      setLightFixtureSettings: (instanceId, settings) => {
        const model = viewerRef.current?.scene?.models?.[instanceId];
        if (!model?._assetMeta?.isLightFixture) return false;
        return lightFixtureControllerRef.current?.setSettings(model, settings) ?? false;
      },
      previewRoomCeiling: (design) => roomCeilingControllerRef.current?.preview(design) ?? false,
      clearRoomCeilingPreview: () => roomCeilingControllerRef.current?.clearPreview(),
      syncSketchGeometry: (document) => sketchGeometryControllerRef.current?.sync(document)
        || { generatedRooms: 0, wallSegments: 0, errors: [] },
      syncRoomCeilings: (ceilings, roomRegistry) => {
        const controller = roomCeilingControllerRef.current;
        if (roomRegistry !== undefined) roomRegistryRef.current = roomRegistry;
        if (!controller) return Promise.reject(new Error('The 3D ceiling controller is not ready yet.'));
        return controller.sync(Array.isArray(ceilings) ? ceilings : [], roomRegistryRef.current);
      },
      getCeilingEntityIds: () => findCeilingEntities(viewerRef.current, currentModelRef.current).map((entity) => entity.id),
      setCeilingEntityVisibility: (entityIds, visible) => {
        const ids = new Set((Array.isArray(entityIds) ? entityIds : []).map(String));
        const entities = findCeilingEntities(viewerRef.current, currentModelRef.current)
          .filter((entity) => ids.has(String(entity.id)));
        entities.forEach((entity) => {
          const structurallyHidden = projectStateRef.current?.structural_edits?.[entity.id]?.visible === false;
          try { entity.visible = !!visible && !structurallyHidden; } catch (_) {}
        });
        return entities.length;
      },
      toggleMeasurementMode: () => toggleMeasurementMode(isMeasuring, setIsMeasuring, setPlacementMode, setSelectedObject, setSelectedAssetId, viewerRef),
      setMeasurementMode: setMeasurementInteractionMode,
      orthogonalConstraint,
      setOrthogonalConstraint: setOrthogonalMeasurementConstraint,
      clearMeasurements: () => clearMeasurements(measurementsPluginRef, setMeasurementsList),
      deleteMeasurement: (id) => deleteMeasurement(id, measurementsPluginRef, setMeasurementsList),
      scaleModelByMeasurement: (id, l) => scaleModelByMeasurement(calibrationCtx, id, l),
      calibrateWallHeight: (e, h) => calibrateWallHeight(calibrationCtx, e, h),
      flyToMeasurement: (m) => flyToMeasurement(viewerRef, m),
      toggleSnapping: () => toggleSnapping(measurementControlRef, snappingEnabled, setSnappingEnabled),
      toggleAxisBreakdown: () => toggleAxisBreakdown(measurementsPluginRef, axisBreakdownVisible, setAxisBreakdownVisible),
      setMeasurementUnit,
      setMeasurementDisplayMode,
      formatLength: (m) => formatLength(m, measurementUnit),
      updateNativeOffset: (id, ax, val) => updateNativeOffset(viewerRef, id, ax, val),
      updateDynamicTransform: (id, t, ax, val) => updateDynamicTransform(viewerRef, id, t, ax, val),
      updateStructuralTransform: (id, t, ax, val) => updateStructuralTransform(viewerRef, id, t, ax, val),
      isolateAndMakeMoveable: async (e, onA, uSE) => {
        const instanceId = await isolateAndMakeMoveable(assetCtx, e, onA, uSE);
        if (instanceId && viewerRef.current?.scene.models[instanceId]) {
          destroyStretchHandlesRef.current?.(stretchCtx);
          buildStretchHandlesRef.current?.(stretchCtx, instanceId, true);
          transformModeRef.current = 'move';
          setTransformMode('move');
        }
        return instanceId;
      },
      inspectNativeElement: (e) => inspectNativeElement(activeProject, e),
      getCursorWorldPosition: (c) => getCursorWorldPosition(viewerRef, c),
      setIsLoading,
      buildStretchHandles: (e, a) => buildStretchHandles(stretchCtx, e, a),
      destroyStretchHandles: () => destroyStretchHandles(stretchCtx),
      setStretchPersistCallback: (fn) => { stretchPersistCallbackRef.current = fn; },
      setTransformMode: (mode) => {
        if (!['select', 'move', 'rotate', 'stretch'].includes(mode)) return;

        if (mode === 'stretch' && transformModeRef.current !== 'stretch') {
          resizeSubmodeRef.current = 'face';
          setResizeSubmode('face');
        }

        transformModeRef.current = mode;

        // Toolbar actions can fire in the same tick as selection updates.
        // Rebuild the local gizmo set synchronously when needed so the chosen
        // tool always has real pickable handles before the next mouse event.
        if (mode !== 'select') {
          ensureSelectedAssetGizmos(mode);
        }

        setTransformMode(mode);
        requestAnimationFrame(() => ensureSelectedAssetGizmos(mode));
      },
      setResizeSubmode: (submode) => {
        if (!['face', 'edge', 'corner'].includes(submode)) return;
        resizeSubmodeRef.current = submode;
        setResizeSubmode(submode);
        if (transformModeRef.current === 'stretch') {
          configureTransformHandles('stretch');
        }
      },
    },
  };
};
