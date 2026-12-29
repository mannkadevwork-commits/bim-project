import { useState, useEffect, useRef, useCallback } from 'react';
import { applyMaterialDefinitionToSceneTarget as applySceneMaterial, applyMaterialDefinitionToObjects as applySceneMaterials, normalizeMaterialDefinition } from '../utils/materialScene';
import { generateGlbThumbnail } from '../utils/glbThumbnail';
import { perfFetch, perfLog, perfTimer } from '../utils/perfLogger';
import {
  HISTORY_COALESCE_MS,
  HISTORY_LIMIT,
  cloneProjectState,
  createInitialProjectState,
  projectStatesEqual,
  resolveProjectStateSaveArgument,
} from './projectHistory';
import { applyGLBPlacementTransform, getGLBPlacementTarget, getGLBRotation, getGLBScale, isGLBModel } from '../engine/assets/GLBAssetTransform';
import { markAssetTransformApplied } from '../engine/assets/assetTransformIdentity';
import { forwardYawDegrees, offsetWallHostPlacement, offsetSurfaceHostPlacement, resolveLoadedMountStandoff, resolveSurfaceMountRotation, rotateVectorAroundAxis, sanitizeWallHostRecord, sanitizeSurfaceHostRecord, validateWallMountedFootprint } from '../engine/placement/wallHostPlacement.mjs';
import { resolveMaterialTargetIdentity, resolveVisibleNativeIsolationSceneTarget } from '../engine/materialTargetIdentity.mjs';
import { normalizeSketchDocument, syncRoomPropertiesFromSketchDocument } from '../utils/sketchDocument.mjs';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

const projectRecoveryKey = (jobId) => `hci_recovery_${jobId}`;

const projectSnapshotMetaKey = (jobId) => `hci_state_meta_${jobId}`;

const readLocalProjectMetadata = (jobId) => {
  if (!jobId) return null;
  try {
    return JSON.parse(localStorage.getItem(projectSnapshotMetaKey(jobId)) || 'null');
  } catch (_) {
    return null;
  }
};

const rememberServerProjectRevision = (jobId, serverSavedAt, serverRevision) => {
  if (!jobId) return;
  try {
    const previous = readLocalProjectMetadata(jobId) || {};
    localStorage.setItem(projectSnapshotMetaKey(jobId), JSON.stringify({
      version: 2,
      updatedAt: Number(previous.updatedAt) || 0,
      serverSavedAt: Number(serverSavedAt) || 0,
      serverRevision: Number(serverRevision) || 0,
      confirmed: previous.confirmed === true,
    }));
  } catch (error) {
    console.warn('[ProjectSync] Could not remember server project revision:', error);
  }
};

const readLocalProjectSnapshot = (jobId) => {
  if (!jobId) return null;
  try {
    const raw = localStorage.getItem(`hci_state_${jobId}`);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (!state || typeof state !== 'object') return null;
    const meta = readLocalProjectMetadata(jobId);
    return {
      state,
      // updatedAt is a monotonic client-side revision, not the server file mtime.
      updatedAt: Number(meta?.updatedAt) || 0,
      serverSavedAt: Number(meta?.serverSavedAt) || 0,
      serverRevision: Number(meta?.serverRevision) || 0,
      confirmed: meta?.confirmed === true,
    };
  } catch (error) {
    console.warn('[ProjectSync] Local project snapshot is unreadable:', error);
    return null;
  }
};

const writeLocalProjectSnapshot = (jobId, state) => {
  if (!jobId || !state) return 0;
  const previous = readLocalProjectSnapshot(jobId);
  const previousMeta = readLocalProjectMetadata(jobId) || {};
  const updatedAt = Math.max(
    Date.now(),
    (Number(previous?.updatedAt) || Number(previousMeta.updatedAt) || 0) + 1,
    (Number(previous?.serverRevision) || Number(previousMeta.serverRevision) || 0) + 1,
  );
  try {
    // Keep the raw-state key for compatibility with projects saved by older builds.
    localStorage.setItem(`hci_state_${jobId}`, JSON.stringify(state));
    localStorage.setItem(projectSnapshotMetaKey(jobId), JSON.stringify({
      version: 2,
      updatedAt,
      serverSavedAt: Number(previous?.serverSavedAt) || Number(previousMeta.serverSavedAt) || 0,
      serverRevision: Number(previous?.serverRevision) || Number(previousMeta.serverRevision) || 0,
      confirmed: false,
    }));
  } catch (error) {
    console.warn('[ProjectSync] Local project snapshot could not be written:', error);
  }
  return updatedAt;
};

const acknowledgeLocalProjectSnapshot = (jobId, state, clientRevision, serverSavedAt, serverRevision) => {
  if (!jobId || !state || !Number.isFinite(Number(clientRevision))) return;
  try {
    const local = readLocalProjectSnapshot(jobId);
    if (!local?.state || Number(local.updatedAt) !== Number(clientRevision) || !projectStatesEqual(
      normalizeProjectStatePayload(local.state),
      normalizeProjectStatePayload(state),
    )) return;
    localStorage.setItem(projectSnapshotMetaKey(jobId), JSON.stringify({
      version: 2,
      updatedAt: Number(clientRevision),
      serverSavedAt: Number(serverSavedAt) || 0,
      serverRevision: Number(serverRevision) || Number(clientRevision) || 0,
      confirmed: true,
    }));
  } catch (error) {
    console.warn('[ProjectSync] Could not acknowledge local snapshot:', error);
  }
};

const readProjectRecovery = (jobId) => {
  if (!jobId) return null;
  try {
    const raw = localStorage.getItem(projectRecoveryKey(jobId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.version === 1 && parsed?.state && typeof parsed.state === 'object'
      ? parsed
      : null;
  } catch (error) {
    console.warn('[ProjectSync] Could not read the local project recovery journal:', error);
    return null;
  }
};

const writeProjectRecovery = (jobId, state, error, clientRevision = 0) => {
  if (!jobId || !state) return false;
  try {
    localStorage.setItem(projectRecoveryKey(jobId), JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      clientRevision: Number(clientRevision) || 0,
      state: cloneProjectState(state),
      error: error?.message || String(error || 'Project save was not confirmed.'),
    }));
    return true;
  } catch (storageError) {
    console.error('[ProjectSync] Unable to write a local recovery journal:', storageError);
    return false;
  }
};

const clearProjectRecoveryIfMatches = (jobId, savedState) => {
  const recovery = readProjectRecovery(jobId);
  if (!recovery) return;
  if (!projectStatesEqual(recovery.state, savedState)) return;
  try { localStorage.removeItem(projectRecoveryKey(jobId)); }
  catch (error) { console.warn('[ProjectSync] Could not clear confirmed recovery journal:', error); }
};

const normalizeProjectStatePayload = (value) => ({
  materials: value?.materials || {},
  furniture: sanitizePersistedFurniture(value?.furniture || []),
  structural_edits: value?.structural_edits || {},
  sketchDocument: normalizeSketchDocument(value?.sketchDocument),
  roomProperties: value?.roomProperties && typeof value.roomProperties === 'object' && !Array.isArray(value.roomProperties)
    ? Object.fromEntries(Object.entries(value.roomProperties).map(([roomId, properties]) => [
        String(roomId),
        {
          ...(typeof properties?.name === 'string' ? { name: properties.name.slice(0, 120) } : {}),
          ...(typeof properties?.type === 'string' ? { type: properties.type.slice(0, 48) } : {}),
        },
      ]))
    : {},
  ceiling_hidden_entity_ids: Array.isArray(value?.ceiling_hidden_entity_ids)
    ? value.ceiling_hidden_entity_ids.map(String).filter(Boolean)
    : [],
  // Canonical V2 field. Legacy `ceilings[]` is retained as a read/write alias
  // during the migration window so older editor builds can still reopen projects.
  ceilingDesigns: Array.isArray(value?.ceilingDesigns)
    ? value.ceilingDesigns.filter((item) => item && typeof item === 'object')
    : (Array.isArray(value?.ceilings) ? value.ceilings.filter((item) => item && typeof item === 'object').map((item) => ({
        schemaVersion: 1,
        id: item.id,
        roomId: item.roomId,
        levelId: item.levelId || null,
        kind: 'flat',
        boundary: item.boundary || { outer: (item.polygon || []).map((point) => ({ x: Number(point.x), z: Number(point.z) })), holes: [] },
        elevation: { structuralY: Number(item.structuralY ?? item.elevation ?? 0), drop: Number(item.drop || 0), finishedBottomY: Number(item.finishedBottomY ?? item.elevation ?? 0), thickness: Number(item.thickness) || 0.05, unit: 'm' },
        parameters: item.parameters || { perimeterInset: 0, profileDepth: 0, coveWidth: 0 },
        finish: item.finish || { kind: 'color', color: item.color || '#F3F1EB', materialId: null },
        visible: item.visible !== false,
        analysis: { elevationSource: item.elevationSource || 'legacy', confidence: Number(item.confidence) || 0 },
        revision: 1,
      })) : []),
  ceilings: Array.isArray(value?.ceilingDesigns)
    ? value.ceilingDesigns
    : (Array.isArray(value?.ceilings) ? value.ceilings.filter((item) => item && typeof item === 'object') : []),
  sceneFrame: {
    schemaVersion: 1,
    revision: Number.isFinite(value?.sceneFrame?.revision) ? value.sceneFrame.revision : 0,
    modelToScene: Array.isArray(value?.sceneFrame?.modelToScene) &&
      value.sceneFrame.modelToScene.length === 16 &&
      value.sceneFrame.modelToScene.every(Number.isFinite)
      ? value.sceneFrame.modelToScene
      : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    geometryScaleAppliedToIfc: value?.sceneFrame?.geometryScaleAppliedToIfc === true,
    sourceLengthUnit: value?.sceneFrame?.sourceLengthUnit || 'unknown',
    ...(value?.sceneFrame?.calibrationScale ? { calibrationScale: value.sceneFrame.calibrationScale } : {}),
  },
  scene_calibration: value?.scene_calibration || { scaleFactor: { x: 1, y: 1, z: 1 } },
});

const inferFileType = (url, explicitType) => {
  if (explicitType) return String(explicitType).toLowerCase();
  const clean = String(url || '').split('?')[0].split('#')[0];
  const ext = clean.split('.').pop()?.toLowerCase();
  return ['ifc', 'glb', 'gltf', 'xkt'].includes(ext) ? ext : 'ifc';
};

const sanitizePersistedFurniture = (items) => (Array.isArray(items) ? items : []).map((item) => {
  if (!item || typeof item !== 'object') return item;
  const type = inferFileType(item.src || item.url, item.fileType || item.file_type);
  if (type === 'glb' || type === 'gltf' || item.isNativeIsolation) return item;
  // Standalone catalogue IFCs keep their semantic position/rotation/scale
  // contract. Drop only obsolete raw matrices from those items.
  const { matrix: _legacyMatrix, ...semanticItem } = item;
  return semanticItem;
});



const MOCK_ROOM_TEMPLATES = [
  {
    id: 'room_master_bedroom',
    name: 'Master Bedroom Setup',
    description: 'Double bed with wardrobes and side tables.',
    items: [
      { id: 'bed_double', name: 'Master Bed', url: '/assets/bed_master.ifc', position: [2, 0, -3], rotation: [0, 90, 0] },
      { id: 'wardrobe', name: 'Wardrobe', url: '/assets/wardrobe.ifc', position: [4, 0, -3], rotation: [0, 0, 0] },
      { id: 'side_table', name: 'Side Table', url: '/assets/side_table.ifc', position: [2, 0, -1.5], rotation: [0, 0, 0] },
    ]
  },
  {
    id: 'room_living',
    name: 'Living Room Setup',
    description: 'Sofa set, center table, and TV unit.',
    items: [
      { id: 'sofa_3seater', name: 'Main Sofa', url: '/assets/sofa.ifc', position: [-2, 0, 2], rotation: [0, 0, 0] },
      { id: 'tv_unit', name: 'TV Unit', url: '/assets/tv_unit.ifc', position: [-2, 0, 5], rotation: [0, 180, 0] },
      { id: 'coffee_table', name: 'Coffee Table', url: '/assets/coffee_table.ifc', position: [-1, 0, 3.5], rotation: [0, 0, 0] },
    ]
  }
];

export const useProjectSync = (activeProject) => {
  const { file, jobId } = activeProject || {};
  const [projectState, setProjectState] = useState(createInitialProjectState);

  // Bounded in-memory editor history. The current project state is still persisted
  // through the existing save pipeline; history is only the undo/redo command stack.
  const historyPastRef = useRef([]);
  const historyFutureRef = useRef([]);
  const historyTransactionRef = useRef(null);
  const lastHistoryMutationRef = useRef(null);
  const historyApplyingRef = useRef(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const projectStateRef = useRef(projectState);
  const projectStateLoadCommitPerfRef = useRef(null);
  const projectStateHydratedRef = useRef(false);
  
  const [availableAssets, setAvailableAssets] = useState([]);
  const [availableLayouts, setAvailableLayouts] = useState([]);
  const [savedLayouts, setSavedLayouts] = useState([]);
  const [savedLayoutsLoading, setSavedLayoutsLoading] = useState(false);
  const [savedLayoutsError, setSavedLayoutsError] = useState(null);
  const [layoutsLoading, setLayoutsLoading] = useState(false);
  const [layoutsError, setLayoutsError] = useState(null);
  const [homeTemplates, setHomeTemplates] = useState(MOCK_ROOM_TEMPLATES);
  const [saveStatus, setSaveStatus] = useState('saved');
  const [lastSavedTime, setLastSavedTime] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const [customColor, setCustomColor] = useState('#ffffff');

  // Concurrency controls for saving
  const isSavingRef = useRef(false);
  const pendingSaveRef = useRef(null);

  useEffect(() => { projectStateRef.current = projectState; }, [projectState]);


  const bumpHistoryRevision = () => setHistoryRevision(value => value + 1);

  const resetHistory = () => {
    historyPastRef.current = [];
    historyFutureRef.current = [];
    historyTransactionRef.current = null;
    lastHistoryMutationRef.current = null;
    bumpHistoryRevision();
  };

  const commitHistoryState = (previousState, coalesceKey = null) => {
    if (projectStatesEqual(previousState, projectStateRef.current)) return;

    const now = performance.now();
    const last = lastHistoryMutationRef.current;
    const shouldCoalesce = Boolean(
      coalesceKey &&
      last?.key === coalesceKey &&
      now - last.at <= HISTORY_COALESCE_MS &&
      historyPastRef.current.length > 0
    );

    if (!shouldCoalesce) {
      historyPastRef.current.push(cloneProjectState(previousState));
      if (historyPastRef.current.length > HISTORY_LIMIT) {
        historyPastRef.current.splice(0, historyPastRef.current.length - HISTORY_LIMIT);
      }
    }

    historyFutureRef.current = [];
    lastHistoryMutationRef.current = { key: coalesceKey, at: now };
    bumpHistoryRevision();
  };

  const setProjectStateTracked = (nextOrUpdater, options = {}) => {
    const { history = true, coalesceKey = null } = options;
    const previousState = projectStateRef.current;
    const nextState = typeof nextOrUpdater === 'function'
      ? nextOrUpdater(previousState)
      : nextOrUpdater;

    if (nextState === undefined || projectStatesEqual(previousState, nextState)) {
      return false;
    }

    projectStateRef.current = nextState;
    setProjectState(nextState);

    if (!history) {
      lastHistoryMutationRef.current = null;
      return true;
    }

    if (history && !historyApplyingRef.current) {
      if (historyTransactionRef.current) {
        historyTransactionRef.current.changed = true;
        lastHistoryMutationRef.current = null;
      } else {
        commitHistoryState(previousState, coalesceKey);
      }
    }

    return true;
  };

  const beginHistoryTransaction = (label = 'edit') => {
    const active = historyTransactionRef.current;
    if (active) {
      active.depth += 1;
      return;
    }

    historyTransactionRef.current = {
      label,
      depth: 1,
      changed: false,
      before: cloneProjectState(projectStateRef.current),
    };
    lastHistoryMutationRef.current = null;
    // Re-render toolbar consumers so Undo/Redo are visibly disabled for the
    // duration of an async composite edit (door insertion, grouped deletion, etc.).
    bumpHistoryRevision();
  };

  const endHistoryTransaction = () => {
    const active = historyTransactionRef.current;
    if (!active) return false;

    active.depth -= 1;
    if (active.depth > 0) return active.changed;

    historyTransactionRef.current = null;
    bumpHistoryRevision();
    if (!active.changed || projectStatesEqual(active.before, projectStateRef.current)) {
      return false;
    }

    historyPastRef.current.push(cloneProjectState(active.before));
    if (historyPastRef.current.length > HISTORY_LIMIT) {
      historyPastRef.current.splice(0, historyPastRef.current.length - HISTORY_LIMIT);
    }
    historyFutureRef.current = [];
    lastHistoryMutationRef.current = null;
    return true;
  };

  // Abort an in-flight composite action without polluting the undo stack.
  // This is used by asynchronous operations such as Door Insert/Unlock, where
  // several scene/state mutations may happen before the backend operation finishes.
  const cancelHistoryTransaction = () => {
    const active = historyTransactionRef.current;
    if (!active) return false;

    const shouldRestore = !projectStatesEqual(active.before, projectStateRef.current);
    historyApplyingRef.current = true;
    historyTransactionRef.current = null;
    lastHistoryMutationRef.current = null;
    if (shouldRestore) {
      const restoredState = cloneProjectState(active.before);
      projectStateRef.current = restoredState;
      setProjectState(restoredState);
    }
    historyApplyingRef.current = false;
    bumpHistoryRevision();
    return shouldRestore;
  };

  const undo = () => {
    if (historyApplyingRef.current || historyTransactionRef.current || !historyPastRef.current.length) {
      return false;
    }

    const previousState = historyPastRef.current.pop();
    const currentState = cloneProjectState(projectStateRef.current);
    historyFutureRef.current.push(currentState);
    historyApplyingRef.current = true;
    historyTransactionRef.current = null;
    lastHistoryMutationRef.current = null;
    projectStateRef.current = previousState;
    setProjectState(previousState);
    historyApplyingRef.current = false;
    bumpHistoryRevision();
    return true;
  };

  const redo = () => {
    if (historyApplyingRef.current || historyTransactionRef.current || !historyFutureRef.current.length) {
      return false;
    }

    const nextState = historyFutureRef.current.pop();
    const currentState = cloneProjectState(projectStateRef.current);
    historyPastRef.current.push(currentState);
    if (historyPastRef.current.length > HISTORY_LIMIT) {
      historyPastRef.current.splice(0, historyPastRef.current.length - HISTORY_LIMIT);
    }
    historyApplyingRef.current = true;
    historyTransactionRef.current = null;
    lastHistoryMutationRef.current = null;
    projectStateRef.current = nextState;
    setProjectState(nextState);
    historyApplyingRef.current = false;
    bumpHistoryRevision();
    return true;
  };

  useEffect(() => {
    if (projectStateLoadCommitPerfRef.current == null || !jobId) return;
    const startedAt = projectStateLoadCommitPerfRef.current;
    projectStateLoadCommitPerfRef.current = null;
    perfLog('PROJECT_SYNC', 'PROJECT_STATE_REACT_COMMITTED', {
      jobId,
      durationMs: Number((performance.now() - startedAt).toFixed(1)),
      materials: Object.keys(projectState.materials || {}).length,
      furniture: Array.isArray(projectState.furniture) ? projectState.furniture.length : 0,
    });
  }, [projectState, jobId]);

  // 1. LOAD: Fetch initial project state & asset catalog on startup
  useEffect(() => {
    const syncEnd = perfTimer('PROJECT_SYNC', 'schedule project/layout data loads', {
      jobId: jobId || null,
      fileName: file?.name || null,
    });
    resetHistory();
    projectStateHydratedRef.current = false;
    if (file && jobId) {
      setProjectStateTracked(createInitialProjectState(), { history: false });

      const loadStateStartedAt = performance.now();
      perfLog('PROJECT_SYNC', 'START project state load', { jobId });
      perfFetch('PROJECT_SYNC', 'project state', `${API_BASE_URL}/api/projects/${jobId}/load`)
        .then(res => {
          if (!res.ok) throw new Error('Failed to load from server');
          const status = res.status;
          return res.json().then(data => ({ status, data }));
        })
        .then(({ status, data }) => {
          perfLog('PROJECT_SYNC', 'END project state load', {
            jobId,
            status,
            durationMs: Number((performance.now() - loadStateStartedAt).toFixed(1)),
            materials: Object.keys(data?.materials || {}).length,
            furniture: Array.isArray(data?.furniture) ? data.furniture.length : 0,
            structuralEdits: Object.keys(data?.structural_edits || {}).length,
          });
          if (data) {
            const serverState = normalizeProjectStatePayload(data);
            const recovery = readProjectRecovery(jobId);
            const localSnapshot = readLocalProjectSnapshot(jobId);
            const serverSavedAt = Number(data?._persistence?.savedAt) || 0;
            const serverClientRevision = Number(data?._persistence?.clientRevision) || serverSavedAt;
            let stateToHydrate = serverState;

            if (recovery?.state) {
              const recoveredState = normalizeProjectStatePayload(recovery.state);
              const recoveryRevision = Number(recovery.clientRevision) || Number(recovery.updatedAt) || 0;
              const recoveryIsNewer = recoveryRevision > serverClientRevision;
              if (!projectStatesEqual(recoveredState, serverState) && recoveryIsNewer) {
                stateToHydrate = recoveredState;
                setToastMessage('Recovered your latest unsaved edits. Syncing them to the server again.');
              } else {
                // A recovery journal from an older failed request must not replace
                // a newer server snapshot. Drop it once the server is authoritative.
                try { localStorage.removeItem(projectRecoveryKey(jobId)); } catch (_) {}
              }
            } else if (localSnapshot?.state) {
              const localState = normalizeProjectStatePayload(localSnapshot.state);
              const differs = !projectStatesEqual(localState, serverState);
              const isNewerLocalSnapshot = localSnapshot.updatedAt > 0 &&
                localSnapshot.updatedAt > serverClientRevision;
              // Backwards-compatible recovery for older versions, which wrote
              // hci_state_<jobId> before awaiting the server but did not timestamp
              // that snapshot. Recover only the clear data-loss case (server has
              // zero furniture while local has one or more placed items).
              const legacyFurnitureRecovery = localSnapshot.updatedAt === 0 &&
                (serverState.furniture || []).length === 0 &&
                (localState.furniture || []).length > 0;

              if (differs && (isNewerLocalSnapshot || legacyFurnitureRecovery)) {
                stateToHydrate = localState;
                console.warn('[ProjectSync] Recovering a newer local project snapshot over an older server snapshot.', {
                  jobId,
                  localFurniture: localState.furniture.length,
                  serverFurniture: serverState.furniture.length,
                  localUpdatedAt: localSnapshot.updatedAt,
                  serverSavedAt,
                  serverClientRevision,
                });
                setToastMessage('Recovered newer local furniture changes and syncing them to the server.');
              }
            }

            rememberServerProjectRevision(jobId, serverSavedAt, serverClientRevision);
            projectStateLoadCommitPerfRef.current = performance.now();
            setProjectStateTracked(stateToHydrate, { history: false });
            resetHistory();
            projectStateHydratedRef.current = true;
          }
        })
        .catch((loadError) => {
          console.error('[ProjectSync] Server project load failed; attempting local recovery:', loadError);
          const recovery = readProjectRecovery(jobId);
          let localState = null;
          if (!recovery?.state) {
            try {
              localState = readLocalProjectSnapshot(jobId)?.state || null;
            } catch (storageError) {
              console.warn('[ProjectSync] Browser storage is unavailable during recovery:', storageError);
            }
          }

          if (recovery?.state || localState) {
            try {
              const parsed = recovery?.state ? recovery.state : localState;
              setProjectStateTracked(normalizeProjectStatePayload(parsed), { history: false });
              if (recovery?.state) {
                setToastMessage('Restored your last local recovery snapshot because the server project could not be loaded.');
              } else {
                setToastMessage('Server project could not be loaded. Restored the last browser-saved project state.');
              }
              resetHistory();
              projectStateHydratedRef.current = true;
            } catch (e) {
              console.warn('[ProjectSync] Failed to parse local state, starting fresh:', e);
              projectStateHydratedRef.current = true;
            }
          } else {
            // Always allow the editor to hydrate even if both remote loading and
            // browser recovery fail. The UI can now expose the save error instead
            // of remaining indefinitely in a loading state.
            projectStateHydratedRef.current = true;
            setSaveStatus('error');
            setToastMessage('Could not load this project or access a local recovery snapshot. Check the backend before making new edits.');
          }
        });
    } else {
      setProjectStateTracked(createInitialProjectState(), { history: false });
      projectStateHydratedRef.current = false;
    }

    perfFetch('PROJECT_SYNC', 'asset catalog', `${API_BASE_URL}/api/assets`)
      .then(res => res.json())
      .then(data => {
        perfLog('PROJECT_SYNC', 'asset catalog populated', { count: Array.isArray(data) ? data.length : 0 });
        setAvailableAssets(data);
      })
      .catch(err => console.error('[ProjectSync] Failed to load asset catalog:', err));

    setLayoutsLoading(true);
    setLayoutsError(null);
    perfFetch('PROJECT_SYNC', 'predefined layouts', `${API_BASE_URL}/api/layouts`)
      .then(res => {
        if (!res.ok) throw new Error(`Failed to load layouts (${res.status})`);
        return res.json();
      })
      .then(data => {
        const layouts = Array.isArray(data?.layouts) ? data.layouts : [];
        perfLog('PROJECT_SYNC', 'predefined layouts populated', { count: layouts.length });
        setAvailableLayouts(layouts);
      })
      .catch(err => {
        console.error('[ProjectSync] Failed to load predefined layouts:', err);
        setLayoutsError(err.message);
        setAvailableLayouts([]);
      })
      .finally(() => setLayoutsLoading(false));

    if (jobId) {
      setSavedLayoutsLoading(true);
      setSavedLayoutsError(null);
      perfFetch('PROJECT_SYNC', 'saved layouts list', `${API_BASE_URL}/api/saved-layouts`, { cache: 'no-store' })
        .then(res => {
          if (!res.ok) throw new Error(`Failed to load saved layouts (${res.status})`);
          return res.json();
        })
        .then(data => {
          const layouts = Array.isArray(data?.layouts) ? data.layouts.map(normalizeSavedLayout) : [];
          perfLog('PROJECT_SYNC', 'saved layouts populated', { count: layouts.length });
          setSavedLayouts(layouts);
        })
        .catch(err => {
          console.error('[ProjectSync] Failed to load saved layouts:', err);
          setSavedLayoutsError(err.message);
        })
        .finally(() => setSavedLayoutsLoading(false));
    } else {
      setSavedLayouts([]);
      setSavedLayoutsLoading(false);
      setSavedLayoutsError(null);
    }
    syncEnd({ completed: true });
  }, [file, jobId]);

  // 2. AUTO-SAVE: serialize autosave, explicit save and calibration snapshots.
  // Each queued snapshot carries a monotonic client revision. The backend rejects
  // stale writes, so an old in-flight request cannot overwrite a newer project.
  const processSaveQueue = async () => {
    if (isSavingRef.current || !pendingSaveRef.current) return;

    const request = pendingSaveRef.current;
    const { targetJobId, waiters = [] } = request;
    // Defensively recover from any stale queue entry created by a caller that
    // accidentally forwarded a DOM/React event as the state override.
    const state = resolveProjectStateSaveArgument(request.state, projectStateRef.current);
    const clientRevision = request.state === state && Number(request.clientRevision)
      ? Number(request.clientRevision)
      : writeLocalProjectSnapshot(targetJobId, state);
    pendingSaveRef.current = null;
    isSavingRef.current = true;
    setSaveStatus('saving');
    let savedAt = null;

    try {
      const response = await fetch(`${API_BASE_URL}/api/projects/${targetJobId}/save`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HCI-Project-Revision': String(clientRevision),
        },
        body: JSON.stringify(state),
      });
      const saveReceipt = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = saveReceipt?.error || `Project save failed (${response.status})`;
        throw new Error(detail);
      }
      savedAt = saveReceipt?.savedAt;
      setSaveStatus('saved');
      setLastSavedTime(new Date());
      if (!pendingSaveRef.current && projectStatesEqual(state, projectStateRef.current)) {
        acknowledgeLocalProjectSnapshot(
          targetJobId,
          state,
          clientRevision,
          savedAt,
          saveReceipt?.clientRevision,
        );
        clearProjectRecoveryIfMatches(targetJobId, state);
      }
      waiters.forEach((waiter) => waiter.resolve({
        success: true,
        savedAt,
        clientRevision: saveReceipt?.clientRevision || clientRevision,
      }));
    } catch (error) {
      const pending = pendingSaveRef.current?.targetJobId === targetJobId
        ? pendingSaveRef.current
        : null;
      const local = readLocalProjectSnapshot(targetJobId);
      const useLocalRecovery = !!local && local.updatedAt > clientRevision && !pending;
      const recoveryState = pending?.state || (useLocalRecovery ? local.state : state);
      const recoveryRevision = pending?.clientRevision || (useLocalRecovery ? local.updatedAt : clientRevision);
      writeProjectRecovery(targetJobId, recoveryState, error, recoveryRevision);
      console.error('[ProjectSync] Cloud save failed; local recovery snapshot preserved when browser storage permits:', error);
      setSaveStatus('error');
      waiters.forEach((waiter) => waiter.reject(error));
    } finally {
      isSavingRef.current = false;
      if (pendingSaveRef.current) void processSaveQueue();
    }
  };

  useEffect(() => {
    if (!jobId || !projectStateHydratedRef.current) return;

    // Persist locally before any network queue work. A browser refresh during an
    // in-flight request can recover the latest furniture list and transforms.
    const clientRevision = writeLocalProjectSnapshot(jobId, projectState);
    setSaveStatus('unsaved');
    const previousWaiters = pendingSaveRef.current?.targetJobId === jobId
      ? (pendingSaveRef.current.waiters || [])
      : [];
    pendingSaveRef.current = {
      state: projectState,
      targetJobId: jobId,
      clientRevision,
      waiters: previousWaiters,
    };
    void processSaveQueue();
  }, [projectState, jobId]);

  const saveNow = (stateOverride) => {
    if (!jobId) return Promise.reject(new Error('No active project is available.'));
    // React passes a click/key event to handlers wired directly to onClick/onKeyDown.
    // Never treat that event (or a DOM node) as a project-state override.
    const stateToSave = resolveProjectStateSaveArgument(stateOverride, projectStateRef.current);
    const clientRevision = writeLocalProjectSnapshot(jobId, stateToSave);
    return new Promise((resolve, reject) => {
      const previousPending = pendingSaveRef.current?.targetJobId === jobId
        ? pendingSaveRef.current
        : null;
      pendingSaveRef.current = {
        state: stateToSave,
        targetJobId: jobId,
        clientRevision,
        waiters: [...(previousPending?.waiters || []), { resolve, reject }],
      };
      if (!isSavingRef.current) void processSaveQueue();
    });
  };

  const normalizeSavedLayout = (layout) => {
    if (!layout) return layout;
    const resolveUrl = (value) => {
      if (!value) return value;
      try { return new URL(value, API_BASE_URL).toString(); }
      catch { return value; }
    };
    // Asset URLs belong to the backend, but the walkthrough is a React route.
    // Resolving walkthroughUrl against API_BASE_URL would incorrectly navigate
    // to the Express server (for example /walkthrough/:jobId), which returns
    // `Cannot GET` because that route exists in the frontend router.
    const walkthroughUrl = layout.walkthroughUrl
      ? (String(layout.walkthroughUrl).startsWith('http')
        ? String(layout.walkthroughUrl)
        : `${window.location.origin}${String(layout.walkthroughUrl).startsWith('/') ? '' : '/'}${String(layout.walkthroughUrl)}`)
      : layout.walkthroughUrl;

    return {
      ...layout,
      thumbnailUrl: resolveUrl(layout.thumbnailUrl),
      modelUrl: resolveUrl(layout.modelUrl),
      walkthroughUrl,
    };
  };

  const refreshSavedLayouts = async () => {
    if (!jobId) return [];
    const response = await fetch(
      `${API_BASE_URL}/api/saved-layouts`,
      { cache: 'no-store' }
    );
    if (!response.ok) throw new Error(`Failed to refresh saved layouts (${response.status})`);
    const data = await response.json();
    const layouts = Array.isArray(data?.layouts) ? data.layouts.map(normalizeSavedLayout) : [];
    setSavedLayouts(layouts);
    return layouts;
  };

  const saveRenderedLayout = async (metadata, renderResult, renderConfig) => {
    if (!jobId) throw new Error('No active project is available.');

    const layoutMetadata = typeof metadata === 'string'
      ? { name: metadata }
      : (metadata || {});
    const trimmedName = String(layoutMetadata.name || '').trim();
    if (!trimmedName) throw new Error('Please enter a layout name.');
    if (!layoutMetadata.categoryType || !String(layoutMetadata.categoryName || '').trim()) {
      throw new Error('Please choose a layout category.');
    }
    if (!String(layoutMetadata.subCategory || '').trim()) {
      throw new Error('Please choose a sub-category.');
    }
    if (!renderResult?.jobId) throw new Error('The 360 render is not available to save.');

    const sourceModelUrl = renderResult.modelUrl ||
      `${API_BASE_URL}/jobs/${encodeURIComponent(renderResult.jobId)}/output.glb`;

    const modelResponse = await fetch(sourceModelUrl, { cache: 'no-store' });
    if (!modelResponse.ok) {
      throw new Error(`Could not read the final 360 model (${modelResponse.status}).`);
    }

    const modelBlob = await modelResponse.blob();
    let thumbnailBlob = null;

    try {
      const modelFile = new File(
        [modelBlob],
        `${renderResult.jobId}.glb`,
        { type: 'model/gltf-binary' }
      );
      thumbnailBlob = await generateGlbThumbnail(modelFile, 320);
    } catch (thumbnailError) {
      console.warn('[ProjectSync] Thumbnail generation failed; saving layout without thumbnail.', thumbnailError);
    }

    const formData = new FormData();
    formData.append('name', trimmedName);
    formData.append('categoryType', layoutMetadata.categoryType);
    formData.append('categoryName', String(layoutMetadata.categoryName || '').trim());
    formData.append('subCategory', String(layoutMetadata.subCategory || '').trim());
    formData.append('projectState', JSON.stringify(projectStateRef.current || {}));
    formData.append('renderConfig', JSON.stringify(renderConfig || {}));
    if (thumbnailBlob) formData.append('thumbnail', thumbnailBlob, 'thumbnail.jpg');

    const response = await fetch(
      `${API_BASE_URL}/api/projects/${encodeURIComponent(jobId)}/saved-layouts`,
      { method: 'POST', body: formData }
    );
    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data?.success || !data?.layout) {
      throw new Error(data?.error || `Failed to save layout (${response.status})`);
    }

    const normalizedLayout = normalizeSavedLayout(data.layout);
    setSavedLayouts(prev => [
      normalizedLayout,
      ...prev.filter(item => item.id !== normalizedLayout.id),
    ]);

    return normalizedLayout;
  };

  const updateSavedLayout = async (layoutId, metadata) => {
    if (!layoutId) throw new Error('Saved layout id is required.');
    const response = await fetch(
      `${API_BASE_URL}/api/saved-layouts/${encodeURIComponent(layoutId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(metadata || {}),
      }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.success || !data?.layout) {
      throw new Error(data?.error || `Failed to update layout (${response.status})`);
    }

    const normalizedLayout = normalizeSavedLayout(data.layout);
    setSavedLayouts(prev => prev.map(item => (
      item.id === normalizedLayout.id ? normalizedLayout : item
    )));
    return normalizedLayout;
  };

  const updateSavedLayoutSnapshot = async (layoutId, renderResult, renderConfig) => {
    if (!layoutId) throw new Error('Saved layout id is required.');
    if (!jobId) throw new Error('No active project is available.');
    if (!renderResult?.jobId || renderResult.jobId != jobId) {
      throw new Error('Render the current project before updating the saved layout.');
    }

    let thumbnailBlob = null;
    const sourceModelUrl = renderResult.modelUrl ||
      `${API_BASE_URL}/jobs/${encodeURIComponent(jobId)}/output.glb`;

    try {
      const modelResponse = await fetch(sourceModelUrl, { cache: 'no-store' });
      if (!modelResponse.ok) {
        throw new Error(`Could not read the final 360 model (${modelResponse.status}).`);
      }
      const modelBlob = await modelResponse.blob();
      const modelFile = new File(
        [modelBlob],
        `${jobId}.glb`,
        { type: 'model/gltf-binary' }
      );
      thumbnailBlob = await generateGlbThumbnail(modelFile, 320);
    } catch (thumbnailError) {
      console.warn('[ProjectSync] Updated-layout thumbnail generation failed; keeping previous thumbnail.', thumbnailError);
    }

    const formData = new FormData();
    formData.append('sourceJobId', jobId);
    formData.append('renderConfig', JSON.stringify(renderConfig || {}));
    if (thumbnailBlob) formData.append('thumbnail', thumbnailBlob, 'thumbnail.jpg');

    const response = await fetch(
      `${API_BASE_URL}/api/saved-layouts/${encodeURIComponent(layoutId)}/snapshot`,
      { method: 'PUT', body: formData }
    );
    const data = await response.json().catch(() => ({}));

    if (!response.ok || !data?.success || !data?.layout) {
      throw new Error(data?.error || `Failed to update saved layout (${response.status})`);
    }

    const normalizedLayout = normalizeSavedLayout(data.layout);
    setSavedLayouts(prev => prev.map(item => (
      item.id === normalizedLayout.id ? normalizedLayout : item
    )));
    return normalizedLayout;
  };

  const deleteSavedLayout = async (layoutId) => {
    if (!layoutId) throw new Error('Saved layout id is required.');
    const response = await fetch(
      `${API_BASE_URL}/api/saved-layouts/${encodeURIComponent(layoutId)}`,
      { method: 'DELETE' }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.success) {
      throw new Error(data?.error || `Failed to delete layout (${response.status})`);
    }
    setSavedLayouts(prev => prev.filter(item => item.id !== layoutId));
    return true;
  };

  const withWallSurfaceScope = (definition, surfaceScope) => ({
    ...definition,
    surfaceScope: ['interior', 'exterior', 'both'].includes(surfaceScope) ? surfaceScope : 'both',
  });

  // Convert both the current scoped state and legacy one-sided/full-wall entries
  // into a pair of side definitions. This prevents applying a finish to the
  // opposite side from silently discarding a finish saved by an older editor.
  const getExistingWallSurfaces = (previous) => {
    if (!previous || typeof previous !== 'object') {
      return { interior: null, exterior: null };
    }

    if (previous.surfaces && typeof previous.surfaces === 'object') {
      return {
        interior: previous.surfaces.interior || null,
        exterior: previous.surfaces.exterior || null,
      };
    }

    if (Object.prototype.hasOwnProperty.call(previous, 'interior') ||
        Object.prototype.hasOwnProperty.call(previous, 'exterior')) {
      return {
        interior: previous.interior || null,
        exterior: previous.exterior || null,
      };
    }

    const legacyDefinition = { ...previous, surfaceScope: null };
    if (previous.surfaceScope === 'interior') {
      return { interior: legacyDefinition, exterior: null };
    }
    if (previous.surfaceScope === 'exterior') {
      return { interior: null, exterior: legacyDefinition };
    }
    if (previous.surfaceScope === 'scoped') {
      return { interior: null, exterior: null };
    }

    // 'both' and legacy unscoped material definitions represented one finish
    // applied to the complete wall, so preserve it on both physical surfaces.
    return { interior: legacyDefinition, exterior: legacyDefinition };
  };

  const applyMaterial = (viewerRef, selectedObject, hexColor, rgbArray, surfaceScope = 'both', historyOptions = {}) => {
    if (!selectedObject || !viewerRef.current) return 0;
    const definition = withWallSurfaceScope({ kind: 'color', color: hexColor, rgb: rgbArray }, surfaceScope);
    applyMaterialDefinition(viewerRef, selectedObject, definition, historyOptions);
    return 1;
  };

  const applyMaterialDefinition = (viewerRef, selectedObject, definition, historyOptions = {}) => {
    if (!selectedObject || !viewerRef.current || !definition) return 0;
    const targetIdentity = resolveMaterialTargetIdentity(selectedObject);
    const sceneTargetId = targetIdentity.sceneTargetId;
    const stateTargetId = targetIdentity.stateTargetId;
    if (!sceneTargetId || !stateTargetId) return 0;

    const isWall = targetIdentity.isWall;
    const normalized = normalizeMaterialDefinition(
      isWall ? { ...definition, surfaceScope: definition.surfaceScope || 'both' } : definition
    );
    const previous = projectStateRef.current?.materials?.[stateTargetId];

    let sceneDefinition = normalized;
    let nextWallState = null;

    if (isWall && normalized.surfaceScope) {
      const { interior: currentInterior, exterior: currentExterior } = getExistingWallSurfaces(previous);
      const nextInterior = normalized.surfaceScope === 'exterior' ? currentInterior : { ...normalized, surfaceScope: null };
      const nextExterior = normalized.surfaceScope === 'interior' ? currentExterior : { ...normalized, surfaceScope: null };

      nextWallState = {
        ...normalized,
        surfaceScope: 'scoped',
        surfaces: { interior: nextInterior || null, exterior: nextExterior || null },
      };
      sceneDefinition = nextWallState;
    }

    // The visible isolated cut-wall model is the viewport target. The original
    // IFC GlobalId is the persistence/compiler target. Keep those identities
    // separate so a later repaint does not hit the hidden uncut source wall.
    void applySceneMaterial(viewerRef.current, sceneTargetId, sceneDefinition)
      .then((applied) => {
        if (!applied && targetIdentity.isNativeIsolation) {
          setToastMessage(normalized.kind === 'color'
            ? 'The saved wall colour could not be rendered on its isolated Xeokit preview. Check the browser console for the scene target.'
            : 'The finish is saved for final rendering, but Xeokit could not build a texture preview for this isolated wall. Check that the cut-wall IFC exposes renderable meshes.');
        }
      })
      .catch((error) => {
        if (targetIdentity.isNativeIsolation) {
          setToastMessage(`Xeokit could not preview this wall finish: ${error?.message || 'material application failed'}`);
        }
      });
    if (normalized.color) setCustomColor(normalized.color);

    setProjectStateTracked(prev => {
      const nextMaterials = { ...(prev.materials || {}) };
      nextMaterials[stateTargetId] = nextWallState || normalized;
      return { ...prev, materials: nextMaterials };
    }, historyOptions);
    return 1;
  };

  const applyMaterialToAllWalls = (viewerRef, hexColor, rgbArray, surfaceScope = 'both') => {
    return applyMaterialDefinitionToAllWalls(viewerRef, withWallSurfaceScope({ kind: 'color', color: hexColor, rgb: rgbArray }, surfaceScope));
  };

  const applyMaterialDefinitionToAllWalls = (viewerRef, definition) => {
    const viewer = viewerRef.current;
    if (!viewer || !definition) return 0;
    const normalized = normalizeMaterialDefinition({ ...definition, surfaceScope: definition.surfaceScope || 'both' });

    const wallTargets = [];
    const metaObjects = viewer.metaScene?.metaObjects || {};
    Object.values(metaObjects).forEach(meta => {
      const type = String(meta?.type || '').toLowerCase();
      if (!type.includes('ifcwall') && !type.includes('ifccurtainwall')) return;
      const stateTargetId = meta?.id;
      if (!stateTargetId || !viewer.scene.objects[stateTargetId]) return;
      const sceneTargetId = resolveVisibleNativeIsolationSceneTarget(viewer.scene?.models, stateTargetId) || stateTargetId;
      wallTargets.push({ stateTargetId, sceneTargetId });
    });
    if (!wallTargets.length) return 0;

    const stateBeforeApply = projectStateRef.current;
    wallTargets.forEach(({ stateTargetId, sceneTargetId }) => {
      const previous = stateBeforeApply?.materials?.[stateTargetId];
      const { interior: currentInterior, exterior: currentExterior } = getExistingWallSurfaces(previous);
      const nextInterior = normalized.surfaceScope === 'exterior' ? currentInterior : { ...normalized, surfaceScope: null };
      const nextExterior = normalized.surfaceScope === 'interior' ? currentExterior : { ...normalized, surfaceScope: null };
      const sceneDefinition = {
        ...normalized,
        surfaceScope: 'scoped',
        surfaces: { interior: nextInterior || null, exterior: nextExterior || null },
      };
      void applySceneMaterial(viewer, sceneTargetId, sceneDefinition);
    });

    setCustomColor(normalized.color);
    setProjectStateTracked(prev => {
      const nextMaterials = { ...(prev.materials || {}) };
      wallTargets.forEach(({ stateTargetId }) => {
        const previous = nextMaterials[stateTargetId];
        const { interior: currentInterior, exterior: currentExterior } = getExistingWallSurfaces(previous);
        nextMaterials[stateTargetId] = {
          ...normalized,
          surfaceScope: 'scoped',
          surfaces: {
            interior: normalized.surfaceScope === 'exterior' ? currentInterior : { ...normalized, surfaceScope: null },
            exterior: normalized.surfaceScope === 'interior' ? currentExterior : { ...normalized, surfaceScope: null },
          },
        };
      });
      return { ...prev, materials: nextMaterials };
    });

    return wallTargets.length;
  };

  const normalizeMatrix = (matrix) => {
    if (!matrix || typeof matrix.length !== 'number' || matrix.length !== 16) return null;
    return Array.from(matrix, Number);
  };

  const setFurnitureGroup = (instanceIds, groupId = null) => {
    const ids = new Set((Array.isArray(instanceIds) ? instanceIds : []).map(String).filter(Boolean));
    if (ids.size < 2) return 0;
    let updatedCount = 0;
    setProjectStateTracked((previous) => ({
      ...previous,
      furniture: (previous.furniture || []).map((item) => {
        if (!ids.has(String(item?.instanceId || ''))) return item;
        const next = { ...item };
        if (groupId) next.groupId = String(groupId);
        else delete next.groupId;
        updatedCount += 1;
        return next;
      }),
    }));
    return updatedCount;
  };

  // ACTION: Update asset transform
  const updateAsset = (viewerRef, selectedAssetId, axis, value, isRotation = false, isScale = false, transformOptions = {}) => {
    if (!selectedAssetId || !viewerRef.current) return;
    const assetModel = viewerRef.current.scene.models[selectedAssetId];
    if (!assetModel) return;
    const assetMeta = assetModel?._assetMeta || {};
    const persistedAsset = (projectStateRef.current?.furniture || []).find(
      (item) => String(item?.instanceId || '') === String(selectedAssetId),
    );
    const isStructurallyHosted = Boolean(
      assetMeta.windowHostWallId || assetMeta.doorHostWallId || assetMeta.wallHostWallId || assetMeta.wallPlacementKind ||
      persistedAsset?.windowHostWallId || persistedAsset?.doorHostWallId || persistedAsset?.wallHostWallId || persistedAsset?.wallPlacementKind
    );
    if (isStructurallyHosted) {
      setToastMessage('This asset is attached to a structural host. Its transform is locked so the wall opening or mounting relationship stays intact.');
      return;
    }
    const numValue = parseFloat(value);
    if (!Number.isFinite(numValue)) return;

    const isGLB = isGLBModel(assetModel);
    const isNativeIsolation = !!assetModel?._assetMeta?.isNativeIsolation;
    const currentGLBTarget = isGLB ? getGLBPlacementTarget(assetModel) : null;
    const currentGLBRotation = isGLB ? getGLBRotation(assetModel) : null;
    const currentGLBScale = isGLB ? getGLBScale(assetModel) : null;

    let updatedPos;
    let updatedRot;
    let updatedScale;

    if (isScale) {
      updatedScale = Array.isArray(transformOptions.scaleOverride) && transformOptions.scaleOverride.length === 3
        ? Array.from(transformOptions.scaleOverride, Number)
        : (isGLB
          ? [...currentGLBScale]
          : [...(assetModel.scale || [1, 1, 1])]);
      updatedScale[axis] = Math.max(0.001, numValue);
      if (isGLB) {
        applyGLBPlacementTransform(
          assetModel,
          currentGLBTarget,
          currentGLBRotation,
          updatedScale
        );
      } else if (!transformOptions.preserveRuntimeTransform && !transformOptions.matrixOverride) {
        // Matrix-authored IFC gizmo resizes must not be overwritten by a TRS
        // setter immediately after their pivot-correct matrix was committed.
        assetModel.scale = updatedScale;
      }
    } else if (isRotation) {
      updatedRot = isGLB
        ? [...currentGLBRotation]
        : [...(assetModel.rotation || [0, 0, 0])];
      updatedRot[axis] = numValue;
      if (isGLB) {
        applyGLBPlacementTransform(
          assetModel,
          currentGLBTarget,
          updatedRot,
          currentGLBScale
        );
      } else if (!transformOptions.preserveRuntimeTransform) {
        // Normal property-panel rotation uses xeokit's TRS path. A live IFC gizmo
        // drag can opt out because it has already committed a pivot-correct matrix.
        assetModel.rotation = updatedRot;
      }
    } else {
      if (isGLB) {
        updatedPos = [...currentGLBTarget];
        updatedPos[axis] = numValue;
        applyGLBPlacementTransform(
          assetModel,
          updatedPos,
          currentGLBRotation,
          currentGLBScale
        );
      } else if (transformOptions.preserveRuntimeTransform || transformOptions.matrixOverride) {
        const overrideMatrix = normalizeMatrix(transformOptions.matrixOverride || assetModel.matrix);
        updatedPos = overrideMatrix
          ? [overrideMatrix[12], overrideMatrix[13], overrideMatrix[14]]
          : [...(assetModel.position || [0, 0, 0])];
      } else {
        updatedPos = [...(assetModel.position || [0, 0, 0])];
        updatedPos[axis] = numValue;
        assetModel.position = updatedPos;
      }
    }

    // Persist the position in the same coordinate contract that the runtime
    // transform path uses. This is critical because undo/redo/state restoration
    // can immediately reconcile an already-loaded model after this update.
    //
    // - GLB: semantic normalized pivot target.
    // - Native-isolated IFC: matrix translation when the runtime transform was
    //   authored by the IFC gizmo; otherwise raw model.position.
    // - Placed catalogue IFC: semantic floor/contact target derived from the
    //   current post-transform AABB. Persisting it on rotation/scale prevents
    //   restoreProjectStateToScene() from recomputing a new position from a
    //   stale pre-transform target and visibly jumping the model.
    // Only native-isolated IFCs use a persisted full matrix. Catalogue IFCs
    // and hosted doors use semantic AABB target + rotation + scale; persisting
    // their model-origin matrix mixes coordinate contracts and causes teleports.
    const hasRuntimeMatrixOverride = isNativeIsolation && (transformOptions.preserveRuntimeTransform || transformOptions.matrixOverride);
    const runtimeMatrix = hasRuntimeMatrixOverride
      ? normalizeMatrix(transformOptions.matrixOverride || assetModel.matrix)
      : null;
    const persistedPosition = isGLB
      ? (updatedPos || currentGLBTarget)
      : runtimeMatrix
        ? [runtimeMatrix[12], runtimeMatrix[13], runtimeMatrix[14]]
        : isNativeIsolation
          ? [...(assetModel.position || [0, 0, 0])]
          : assetModelToTargetPosition(assetModel);
    // Persist semantic transforms for normal assets. Native-isolated IFCs also
    // retain the exact runtime matrix because that matrix is the authoritative
    // pivot-correct transform produced by the gizmo.
    const glbNormalization = isGLB
      ? assetModel?._assetMeta?.glbNormalization
      : null;
    const persistedMatrix = runtimeMatrix;

    setProjectStateTracked(prev => ({
      ...prev,
      furniture: (prev.furniture || []).map(f => {
        if (f.instanceId !== selectedAssetId) return f;

        const nextItem = {
          ...f,
          position: persistedPosition || f.position || [0, 0, 0],
          rotation: updatedRot || f.rotation || [0, 0, 0],
          scale: updatedScale || f.scale || [1, 1, 1],
          ...(glbNormalization ? { glbNormalization } : {}),
        };
        delete nextItem.fitDimensions;

        if (persistedMatrix) {
          nextItem.matrix = persistedMatrix;
        } else if (!isGLB && !isNativeIsolation) {
          // Remove obsolete raw matrices from regular IFC items written by an
          // older editor version. These items must keep semantic target TRS.
          delete nextItem.matrix;
        }

        return nextItem;
      }),
    }), { coalesceKey: `asset-transform:${selectedAssetId}:${isScale ? 'scale' : isRotation ? 'rotation' : 'position'}` });
  };

  const adjustMountedAssetPlacement = (viewerRef, selectedAssetId, change = {}) => {
    const item = (projectStateRef.current?.furniture || []).find((record) => String(record?.instanceId || '') === String(selectedAssetId || ''));
    const model = viewerRef?.current?.scene?.models?.[selectedAssetId];
    if (!item || !model || (!item.wallHost && !item.surfaceHost)) {
      setToastMessage('Select a wall- or ceiling-mounted asset to adjust its mounting position.');
      return false;
    }

    const currentPosition = isGLBModel(model) ? getGLBPlacementTarget(model) : [...(model.position || item.position || [0, 0, 0])];
    const currentRotation = isGLBModel(model) ? getGLBRotation(model) : [...(model.rotation || item.rotation || [0, 0, 0])];
    const currentScale = isGLBModel(model) ? getGLBScale(model) : [...(model.scale || item.scale || [1, 1, 1])];
    const measuredDimensions = model?._assetMeta?.assetDimensions;
    const dimensionArray = Array.isArray(measuredDimensions) ? measuredDimensions.map(Number) : [0, 0, 0];
    const scaleFactor = Number.isFinite(Number(change.scaleFactor)) ? Math.min(1.2, Math.max(0.8, Number(change.scaleFactor))) : 1;
    const nextScale = currentScale.map((value) => Math.max(0.05, Math.min(8, Number(value) * scaleFactor)));

    if (item.surfaceHost) {
      const surfaceHost = sanitizeSurfaceHostRecord(item.surfaceHost);
      if (!surfaceHost) {
        setToastMessage('This fixture is missing its ceiling attachment. Re-place it on a ceiling.');
        return false;
      }
      const mountingAxis = surfaceHost.mountingAxis || '+Y';
      const depthInfo = resolveLoadedMountStandoff({
        dimensions: dimensionArray, scale: nextScale, axis: mountingAxis,
        gap: Number(surfaceHost.mountGap ?? 0.012), fallbackStandoff: surfaceHost.standoff,
      });
      const nextStandoff = depthInfo.usedMeasuredDimensions ? depthInfo.standoff : surfaceHost.standoff;
      const nextOffsetU = change.center === true ? -Number(surfaceHost.localAnchor?.u || 0) : (Number(change.offsetU) || 0);
      const nextOffsetV = change.center === true ? -Number(surfaceHost.localAnchor?.v || 0) : (Number(change.offsetV) || 0);
      const placement = offsetSurfaceHostPlacement(surfaceHost, {
        offsetU: nextOffsetU, offsetV: nextOffsetV, standoff: nextStandoff,
      });
      if (!placement) return false;

      let nextRotation = currentRotation;
      const rotateDegrees = Number(change.rotateDegrees || 0);
      if (Number.isFinite(rotateDegrees) && Math.abs(rotateDegrees) > 0) {
        const worldLengthDirection = rotateVectorAroundAxis(surfaceHost.worldLengthDirection || surfaceHost.tangent, surfaceHost.normal, rotateDegrees);
        nextRotation = resolveSurfaceMountRotation({
          hostNormal: surfaceHost.normal,
          mountingAxis,
          lengthAxis: surfaceHost.lengthAxis || '+X',
          worldLengthDirection,
        });
      }
      const nextHost = {
        ...placement.surfaceHost,
        ...(Number.isFinite(Number(change.rotateDegrees)) && Math.abs(Number(change.rotateDegrees)) > 0
          ? { worldLengthDirection: rotateVectorAroundAxis(surfaceHost.worldLengthDirection || surfaceHost.tangent, surfaceHost.normal, Number(change.rotateDegrees)) }
          : {}),
        mountDepth: depthInfo.usedMeasuredDimensions ? depthInfo.measuredDepth : surfaceHost.mountDepth || 0,
        mountGap: Number(surfaceHost.mountGap ?? 0.012),
      };
      if (isGLBModel(model)) applyGLBPlacementTransform(model, placement.position, nextRotation, nextScale);
      else { model.position = placement.position; model.rotation = nextRotation; model.scale = nextScale; }
      if (model?._assetMeta) model._assetMeta.surfaceHost = nextHost;
      let persistedItem = null;
      setProjectStateTracked((previous) => ({
        ...previous,
        furniture: (previous.furniture || []).map((record) => {
          if (String(record?.instanceId || '') !== String(selectedAssetId)) return record;
          persistedItem = {
            ...record, position: [...placement.position], rotation: [...nextRotation], scale: [...nextScale],
            surfaceHost: nextHost, pivotMode: 'center',
          };
          return persistedItem;
        }),
      }), { coalesceKey: `surface-mount-adjust:${selectedAssetId}` });
      if (persistedItem) markAssetTransformApplied(model, persistedItem);
      return true;
    }

    const wallHost = sanitizeWallHostRecord(item.wallHost);
    if (!wallHost) {
      setToastMessage('This asset is missing its wall attachment. Re-place it on a wall.');
      return false;
    }
    const forwardAxis = String(wallHost.forwardAxis || item.wallMountForwardAxis || '-Z').toUpperCase();
    const widthAxis = forwardAxis.endsWith('X') ? 2 : 0;
    const depthAxis = forwardAxis.endsWith('X') ? 0 : 2;
    const gap = Number.isFinite(Number(wallHost.mountGap)) ? Number(wallHost.mountGap) : (item.isWallArt ? 0.006 : 0.012);
    const baseWidth = dimensionArray[widthAxis] || Number(item.wallMountWidth || item.wallArtDimensions?.width || 0);
    const baseHeight = dimensionArray[1] || Number(item.wallMountHeight || item.wallArtDimensions?.height || 0);
    const baseDepth = dimensionArray[depthAxis] || Number(item.wallMountDepth || item.wallArtDimensions?.depth || 0);
    const width = baseWidth > 0 ? baseWidth * nextScale[widthAxis] : 0;
    const height = baseHeight > 0 ? baseHeight * nextScale[1] : 0;
    const nextStandoff = baseDepth > 0 ? (baseDepth * nextScale[depthAxis]) / 2 + gap : wallHost.standoff;

    if (change.flipFacing === true) {
      const nextAxis = forwardAxis.startsWith('+') ? `-${forwardAxis.slice(1)}` : `+${forwardAxis.slice(1)}`;
      const nextRotation = [...currentRotation];
      nextRotation[1] = forwardYawDegrees(wallHost.normal, nextAxis);
      const flipDepthAxis = nextAxis.endsWith('X') ? 0 : 2;
      const flipDepth = dimensionArray[flipDepthAxis] || Number(item.wallMountDepth || item.wallArtDimensions?.depth || 0);
      const flipStandoff = flipDepth > 0 ? (flipDepth * nextScale[flipDepthAxis]) / 2 + gap : wallHost.standoff;
      const nextPlacement = offsetWallHostPlacement(wallHost, { standoff: flipStandoff });
      if (!nextPlacement) return false;
      const nextWallHost = { ...nextPlacement.wallHost, forwardAxis: nextAxis, mountDepth: flipDepth * nextScale[flipDepthAxis], mountGap: gap };
      if (isGLBModel(model)) applyGLBPlacementTransform(model, nextPlacement.position, nextRotation, nextScale);
      else { model.position = nextPlacement.position; model.rotation = nextRotation; model.scale = nextScale; }
      if (model?._assetMeta) model._assetMeta.wallHost = nextWallHost;
      let persistedItem = null;
      setProjectStateTracked((previous) => ({
        ...previous,
        furniture: (previous.furniture || []).map((record) => {
          if (String(record?.instanceId || '') !== String(selectedAssetId)) return record;
          persistedItem = { ...record, position: [...nextPlacement.position], rotation: [...nextRotation], scale: [...nextScale], wallHost: nextWallHost, wallMountForwardAxis: nextAxis };
          return persistedItem;
        }),
      }), { coalesceKey: `wall-mount-facing:${selectedAssetId}` });
      if (persistedItem) markAssetTransformApplied(model, persistedItem);
      setToastMessage('Mounted asset front direction updated.');
      return true;
    }

    const centerOffsetU = change.center === true ? -Number(wallHost.localAnchor?.u || 0) : (Number(change.offsetU) || 0);
    const centerOffsetV = change.center === true && wallHost.bounds
      ? ((Number(wallHost.bounds.max?.[1]) - Number(wallHost.bounds.min?.[1])) / 2) - Number(wallHost.localAnchor?.v || 0)
      : (Number(change.offsetV) || 0);
    const placement = offsetWallHostPlacement(wallHost, { offsetU: centerOffsetU, offsetV: centerOffsetV, standoff: nextStandoff });
    if (!placement) return false;
    if (width > 0 && height > 0) {
      const validation = validateWallMountedFootprint({ wallHost: placement.wallHost, width, height, margin: 0.025 });
      if (!validation.valid) { setToastMessage(validation.reason); return false; }
    }
    const nextWallHost = { ...placement.wallHost, mountDepth: baseDepth > 0 ? baseDepth * nextScale[depthAxis] : wallHost.mountDepth || 0, mountGap: gap };
    if (isGLBModel(model)) applyGLBPlacementTransform(model, placement.position, currentRotation, nextScale);
    else { model.position = placement.position; model.rotation = currentRotation; model.scale = nextScale; }
    if (model?._assetMeta) model._assetMeta.wallHost = nextWallHost;
    let persistedItem = null;
    setProjectStateTracked((previous) => ({
      ...previous,
      furniture: (previous.furniture || []).map((record) => {
        if (String(record?.instanceId || '') !== String(selectedAssetId)) return record;
        persistedItem = { ...record, position: [...placement.position], rotation: [...currentRotation], scale: [...nextScale], wallHost: nextWallHost, pivotMode: 'center' };
        return persistedItem;
      }),
    }), { coalesceKey: `wall-mount-adjust:${selectedAssetId}` });
    if (persistedItem) markAssetTransformApplied(model, persistedItem);
    return true;
  };

  const deleteAsset = (viewerRef, selectedAssetId, options = {}) => {
    if (!selectedAssetId) return false;

    const selectedItem = (projectStateRef.current?.furniture || []).find((item) => item.instanceId === selectedAssetId);
    if (selectedItem?.windowHostWallId) {
      if (options?.silent !== true) {
        setToastMessage('This window is connected to a physical IFC wall opening. Undo its placement to remove both safely.');
      }
      return false;
    }

    const assetModel = viewerRef.current?.scene.models[selectedAssetId];
    if (assetModel) {
      assetModel.destroy();
    }

    const nativeReplacement = selectedItem?.nativeReplacement || null;
    const sourceGlobalId = nativeReplacement?.sourceGlobalId ? String(nativeReplacement.sourceGlobalId) : null;
    const restoreSourceVisible = nativeReplacement ? nativeReplacement.originalVisible !== false : false;
    if (sourceGlobalId && restoreSourceVisible) {
      const sourceEntity = viewerRef.current?.scene?.objects?.[sourceGlobalId];
      if (sourceEntity) {
        try { sourceEntity.visible = true; } catch (_) {}
      }
    }

    // Deleting a catalogue replacement restores the hidden native IFC source.
    // The structural visibility override is part of the same history entry as
    // removing the catalogue model, so undo/redo cannot leave a phantom hole or
    // a hidden original element behind.
    setProjectStateTracked(prev => {
      const structuralEdits = { ...(prev.structural_edits || {}) };
      if (sourceGlobalId) {
        structuralEdits[sourceGlobalId] = {
          ...(structuralEdits[sourceGlobalId] || {}),
          visible: restoreSourceVisible,
        };
      }
      return {
        ...prev,
        furniture: (prev.furniture || []).filter(f => f.instanceId !== selectedAssetId),
        ...(sourceGlobalId ? { structural_edits: structuralEdits } : {}),
      };
    });

    if (options?.silent !== true) {
      setToastMessage('Asset removed.');
      setTimeout(() => setToastMessage(null), 3000);
    }
    return true;
  };

  // Replace one placed catalogue asset with another while keeping the rest of the
  // project untouched. This is one tracked state change, so undo/redo naturally
  // swaps the original and replacement SceneModels through restoreProjectStateToScene.
  const replaceAsset = (selectedAssetId, replacementAsset, preserveFinish = true, allowIsolatedNative = false) => {
    if (!selectedAssetId) throw new Error('Select a placed furniture item first.');
    if (!replacementAsset || typeof replacementAsset !== 'object') throw new Error('Choose a replacement catalogue item.');

    const currentState = projectStateRef.current || {};
    const existingItem = (currentState.furniture || []).find((item) => item?.instanceId === selectedAssetId);
    if (!existingItem) throw new Error('The selected item is no longer in this project. Select it again and retry.');
    if (existingItem.doorHostWallId || existingItem.windowHostWallId) throw new Error('Hosted doors/windows cannot be replaced here because they are connected to a physical wall opening.');
    if ((existingItem.isNativeIsolation || existingItem.nativeSourceId) && !allowIsolatedNative) throw new Error('Native IFC elements must be safely isolated before catalogue replacement.');

    const rawUrl = String(replacementAsset.model_url || replacementAsset.url || replacementAsset.src || '').trim();
    if (!rawUrl) throw new Error('This catalogue item has no model file.');

    const fullAssetUrl = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `${API_BASE_URL.replace(/\/$/, '')}/${rawUrl.replace(/^\/+/, '')}`;
    const fileType = inferFileType(rawUrl, replacementAsset.file_type || replacementAsset.fileType);
    const newInstanceId = `replace_${String(replacementAsset.id ?? 'asset')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const safeVector = (value, fallback) => Array.isArray(value) && value.length === 3 && value.every((part) => Number.isFinite(Number(part)))
      ? value.map(Number)
      : [...fallback];

    const nextItem = {
      id: `cat_${String(replacementAsset.id ?? replacementAsset.catalogId ?? 'asset')}`,
      instanceId: newInstanceId,
      name: String(replacementAsset.name || 'Replacement item'),
      src: fullAssetUrl,
      fileType,
      position: safeVector(existingItem.position, [0, 0, 0]),
      rotation: safeVector(existingItem.rotation, [0, 0, 0]),
      scale: safeVector(existingItem.scale, [1, 1, 1]),
      ...(existingItem.pivotMode ? { pivotMode: existingItem.pivotMode } : {}),
      ...(existingItem.nativeReplacement ? { nativeReplacement: existingItem.nativeReplacement } : {}),
      ...(Array.isArray(existingItem.nativeReplacement?.frameDimensions)
        ? { fitDimensions: [...existingItem.nativeReplacement.frameDimensions] }
        : {}),
      ...(existingItem.roomId ? { roomId: existingItem.roomId } : {}),
      ...(existingItem.roomLabel ? { roomLabel: existingItem.roomLabel } : {}),
      ...(existingItem.ceilingRoomId ? { ceilingRoomId: existingItem.ceilingRoomId } : {}),
      ...(existingItem.ceilingMountType ? { ceilingMountType: existingItem.ceilingMountType } : {}),
      ...(replacementAsset.category_id != null ? { categoryId: replacementAsset.category_id } : {}),
      ...(replacementAsset.thumbnail_url ? { thumbnailUrl: replacementAsset.thumbnail_url } : {}),
      ...(replacementAsset.attributes ? { catalogAttributes: replacementAsset.attributes } : {}),
    };

    let didReplace = false;
    setProjectStateTracked((previous) => {
      const items = Array.isArray(previous.furniture) ? previous.furniture : [];
      const index = items.findIndex((item) => item?.instanceId === selectedAssetId);
      if (index < 0) return previous;

      const oldItem = items[index];
      if (oldItem?.doorHostWallId || oldItem?.windowHostWallId || ((oldItem?.isNativeIsolation || oldItem?.nativeSourceId) && !allowIsolatedNative)) {
        return previous;
      }

      const materials = { ...(previous.materials || {}) };
      const previousFinish = materials[selectedAssetId];
      delete materials[selectedAssetId];
      if (preserveFinish && previousFinish) materials[newInstanceId] = previousFinish;

      const furniture = [...items];
      furniture[index] = nextItem;
      didReplace = true;
      return { ...previous, furniture, materials };
    });

    if (!didReplace) throw new Error('The selected item changed before replacement. Please select it again.');
    return { ...nextItem, previousInstanceId: selectedAssetId };
  };

  const applyTemplate = (templateId, loadIFCAssetIntoScene) => {
    const template = homeTemplates.find(t => t.id === templateId);
    if (!template) return;
    const newFurnitureItems = template.items.map(item => {
      const uniqueId = `${item.id}_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
      const fullAssetUrl = item.url.startsWith('http') ? item.url : `${API_BASE_URL}${item.url}`;
      const baseScale = item.scale || [1, 1, 1];
      const sceneScale = globalSceneScale(projectStateRef.current);
      // Newly placed library assets do not contain the calibrated scene scale in
      // their source geometry. Bake the CURRENT scene calibration into the initial
      // runtime/persisted scale exactly once for this new asset. Existing assets are
      // already persisted in the current scene frame and are not rescaled on restore.
      const effectiveScale = baseScale.map((v, i) => v * sceneScale[i]);

      const templateFileType = inferFileType(item.url, item.file_type);
      const onPlaced = (instanceId, finalPosition, model) => {
        if (!isGLBModel(model)) return;
        // GLBs persist their semantic pivot transform; the runtime matrix is not
        // part of the persistence contract.
        const normalizedGLB = model?._assetMeta?.glbNormalization;
        const semanticPosition = getGLBPlacementTarget(model);
        setProjectState(prev => ({
          ...prev,
          furniture: (prev.furniture || []).map(existingItem =>
            existingItem.instanceId === instanceId
              ? {
                  ...existingItem,
                  position: (existingItem.doorHostWallId || existingItem.windowHostWallId) ? existingItem.position : semanticPosition,
                  ...(normalizedGLB ? { glbNormalization: normalizedGLB } : {}),
                }
              : existingItem
          ),
        }));
      };

      loadIFCAssetIntoScene(
        uniqueId,
        fullAssetUrl,
        item.position,
        item.rotation,
        { fileType: templateFileType, scale: effectiveScale, onPlaced }
      );
      
      return {
        id: item.id,
        instanceId: uniqueId,
        name: item.name,
        src: fullAssetUrl,
        fileType: templateFileType,
        position: item.position || [0, 0, 0],
        rotation: item.rotation || [0, 0, 0],
        scale: effectiveScale,
        ...(item.glbNormalization ? { glbNormalization: item.glbNormalization } : {}),
        ...(item.doorHostWallId ? { doorHostWallId: item.doorHostWallId } : {}),
        ...(item.doorDimensions ? { doorDimensions: item.doorDimensions } : {}),
      };
    });

    setProjectStateTracked(prev => ({
      ...prev,
      furniture: [...(prev.furniture || []), ...newFurnitureItems],
    }));
    setToastMessage(`${template.name} Applied!`);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const globalSceneScale = (state) => {
    const s = state?.scene_calibration?.scaleFactor;
    if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z)) return [1, 1, 1];
    return [s.x, s.y, s.z];
  };

  // Xeokit model AABBs are world-space bounds. The semantic target used by
  // placed IFC furniture/doors is therefore the world AABB's horizontal center
  // and bottom elevation directly. Adding model.position here double-counts
  // the model translation and causes a different location to be persisted after
  // a gizmo edit, undo/redo, or any later project-state reconciliation.
  const assetModelToTargetPosition = (assetModel) => {
    const aabb = assetModel?.aabb;
    const pos = Array.isArray(assetModel?.position) ? assetModel.position : [0, 0, 0];
    if (!aabb || aabb.length < 6 || !Array.from(aabb).slice(0, 6).every(Number.isFinite)) return [...pos];
    return [
      (aabb[0] + aabb[3]) / 2,
      aabb[1],
      (aabb[2] + aabb[5]) / 2,
    ];
  };


  const spawnAsset = (asset, coordinates, loadIFCAssetIntoScene, rotation = [0, 0, 0]) => {
    const uniqueId = asset.instanceId ? String(asset.instanceId) : `${asset.id}_${Date.now()}`;
    const urlPath = asset.url || asset.src || `/assets/${asset.id}.ifc`;
    const fullAssetUrl = urlPath.startsWith('http') ? urlPath : `${API_BASE_URL}${urlPath}`;
    const fileType = inferFileType(urlPath, asset.file_type || asset.fileType);
    const baseScale = Array.isArray(asset.scale) && asset.scale.length === 3 ? asset.scale : [1, 1, 1];
    const sceneScale = globalSceneScale(projectStateRef.current);
    // Newly placed library assets need the current scene calibration baked into
    // their initial effective scale. Existing persisted assets already carry the
    // effective scale for their current scene frame.
    const hasFitDimensions = Array.isArray(asset.fitDimensions) && asset.fitDimensions.length === 3
      && asset.fitDimensions.every((value) => Number.isFinite(Number(value)) && Number(value) > 1e-6);
    // Native IFC replacement dimensions are measured in the current canonical
    // IFC frame. Do not multiply them by the scene calibration a second time.
    const effectiveScale = hasFitDimensions ? [...baseScale] : baseScale.map((value, i) => value * sceneScale[i]);
    const fitDimensions = hasFitDimensions ? asset.fitDimensions.map(Number) : null;
    const position = Array.isArray(coordinates) && coordinates.length === 3 ? [...coordinates] : [0, 0, 0];
    const safeRotation = Array.isArray(rotation) && rotation.length === 3 ? [...rotation] : [0, 0, 0];
    const wallHost = sanitizeWallHostRecord(asset.wallHost);
    const surfaceHost = sanitizeSurfaceHostRecord(asset.surfaceHost);

    // GLB doors placed via insert-door carry hostWallId. Persisting doorHostWallId
    // tells the compiler to use the exact Python-computed void-center position
    // instead of applying a furniture-style AABB pivot correction.
    const doorHostWallId = asset.hostWallId || null;
    const doorDimensions = doorHostWallId && asset.doorDimensions && typeof asset.doorDimensions === 'object'
      ? {
          width: Number(asset.doorDimensions.width),
          height: Number(asset.doorDimensions.height),
          thickness: Number(asset.doorDimensions.thickness),
        }
      : null;
    const windowHostWallId = asset.windowHostWallId ? String(asset.windowHostWallId) : null;
    const windowDimensions = windowHostWallId && asset.windowDimensions && typeof asset.windowDimensions === 'object'
      ? {
          width: Number(asset.windowDimensions.width),
          height: Number(asset.windowDimensions.height),
          thickness: Number(asset.windowDimensions.thickness),
          sillHeight: Number(asset.windowDimensions.sillHeight),
          axisYawCorrection: Number(asset.windowDimensions.axisYawCorrection || 0),
        }
      : null;

    const furnitureItem = {
      id: asset.id,
      instanceId: uniqueId,
      name: asset.name || asset.id,
      src: fullAssetUrl,
      fileType,
      position,
      rotation: safeRotation,
      scale: effectiveScale,
      ...(fitDimensions ? { fitDimensions } : {}),
      ...(asset.nativeReplacement ? { nativeReplacement: asset.nativeReplacement } : {}),
      assetCategory: asset.assetCategory || asset.replacementKind || null,
      isWallArt: asset.isWallArt === true || asset.assetCategory === 'wall-art',
      isLightFixture: asset.isLightFixture === true || asset.assetCategory === 'lighting',
      lightEnabled: asset.lightEnabled === true,
      pivotMode: (wallHost?.anchorMode === 'center' || surfaceHost?.anchorMode === 'center') ? 'center' : (asset.pivotMode || null),
      placementSurface: asset.placementSurface || null,
      ...(asset.wallMountForwardAxis ? { wallMountForwardAxis: asset.wallMountForwardAxis } : {}),
      ...(asset.wallMountForwardAxisExplicit === true ? { wallMountForwardAxisExplicit: true } : {}),
      ...(asset.attributes && typeof asset.attributes === 'object' ? { catalogAttributes: asset.attributes } : {}),
      ...(asset.wallMountWidth || asset.wallMountHeight || asset.wallMountDepth ? {
        wallArtDimensions: {
          ...(Number(asset.wallMountWidth) > 0 ? { width: Number(asset.wallMountWidth) } : {}),
          ...(Number(asset.wallMountHeight) > 0 ? { height: Number(asset.wallMountHeight) } : {}),
          ...(Number(asset.wallMountDepth) > 0 ? { depth: Number(asset.wallMountDepth) } : {}),
        },
      } : {}),
      ...(wallHost ? { wallHost, wallPlacementKind: asset.wallPlacementKind || 'surface', mountingSurface: 'wall' } : {}),
      ...(surfaceHost ? { surfaceHost, mountingSurface: 'ceiling', mountingType: asset.mountingType || 'surface' } : {}),
      ...(asset.roomId ? { roomId: String(asset.roomId) } : {}),
      ...(asset.roomLabel ? { roomLabel: String(asset.roomLabel).slice(0, 120) } : {}),
      ...(asset.ceilingRoomId ? { ceilingRoomId: String(asset.ceilingRoomId) } : {}),
      ...(asset.ceilingMountType ? { ceilingMountType: String(asset.ceilingMountType) } : {}),
      ...(doorHostWallId ? { doorHostWallId } : {}),
      ...(doorHostWallId && doorDimensions && Object.values(doorDimensions).every((value) => Number.isFinite(value) && value > 0)
        ? { doorDimensions }
        : {}),
      ...(windowHostWallId ? { windowHostWallId } : {}),
      ...(windowHostWallId && windowDimensions &&
          Number.isFinite(windowDimensions.width) && windowDimensions.width > 0 &&
          Number.isFinite(windowDimensions.height) && windowDimensions.height > 0 &&
          Number.isFinite(windowDimensions.thickness) && windowDimensions.thickness > 0 &&
          Number.isFinite(windowDimensions.sillHeight) && windowDimensions.sillHeight >= 0
        ? { windowDimensions }
        : {}),
    };

    setProjectStateTracked(prev => ({
      ...prev,
      furniture: [...(prev.furniture || []), furnitureItem],
    }));

    const onPlaced = (instanceId, finalPosition, model) => {
      const isGLB = isGLBModel(model);
      const normalizedGLB = isGLB
        ? model?._assetMeta?.glbNormalization
        : null;
      let semanticPosition = isGLB
        ? getGLBPlacementTarget(model)
        : (Array.isArray(finalPosition) ? [...finalPosition] : null);
      let resolvedWallHost = wallHost;
      let resolvedSurfaceHost = surfaceHost;

      // The catalogue may not know the GLB's physical mounting-axis depth. Once
      // Xeokit has loaded and normalized the real mesh bounds, recalculate the
      // centre-to-host standoff so TVs, lamps and tube lights do not intersect
      // the wall/ceiling. Persist this exact attachment frame for reload/GLB.
      if (isGLB && asset.wallPlacementKind !== 'opening' && !asset.windowHostWallId) {
        const localDimensions = model?._assetMeta?.assetDimensions;
        const modelScale = getGLBScale(model);
        let hostRecord = null;
        let hostAxis = null;
        let hostNormal = null;
        let hostHitPoint = null;
        let defaultGap = 0.012;
        if (resolvedWallHost) {
          hostRecord = resolvedWallHost;
          hostAxis = resolvedWallHost.forwardAxis || asset.wallMountForwardAxis || '-Z';
          hostNormal = resolvedWallHost.normal;
          hostHitPoint = resolvedWallHost.hitPoint;
          defaultGap = Number.isFinite(Number(resolvedWallHost.mountGap))
            ? Number(resolvedWallHost.mountGap)
            : (asset.isWallArt || asset.assetCategory === 'wall-art' ? 0.006 : 0.012);
        } else if (resolvedSurfaceHost) {
          hostRecord = resolvedSurfaceHost;
          hostAxis = resolvedSurfaceHost.mountingAxis || asset.ceilingMountAxis || '+Y';
          hostNormal = resolvedSurfaceHost.normal;
          hostHitPoint = resolvedSurfaceHost.hitPoint;
          defaultGap = Number.isFinite(Number(resolvedSurfaceHost.mountGap))
            ? Number(resolvedSurfaceHost.mountGap)
            : Number(asset.ceilingMountOffset ?? asset.ceiling_mount_offset ?? 0.012);
        }
        if (hostRecord && Array.isArray(localDimensions) && localDimensions.length === 3 &&
            Array.isArray(hostNormal) && hostNormal.length === 3 && Array.isArray(hostHitPoint) && hostHitPoint.length === 3) {
          const fallbackGap = Number.isFinite(defaultGap) && defaultGap >= 0 ? defaultGap : 0.012;
          const measuredMount = resolveLoadedMountStandoff({
            dimensions: localDimensions,
            scale: modelScale,
            axis: hostAxis,
            gap: fallbackGap,
            fallbackStandoff: hostRecord.standoff,
          });
          if (measuredMount.usedMeasuredDimensions) {
            const nextHostRecord = {
              ...hostRecord,
              standoff: measuredMount.standoff,
              mountDepth: measuredMount.measuredDepth,
              mountGap: measuredMount.mountGap,
            };
            const nextPosition = hostHitPoint.map((value, index) => Number(value) + Number(hostNormal[index]) * measuredMount.standoff);
            applyGLBPlacementTransform(model, nextPosition, getGLBRotation(model), modelScale);
            semanticPosition = getGLBPlacementTarget(model);
            if (resolvedWallHost) {
              resolvedWallHost = nextHostRecord;
              if (model?._assetMeta) model._assetMeta.wallHost = nextHostRecord;
            } else {
              resolvedSurfaceHost = nextHostRecord;
              if (model?._assetMeta) model._assetMeta.surfaceHost = nextHostRecord;
            }
          }
        }
      }
      let persistedItemForModel = null;

      // Persist semantic transforms only; runtime IFC matrices are not part of
      // the durable state contract. The loader has already positioned the live
      // model before it calls onPlaced, so record which state that model now
      // represents. Without this marker, the first unrelated project-state edit
      // runs the scene reconciler against the already-placed door and applies the
      // same saved target a second time.
      setProjectStateTracked(prev => {
        let foundItem = false;
        const furniture = (prev.furniture || []).map(item => {
          if (item.instanceId !== instanceId) return item;
          foundItem = true;
          persistedItemForModel = {
            ...item,
            ...(resolvedWallHost ? { wallHost: resolvedWallHost } : {}),
            ...(resolvedSurfaceHost ? { surfaceHost: resolvedSurfaceHost } : {}),
            position: item.doorHostWallId || item.windowHostWallId ? item.position : (semanticPosition || item.position),
            rotation: (Array.isArray(model?.rotation) || ArrayBuffer.isView(model?.rotation)) && model.rotation.length === 3
              ? Array.from(model.rotation, Number)
              : item.rotation,
            scale: (Array.isArray(model?.scale) || ArrayBuffer.isView(model?.scale)) && model.scale.length === 3
              ? Array.from(model.scale, Number)
              : item.scale,
            ...(normalizedGLB ? { glbNormalization: normalizedGLB } : {}),
          };
          // fitDimensions is only needed while the first model load calculates
          // the exact source-to-native scale ratio. Persist the ratio itself so
          // later reloads use the same transform without re-fitting.
          delete persistedItemForModel.fitDimensions;
          return persistedItemForModel;
        });
        return foundItem ? { ...prev, furniture } : prev;
      }, { history: false });

      if (persistedItemForModel) {
        markAssetTransformApplied(model, persistedItemForModel);
      } else {
        // An asset can finish loading after its placement was undone. Do not let
        // the completed asynchronous load leave an orphan in the live scene.
        try { model?.destroy?.(); } catch (_) {}
      }
    };

    const placementPromise = Promise.resolve()
      .then(() => loadIFCAssetIntoScene(
        uniqueId,
        fullAssetUrl,
        position,
        safeRotation,
        {
          fileType,
          scale: effectiveScale,
          ...(fitDimensions ? { fitDimensions } : {}),
          nativeReplacement: asset.nativeReplacement || null,
          doorHostWallId,
          windowHostWallId,
          windowDimensions,
          wallPlacementKind: asset.wallPlacementKind || null,
          pivotMode: (wallHost?.anchorMode === 'center' || surfaceHost?.anchorMode === 'center') ? 'center' : (asset.pivotMode || null),
          wallHost,
          surfaceHost,
          mountingSurface: asset.mountingSurface || (surfaceHost ? 'ceiling' : (wallHost ? 'wall' : null)),
          mountingType: asset.mountingType || null,
          assetCategory: asset.assetCategory || null,
          isWallArt: asset.isWallArt === true || asset.assetCategory === 'wall-art',
          wallArtDimensions: furnitureItem.wallArtDimensions || null,
          isLightFixture: asset.isLightFixture === true || asset.assetCategory === 'lighting',
          lightEnabled: asset.lightEnabled === true,
          onPlaced,
        }
      ))
      .catch(error => {
        console.error('[ProjectSync] Failed to load placed asset:', error);
        setProjectStateTracked(prev => ({
          ...prev,
          furniture: (prev.furniture || []).filter(item => item.instanceId !== uniqueId),
        }), { history: false });
        throw error;
      });

    setToastMessage(`${furnitureItem.name} placed!`);
    setTimeout(() => setToastMessage(null), 3000);
    return placementPromise;
  };

  const updateStructuralEdit = (entityId, transformType, axis, value) => {
    if (!entityId) return;
    if (transformType !== 'scale' && transformType !== 'offset' && transformType !== 'visible') return;

    setProjectStateTracked(prev => {
      const structuralEdits = prev.structural_edits || {};
      const existingEdit = structuralEdits[entityId] || {};

      if (transformType === 'visible') {
        return {
          ...prev,
          structural_edits: {
            ...structuralEdits,
            [entityId]: {
              ...existingEdit,
              visible: value,
            },
          },
        };
      }

      const defaultVector = transformType === 'scale' ? [1, 1, 1] : [0, 0, 0];
      const updatedVector = [...(existingEdit[transformType] || defaultVector)];
      if (axis !== null && axis !== undefined) updatedVector[axis] = value;

      return {
        ...prev,
        structural_edits: {
          ...structuralEdits,
          [entityId]: {
            ...existingEdit,
            [transformType]: updatedVector,
          },
        },
      };
    }, { coalesceKey: `structural:${entityId}:${transformType}` });
  };

  const setAssetLightEnabled = (instanceId, enabled) => {
    if (!instanceId) return false;
    setProjectStateTracked(prev => ({
      ...prev,
      furniture: (prev.furniture || []).map(item => (
        item.instanceId === instanceId ? { ...item, lightEnabled: !!enabled } : item
      )),
    }), { coalesceKey: `light-fixture:${instanceId}` });
    return true;
  };

  const setAssetLightIntensity = (instanceId, intensity, temperature = 4000) => {
    if (!instanceId) return false;
    const safeIntensity = Math.max(0, Math.min(0.55, Number(intensity) || 0));
    const safeTemperature = Math.max(2700, Math.min(6500, Number(temperature) || 4000));
    setProjectStateTracked(prev => ({
      ...prev,
      furniture: (prev.furniture || []).map(item => (
        item.instanceId === instanceId ? { ...item, lightIntensity: safeIntensity, lightTemperature: safeTemperature } : item
      )),
    }), { coalesceKey: `light-settings:${instanceId}` });
    return true;
  };

  const setRoomProperties = (roomId, patch) => {
    const id = String(roomId || '').trim();
    if (!id || !patch || typeof patch !== 'object') return false;
    const safePatch = {};
    if (typeof patch.name === 'string') safePatch.name = patch.name.trim().slice(0, 120);
    if (typeof patch.type === 'string') safePatch.type = patch.type.trim().slice(0, 48);
    if (!Object.keys(safePatch).length) return false;
    setProjectStateTracked((previous) => {
      const sketch = normalizeSketchDocument(previous.sketchDocument);
      let roomsChanged = false;
      const rooms = sketch.rooms.map((room) => {
        const matches = String(room.id) === id || String(room.sourceRoomId || '') === id
          || String(room.navigationRoomId || '') === id;
        if (!matches) return room;
        const nextRoom = {
          ...room,
          ...(typeof safePatch.name === 'string' ? { name: safePatch.name } : {}),
          ...(typeof safePatch.type === 'string' ? { type: safePatch.type } : {}),
          revision: (Number(room.revision) || 1) + 1,
        };
        if (nextRoom.name !== room.name || nextRoom.type !== room.type) roomsChanged = true;
        return nextRoom;
      });
      const sketchDocument = roomsChanged
        ? normalizeSketchDocument({ ...sketch, rooms, revision: (Number(sketch.revision) || 0) + 1, updatedAt: new Date().toISOString() })
        : previous.sketchDocument;
      let nextRoomProperties = {
        ...(previous.roomProperties || {}),
        [id]: { ...(previous.roomProperties?.[id] || {}), ...safePatch },
      };
      if (roomsChanged) {
        nextRoomProperties = syncRoomPropertiesFromSketchDocument(
          nextRoomProperties, previous.sketchDocument, sketchDocument, false,
        );
      }
      return { ...previous, sketchDocument, roomProperties: nextRoomProperties };
    }, { coalesceKey: `room-properties:${id}` });
    return true;
  };

  const projectStateMutationRef = useRef(setProjectStateTracked);
  useEffect(() => {
    projectStateMutationRef.current = setProjectStateTracked;
  }, [setProjectStateTracked]);

  const setSketchDocument = useCallback((document, options = {}) => {
    const normalized = normalizeSketchDocument(document);
    const roomUpdate = options.roomPropertiesUpdate;
    const roomId = String(roomUpdate?.roomId || '').trim();
    const patch = roomUpdate?.patch && typeof roomUpdate.patch === 'object' ? roomUpdate.patch : null;
    const safePatch = {};
    if (typeof patch?.name === 'string') safePatch.name = patch.name.trim().slice(0, 120);
    if (typeof patch?.type === 'string') safePatch.type = patch.type.trim().slice(0, 48);

    projectStateMutationRef.current((previous) => {
      let nextRoomProperties = syncRoomPropertiesFromSketchDocument(
        previous.roomProperties,
        previous.sketchDocument,
        normalized,
        options.syncRoomProperties === true,
      );
      if (roomId && Object.keys(safePatch).length) {
        nextRoomProperties = {
          ...nextRoomProperties,
          [roomId]: { ...(nextRoomProperties[roomId] || {}), ...safePatch },
        };
      }
      return {
        ...previous,
        sketchDocument: normalized,
        roomProperties: nextRoomProperties,
      };
    }, {
      history: options.history !== false,
      coalesceKey: options.coalesceKey || 'sketch-document',
    });
    return normalized;
  }, []);

  const setRoomCeilingDesigns = (ceilings) => {
    const safeCeilings = Array.isArray(ceilings) ? ceilings.filter((item) => (
      item && item.id && (Array.isArray(item.polygon) || Array.isArray(item.boundary?.outer))
    )) : [];
    setProjectStateTracked(prev => ({
      ...prev,
      ceilingDesigns: safeCeilings,
      ceilings: safeCeilings, // Backward-compatible alias for older editor builds.
    }), { coalesceKey: 'room-ceilings' });
    return safeCeilings;
  };

  const setCeilingHiddenEntityIds = (entityIds) => {
    const uniqueIds = Array.from(new Set((Array.isArray(entityIds) ? entityIds : []).map(String).filter(Boolean)));
    setProjectStateTracked(prev => ({
      ...prev,
      ceiling_hidden_entity_ids: uniqueIds,
    }), { coalesceKey: 'ceiling-visibility' });
    return uniqueIds;
  };

  const adoptIsolatedAsset = (
    entityId,
    newInstanceId,
    fileUrl,
    assetName,
    position = [0, 0, 0],
    rotation = [0, 0, 0],
    scale = [1, 1, 1],
    metadata = {}
  ) => {
    setProjectStateTracked(prev => {
      const furniture = prev.furniture || [];
      if (furniture.some(item => item.instanceId === newInstanceId)) return prev;

      return {
        ...prev,
        furniture: [
          ...furniture,
          {
            id: entityId,
            instanceId: newInstanceId,
            name: assetName || 'Isolated Element',
            src: fileUrl,
            fileType: 'ifc',
            position: Array.isArray(position) ? [...position] : [0, 0, 0],
            rotation: Array.isArray(rotation) ? [...rotation] : [0, 0, 0],
            scale: Array.isArray(scale) ? [...scale] : [1, 1, 1],
            nativeSourceId: metadata?.nativeSourceId || entityId,
            isNativeIsolation: metadata?.isNativeIsolation !== false,
            ...(normalizeMatrix(metadata?.matrix) ? { matrix: normalizeMatrix(metadata?.matrix) } : {}),
          },
        ],
      };
    });
  };

  const persistProjectStateForCalibration = async (state) => {
    if (!jobId) throw new Error('No active project jobId for calibration persistence.');

    while (isSavingRef.current || pendingSaveRef.current) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }

    const clientRevision = writeLocalProjectSnapshot(jobId, state);
    const response = await fetch(`${API_BASE_URL}/api/projects/${jobId}/save`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-HCI-Project-Revision': String(clientRevision),
      },
      body: JSON.stringify(state),
    });
    const receipt = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(receipt?.error || `Failed to persist calibrated project state (${response.status})`);
    }
    acknowledgeLocalProjectSnapshot(jobId, state, clientRevision, receipt?.savedAt, receipt?.clientRevision);
    clearProjectRecoveryIfMatches(jobId, state);
    return true;
  };

  const normalizeDirection = (value, fallback = [0, 1, 0]) => {
    if (!Array.isArray(value) || value.length !== 3 || !value.every((part) => Number.isFinite(Number(part)))) return [...fallback];
    const vector = value.map(Number);
    const length = Math.hypot(...vector);
    return length > 1e-9 ? vector.map((part) => part / length) : [...fallback];
  };

  const scaleAlongDirection = (direction, factors, fallback) => {
    const axis = normalizeDirection(direction, fallback);
    return Math.hypot(axis[0] * factors[0], axis[1] * factors[1], axis[2] * factors[2]);
  };

  const transformPointForCalibration = (point, factors, oldSceneCenter, newSceneCenter) => {
    if (!Array.isArray(point) || point.length !== 3 || !point.every((part) => Number.isFinite(Number(part)))) return point;
    return point.map((part, axis) => newSceneCenter[axis] + (Number(part) - oldSceneCenter[axis]) * factors[axis]);
  };

  const transformWallHostForCalibration = (wallHost, factors, oldSceneCenter, newSceneCenter) => {
    if (!wallHost || typeof wallHost !== 'object') return wallHost;
    const tangent = normalizeDirection(wallHost.tangent, [1, 0, 0]);
    const normal = normalizeDirection(wallHost.normal, [0, 0, 1]);
    const up = normalizeDirection(wallHost.up, [0, 1, 0]);
    const widthFactor = scaleAlongDirection(tangent, factors, [1, 0, 0]);
    const heightFactor = scaleAlongDirection(up, factors, [0, 1, 0]);
    const thicknessFactor = scaleAlongDirection(normal, factors, [0, 0, 1]);
    const scaledBounds = wallHost.bounds && Array.isArray(wallHost.bounds.min) && Array.isArray(wallHost.bounds.max)
      ? {
          min: transformPointForCalibration(wallHost.bounds.min, factors, oldSceneCenter, newSceneCenter),
          max: transformPointForCalibration(wallHost.bounds.max, factors, oldSceneCenter, newSceneCenter),
        }
      : (wallHost.bounds || null);
    const scaledTangent = normalizeDirection(tangent.map((part, axis) => part * factors[axis]), tangent);
    const scaledUp = normalizeDirection(up.map((part, axis) => part * factors[axis]), up);
    const inverseScaledNormal = normalizeDirection(normal.map((part, axis) => part / Math.max(1e-9, factors[axis])), normal);
    return {
      ...wallHost,
      hitPoint: transformPointForCalibration(wallHost.hitPoint, factors, oldSceneCenter, newSceneCenter),
      tangent: scaledTangent,
      up: scaledUp,
      normal: inverseScaledNormal,
      bounds: scaledBounds,
      localAnchor: wallHost.localAnchor && typeof wallHost.localAnchor === 'object'
        ? { ...wallHost.localAnchor, u: Number(wallHost.localAnchor.u || 0) * widthFactor, v: Number(wallHost.localAnchor.v || 0) * heightFactor }
        : wallHost.localAnchor,
      standoff: Number.isFinite(Number(wallHost.standoff)) ? Number(wallHost.standoff) * thicknessFactor : wallHost.standoff,
    };
  };

  const scaleHostedOpeningDimensions = (dimensions, wallHost, factors) => {
    if (!dimensions || typeof dimensions !== 'object') return dimensions;
    const tangent = normalizeDirection(wallHost?.tangent, [1, 0, 0]);
    const normal = normalizeDirection(wallHost?.normal, [0, 0, 1]);
    const up = normalizeDirection(wallHost?.up, [0, 1, 0]);
    const widthFactor = scaleAlongDirection(tangent, factors, [1, 0, 0]);
    const heightFactor = scaleAlongDirection(up, factors, [0, 1, 0]);
    const thicknessFactor = scaleAlongDirection(normal, factors, [0, 0, 1]);
    return {
      ...dimensions,
      ...(Number.isFinite(Number(dimensions.width)) ? { width: Number(dimensions.width) * widthFactor } : {}),
      ...(Number.isFinite(Number(dimensions.height)) ? { height: Number(dimensions.height) * heightFactor } : {}),
      ...(Number.isFinite(Number(dimensions.thickness)) ? { thickness: Number(dimensions.thickness) * thicknessFactor } : {}),
      ...(Number.isFinite(Number(dimensions.sillHeight)) ? { sillHeight: Number(dimensions.sillHeight) * heightFactor } : {}),
    };
  };

  const transformMatrixBySceneScale = (matrix, ratio, oldSceneCenter, newSceneCenter) => {
    const m = normalizeMatrix(matrix);
    if (!m) return null;
    const tx = newSceneCenter[0] - ratio * oldSceneCenter[0];
    const ty = newSceneCenter[1] - ratio * oldSceneCenter[1];
    const tz = newSceneCenter[2] - ratio * oldSceneCenter[2];
    return [
      m[0] * ratio, m[1] * ratio, m[2] * ratio, m[3],
      m[4] * ratio, m[5] * ratio, m[6] * ratio, m[7],
      m[8] * ratio, m[9] * ratio, m[10] * ratio, m[11],
      m[12] * ratio + tx, m[13] * ratio + ty, m[14] * ratio + tz, m[15],
    ];
  };

  const transformFurnitureForCalibration = async (ratio, oldSceneCenter, newSceneCenter, matrixSnapshots = {}) => {
    if (!Number.isFinite(ratio) || ratio <= 0 ||
        !Array.isArray(oldSceneCenter) || !Array.isArray(newSceneCenter) ||
        oldSceneCenter.length !== 3 || newSceneCenter.length !== 3 ||
        !oldSceneCenter.every(Number.isFinite) || !newSceneCenter.every(Number.isFinite)) {
      throw new Error('Invalid calibration scene transform.');
    }

    const currentState = projectStateRef.current || {
      materials: {},
      furniture: [],
      structural_edits: {},
      scene_calibration: { scaleFactor: { x: 1, y: 1, z: 1 } },
    };

    const previousSceneScale = currentState.scene_calibration?.scaleFactor || { x: 1, y: 1, z: 1 };
    const safePrevious = {
      x: Number.isFinite(previousSceneScale.x) && previousSceneScale.x > 0 ? previousSceneScale.x : 1,
      y: Number.isFinite(previousSceneScale.y) && previousSceneScale.y > 0 ? previousSceneScale.y : 1,
      z: Number.isFinite(previousSceneScale.z) && previousSceneScale.z > 0 ? previousSceneScale.z : 1,
    };

    // IMPORTANT STATE INVARIANT:
    // Normal placed assets store a semantic placement target in the CURRENT IFC
    // scene frame. Native-isolated IFCs use position as the explicit model
    // translation term because their source geometry remains in IFC/world space.
    // Both are transformed by the same observed scene affine transform.
    //
    // furniture.scale is the effective authored/render scale in the CURRENT
    // scene frame. The backend rescales the main IFC; external assets therefore
    // receive the same ratio exactly once. No arbitrary offset and no extra
    // calibrationSourceScale multiplication are introduced.
    const nextFurniture = (currentState.furniture || []).map(item => {
      const position = Array.isArray(item.position) && item.position.length === 3
        ? item.position
        : [0, 0, 0];
      const scale = Array.isArray(item.scale) && item.scale.length === 3
        ? item.scale
        : [1, 1, 1];

      const sourceMatrix = normalizeMatrix(item.matrix) || normalizeMatrix(matrixSnapshots?.[item.instanceId]);
      const nextMatrix = sourceMatrix
        ? transformMatrixBySceneScale(sourceMatrix, ratio, oldSceneCenter, newSceneCenter)
        : null;

      const factors = [ratio, ratio, ratio];
      const wallHost = transformWallHostForCalibration(item.wallHost, factors, oldSceneCenter, newSceneCenter);
      return {
        ...item,
        position: transformPointForCalibration(position, factors, oldSceneCenter, newSceneCenter),
        scale: [
          scale[0] * ratio,
          scale[1] * ratio,
          scale[2] * ratio,
        ],
        ...(wallHost ? { wallHost } : {}),
        ...(item.windowDimensions ? { windowDimensions: scaleHostedOpeningDimensions(item.windowDimensions, item.wallHost, factors) } : {}),
        ...(item.doorDimensions ? { doorDimensions: scaleHostedOpeningDimensions(item.doorDimensions, item.wallHost, factors) } : {}),
        ...(nextMatrix ? { matrix: nextMatrix } : {}),
      };
    });

    const nextState = {
      ...currentState,
      furniture: nextFurniture,
      sceneFrame: {
        ...(currentState.sceneFrame || {}),
        schemaVersion: 1,
        revision: Number(currentState.sceneFrame?.revision || 0) + 1,
        modelToScene: [
          safePrevious.x * ratio, 0, 0, 0,
          0, safePrevious.y * ratio, 0, 0,
          0, 0, safePrevious.z * ratio, 0,
          0, 0, 0, 1,
        ],
        // Calibration API rewrites the canonical input.ifc geometry. The
        // compiler must not apply the same scale to the structural node again.
        geometryScaleAppliedToIfc: true,
        sourceLengthUnit: currentState.sceneFrame?.sourceLengthUnit || 'unknown',
        calibrationScale: {
          x: safePrevious.x * ratio,
          y: safePrevious.y * ratio,
          z: safePrevious.z * ratio,
        },
      },
      scene_calibration: {
        ...(currentState.scene_calibration || {}),
        scaleFactor: {
          x: safePrevious.x * ratio,
          y: safePrevious.y * ratio,
          z: safePrevious.z * ratio,
        },
        migratedToFrameScale: true,
      },
    };

    setProjectStateTracked(nextState, { history: false });
    resetHistory();
    await persistProjectStateForCalibration(nextState);
    return nextState;
  };

  // One-time migration for Phase 11 projects that stored user-scale and
  // calibration-source metadata separately. The current architecture stores
  // furniture directly in the current scene frame, so we fold the legacy scene
  // factor into the persisted furniture exactly once and mark the migration.
  const repairLegacyCalibrationState = async (oldSceneCenter, newSceneCenter) => {
    const currentState = projectStateRef.current;
    if (!currentState) return currentState;

    const sceneScale = globalSceneScale(currentState);
    const hasLegacyMetadata = (currentState.furniture || []).some(item =>
      Array.isArray(item?.calibrationSourceScale)
    );
    const alreadyMigrated = currentState.scene_calibration?.migratedToFrameScale === true;

    if (!hasLegacyMetadata || alreadyMigrated || sceneScale.every(v => Math.abs(v - 1) < 1e-9)) {
      return currentState;
    }

    if (!Array.isArray(oldSceneCenter) || !Array.isArray(newSceneCenter) ||
        oldSceneCenter.length !== 3 || newSceneCenter.length !== 3 ||
        !oldSceneCenter.every(Number.isFinite) || !newSceneCenter.every(Number.isFinite)) {
      throw new Error('Invalid legacy calibration frame.');
    }

    const nextFurniture = (currentState.furniture || []).map(item => {
      const position = Array.isArray(item.position) && item.position.length === 3 ? item.position : [0, 0, 0];
      const scale = Array.isArray(item.scale) && item.scale.length === 3 ? item.scale : [1, 1, 1];
      const wallHost = transformWallHostForCalibration(item.wallHost, sceneScale, oldSceneCenter, newSceneCenter);
      return {
        ...item,
        position: transformPointForCalibration(position, sceneScale, oldSceneCenter, newSceneCenter),
        scale: [scale[0] * sceneScale[0], scale[1] * sceneScale[1], scale[2] * sceneScale[2]],
        ...(wallHost ? { wallHost } : {}),
        ...(item.windowDimensions ? { windowDimensions: scaleHostedOpeningDimensions(item.windowDimensions, item.wallHost, sceneScale) } : {}),
        ...(item.doorDimensions ? { doorDimensions: scaleHostedOpeningDimensions(item.doorDimensions, item.wallHost, sceneScale) } : {}),
        calibrationSourceScale: undefined,
      };
    });

    const nextState = {
      ...currentState,
      furniture: nextFurniture,
      scene_calibration: {
        ...(currentState.scene_calibration || {}),
        migratedToFrameScale: true,
      },
    };

    setProjectStateTracked(nextState, { history: false });
    resetHistory();
    await persistProjectStateForCalibration(nextState);
    return nextState;
  };


  return {
    projectState,
    projectStateRef,
    projectStateHydratedRef,
    saveStatus,
    lastSavedTime,
    availableAssets,
    availableLayouts,
    layoutsLoading,
    layoutsError,
    savedLayouts,
    savedLayoutsLoading,
    savedLayoutsError,
    homeTemplates,
    toastMessage,
    customColor,
    applyMaterial,
    applyMaterialToAllWalls,
    applyMaterialDefinition,
    applyMaterialDefinitionToAllWalls,
    updateAsset,
    adjustMountedAssetPlacement,
    setFurnitureGroup,
    deleteAsset,
    replaceAsset,
    spawnAsset,
    applyTemplate,
    adoptIsolatedAsset,
    updateStructuralEdit,
    setAssetLightEnabled,
    setAssetLightIntensity,
    setRoomCeilingDesigns,
    setRoomProperties,
    setSketchDocument,
    setCeilingHiddenEntityIds,
    transformFurnitureForCalibration,
    repairLegacyCalibrationState,
    setToastMessage,
    setCustomColor,
    undo,
    redo,
    beginHistoryTransaction,
    endHistoryTransaction,
    resetHistory,
    cancelHistoryTransaction,
    canUndo: !historyApplyingRef.current && !historyTransactionRef.current && historyPastRef.current.length > 0,
    canRedo: !historyApplyingRef.current && !historyTransactionRef.current && historyFutureRef.current.length > 0,
    saveNow,
    refreshSavedLayouts,
    saveRenderedLayout,
    updateSavedLayout,
    updateSavedLayoutSnapshot,
    deleteSavedLayout,
  };
};