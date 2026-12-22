import { useState, useEffect, useRef } from 'react';
import { 
  PanelRightClose, Component, Settings2, Eye, EyeOff, Scissors, 
  Footprints, Orbit, Grid2X2, Info, Palette, Maximize2, Move, Ruler,
  Sun, Moon, Trash2, CloudCog, Loader2, Clock, Layers3, X, MousePointer2, ChevronDown, RotateCcw  
} from 'lucide-react';
import { LayoutMetadataForm } from './LayoutMetadataForm';
import { RoomPropertiesPanel } from './RoomPropertiesPanel';
import { RoomVisibilityControls } from './RoomVisibilityControls.jsx';
import { RoomMapNavigator } from './RoomMapNavigator';
import { resolveRoomPanelView } from './roomPanelState.mjs';
import { TransformInspector } from './TransformInspector';

const POSITION_RADIUS = 8;   
const ELEVATION_RANGE = [-2, 6]; 
const AXES = [
    { key: 'x', label: 'X', helper: 'Left / right' },
    { key: 'y', label: 'Y', helper: 'Up / down' },
    { key: 'z', label: 'Z', helper: 'Front / back' },
];

// Modern Color Categories
const PREDEFINED_COLORS = {
    Wood: ['#8B5A2B', '#A0522D', '#CD853F', '#DEB887', '#F5DEB3'],
    Metal: ['#2C3E50', '#7F8C8D', '#BDC3C7', '#95A5A6', '#D0D3D4'],
    Fabric: ['#2E4053', '#6C3483', '#117864', '#935116', '#FAD7A1'],
    Basics: ['#FFFFFF', '#000000', '#E74C3C', '#3498DB', '#2ECC71']
};

const formatElementType = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return 'Building element';
  const normalized = raw.replace(/^Ifc/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  const friendlyNames = {
    wall: 'Wall', walls: 'Wall', slab: 'Floor or slab', door: 'Door', window: 'Window',
    space: 'Room or space', covering: 'Surface finish', 'furnishing element': 'Furniture',
    'building element proxy': 'Building element', beam: 'Beam', column: 'Column', stair: 'Stair', railing: 'Railing',
  };
  return friendlyNames[normalized.toLowerCase()] || normalized.replace(/\b\w/g, (letter) => letter.toUpperCase());
};

export const RightPanel = ({
  isOpen, onClose, rightTab, setRightTab,
  selectedObject, selectedRoom = null, roomContext = null, onReturnToRoom, onSetTransformMode, roomFurniture = [], nativeRoomElements = [], onSelectNativeRoomElement, onSelectRoomAsset, onReplaceRoomAsset, onDeleteRoomAsset, roomProperties = {}, onUpdateRoom, onFocusRoom, onWalkRoom, isRoomFocusEditing = false, isRoomWalking = false, roomVisibilityMode = 'room-only', onRoomVisibilityModeChange, onPlanRoom, onOpenRoomCeilingDesigner, onSelectRoomBoundaryWalls, hasDesignedCeiling = false, selectedElements = [], multiSelectMode = false, onToggleMultiSelect, onToggleRoomItemSelection, onSelectRoomItems, onOpenSelectionAppearance, onClearSelection, onDeleteSelected, activeAsset, selectedAssetId,
  roomMapRooms = [], roomMapLevels = [], roomMapAnalysis = null, roomMapStatus = 'idle', roomMapError = '', roomMapJobId = null, roomMapSourceSha256 = null, activeRoomId = null, roomNavMode = 'orbit', roomCameraMode = 'free', onRoomCameraModeChange, roomPickMode = false, onRoomPickModeChange, onEnableSurfaceSelection, onSelectMapRoom, onExitRoomMode, onPlanMapRoom, onRetryRoomMap,
  customColor, handleCustomColorChange,
  updateSelectedAsset, deleteSelectedAsset, projectState,
  engineState, engineActions, adoptIsolatedAsset, updateStructuralEdit,
  onDeleteProject, isDarkMode, toggleTheme, activeSavedLayout = null, onSaveLayout, isLayoutSaving = false,
  fileNameForLayoutMetadata = '', existingSavedLayouts = [], saveStatus, onApplyToAllWalls,
  materialLibrary = [], materialLibraryLoading = false, materialLibraryError = '', selectedMaterial = null, onApplyMaterial, onApplyMaterialToAllWalls,
  wallSurfaceScope = 'both', onWallSurfaceScopeChange = () => {}, onBrowseItems = null, onPlanCamera = () => {},
  isSelectedLightFixture = false, selectedLightEnabled = false, selectedLightIntensity = 0.30, selectedLightTemperature = 4000, onToggleSelectedLight = null, onSetSelectedLightIntensity = null,
  selectedAssetTransform = null, canEditSelectedTransform = false, selectedTransformEditReason = '', onApplyAssetTransform = null,
  batchTransformCanEdit = false, batchTransformEditReason = '', batchGroupId = null,
  onBatchTranslate = null, onBatchRotate = null, onBatchScale = null, onBatchAlign = null, onBatchDistribute = null,
  onGroupSelection = null, onUngroupSelection = null
}) => {
  const [propertySubTab, setPropertySubTab] = useState('design');
  const [materialMode, setMaterialMode] = useState('color');
  const [showMaterialPicker, setShowMaterialPicker] = useState(true);
  const [paletteSearch, setPaletteSearch] = useState('');
  const [paletteBrandFilter, setPaletteBrandFilter] = useState('all');
  const [showSaveLayoutForm, setShowSaveLayoutForm] = useState(false);
  const [roomPanelView, setRoomPanelView] = useState('room');
  const [isRoomMapExpanded, setIsRoomMapExpanded] = useState(false);

  useEffect(() => {
    setRoomPanelView('room');
    setIsRoomMapExpanded(false);
  }, [roomContext?.id]);

  useEffect(() => {
    // Keep the room list as the default workspace, but move directly into the
    // contextual inspector whenever an object is selected from the canvas or
    // Room Contents. This prevents its main editing controls from being buried
    // below the inventory list.
    const nextView = resolveRoomPanelView({
      multiSelectMode,
      selectedObject,
      activeAsset,
      selectedElementsLength: selectedElements.length,
    });
    setRoomPanelView(nextView);
    if (nextView === 'selection') setRightTab('properties');
  }, [selectedObject?.id, activeAsset?.id, selectedElements.length, multiSelectMode, roomContext?.id]);

  const hasActiveRoomContext = Boolean(roomContext || selectedRoom);
  const showRoomWorkspace = Boolean((selectedRoom || roomContext) && (!roomContext || roomPanelView === 'room'));
  const isMultiSelection = selectedElements.length > 1;
  const selectedWallCount = selectedElements.filter(item => item?.isWall).length;
  const selectedAssetCount = selectedElements.length - selectedWallCount;
  const hasWallSelection = selectedWallCount > 0 || String(selectedObject?.type || '').toLowerCase().includes('ifcwall');

  const paletteColors = materialLibrary.filter((material) => material.kind === 'color');
  const paletteBrands = [...new Set(paletteColors.map((material) => material.brand || 'General colours'))].sort((a, b) => a.localeCompare(b));
  const filteredPaletteColors = paletteColors.filter((material) => {
    const query = paletteSearch.trim().toLowerCase();
    const matchesBrand = paletteBrandFilter === 'all' || (material.brand || 'General colours') === paletteBrandFilter;
    const haystack = [material.name, material.color, material.category, material.brand, material.collection, material.shadeCode, material.shade_code].filter(Boolean).join(' ').toLowerCase();
    return matchesBrand && (!query || haystack.includes(query));
  });

  const filteredSurfaceMaterials = materialLibrary.filter((material) => {
    if (material.kind !== materialMode || materialMode === 'color') return false;
    const query = paletteSearch.trim().toLowerCase();
    const haystack = [material.name, material.category, material.brand, material.collection, material.shadeCode, material.shade_code].filter(Boolean).join(' ').toLowerCase();
    return !query || haystack.includes(query);
  });

  // Unified State for Transform
  const [liveTransform, setLiveTransform] = useState({ 
      x: 0, y: 0, z: 0, rotY: 0, scaleX: 1, scaleY: 1, scaleZ: 1 
  });
  const boundsRef = useRef({ xMin: -8, xMax: 8, zMin: -8, zMax: 8 });

  useEffect(() => {
    setPropertySubTab('design');
  }, [selectedObject?.id, selectedAssetId, isMultiSelection]);

  // True BIM Resize state (native architectural elements only)
  const [bimDimensions, setBimDimensions] = useState(null);
  const [isInspecting, setIsInspecting] = useState(false);
  // Snapshot of the dimensions as originally inspected, used purely to
  // compute a scale RATIO (new / original) — never sent anywhere, never
  // mutated. bimDimensions above is the editable, user-facing copy.
  const originalDimensionsRef = useRef(null);

  // Sync transform locally based on what was selected
  useEffect(() => {
    if (activeAsset) {
        // It's a dynamically placed asset
        const pos = activeAsset.position || [0, 0, 0];
        const rot = activeAsset.rotation || [0, 0, 0];
        const scale = activeAsset.scale || [1, 1, 1];

        setLiveTransform({ 
            x: pos[0], y: pos[1], z: pos[2], rotY: rot[1] || 0,
            scaleX: scale[0], scaleY: scale[1], scaleZ: scale[2]
        });

        boundsRef.current = {
            xMin: pos[0] - POSITION_RADIUS, xMax: pos[0] + POSITION_RADIUS,
            zMin: pos[2] - POSITION_RADIUS, zMax: pos[2] + POSITION_RADIUS,
        };
    } else if (selectedObject) {
        // It's a native asset in the floor plan (uses relative offset)
        const offset = selectedObject.offset || [0, 0, 0];
        setLiveTransform({
            x: offset[0], y: offset[1], z: offset[2], rotY: 0, scaleX: 1, scaleY: 1, scaleZ: 1
        });
        boundsRef.current = { xMin: -5, xMax: 5, zMin: -5, zMax: 5 };
    }
  }, [selectedAssetId, selectedObject?.id]);

  // Fetch true BIM dimensions whenever the selected native element changes
  useEffect(() => {
    let cancelled = false;

    // A "native element" is one where selectedObject exists but activeAsset doesn't
    if (selectedObject && !activeAsset && !isMultiSelection) {
      setIsInspecting(true);
      engineActions.inspectNativeElement(selectedObject.id).then((data) => {
        if (cancelled) return;
        if (data && !data.error) {
          const dims = {
            height: data.height ?? 0,
            width: data.width ?? 0,
            length: data.length ?? 0,
          };
          setBimDimensions(dims);
          originalDimensionsRef.current = dims; // baseline for ratio math
        } else {
          setBimDimensions(null);
          originalDimensionsRef.current = null;
        }
        setIsInspecting(false);
      });
    } else {
      setBimDimensions(null);
      originalDimensionsRef.current = null;
      setIsInspecting(false);
    }

    return () => { cancelled = true; };
  }, [selectedObject?.id, isMultiSelection]);

  const handleSlider = (axis, rawValue, type) => {
    const value = parseFloat(rawValue);

    if (type === 'scale') {
        setLiveTransform(prev => ({ ...prev, [axis === 0 ? 'scaleX' : axis === 1 ? 'scaleY' : 'scaleZ']: value }));
        engineActions.updateDynamicTransform(selectedAssetId, 'scale', axis, value);
        updateSelectedAsset(axis, value, false, true); // Hook sync
    }
    else if (type === 'rotation') {
        setLiveTransform(prev => ({ ...prev, rotY: value }));
        engineActions.updateDynamicTransform(selectedAssetId, 'rotation', 1, value);
        updateSelectedAsset(1, value, true); // Hook sync
    } 
    else if (type === 'position') {
        setLiveTransform(prev => ({ ...prev, [axis === 0 ? 'x' : axis === 1 ? 'y' : 'z']: value }));
        if (activeAsset) {
            engineActions.updateDynamicTransform(selectedAssetId, 'position', axis, value);
            updateSelectedAsset(axis, value, false); // Hook sync
        } else if (selectedObject) {
            engineActions.updateNativeOffset(selectedObject.id, axis, value);
        }
    }
  };

  return (
    <div className={`relative flex flex-col h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 transition-all duration-300 z-20 ${isOpen ? 'w-[340px]' : 'w-0 overflow-hidden border-none'}`}>
      
      {/* ── Global Controls Header ── */}
      <div className="flex flex-col gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0 bg-slate-50 dark:bg-slate-900/50">
        
        {/* Row 1: Close Panel, Save, Theme & Delete */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 rounded transition-colors" title="Close Panel">
              <PanelRightClose className="w-4 h-4"/>
            </button>
            <button 
              onClick={() => {
                if (isLayoutSaving) return;
                if (activeSavedLayout?.id) onSaveLayout?.();
                else setShowSaveLayoutForm(true);
              }}
              disabled={isLayoutSaving}
              className="flex items-center gap-2 bg-[#ff914d] hover:bg-[#ff7a28] disabled:opacity-75 disabled:cursor-wait text-white px-3 py-1.5 rounded-md text-[10px] font-bold tracking-wide transition-colors shadow-sm"
              title={activeSavedLayout?.id ? `Save changes to ${activeSavedLayout.name}` : 'Save a reusable version of this design'}
            >
              {isLayoutSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin"/> : <Layers3 className="w-3.5 h-3.5"/>}
              {isLayoutSaving ? 'Saving…' : 'Save design'}
            </button>
          </div>

          <div className="flex items-center gap-1 bg-white dark:bg-slate-800 rounded-md shadow-sm border border-slate-200 dark:border-slate-700 p-0.5">
            <button onClick={toggleTheme} className="p-1.5 text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 rounded transition-colors" title="Toggle Theme">
              {isDarkMode ? <Sun className="w-3.5 h-3.5"/> : <Moon className="w-3.5 h-3.5"/>}
            </button>
            <div className="w-px h-3 bg-slate-300 dark:bg-slate-600"></div>
            <button onClick={onDeleteProject} className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 rounded transition-colors" title="Delete this project and its working data">
              <Trash2 className="w-3.5 h-3.5"/>
            </button>
          </div>
        </div>

        {/* Row 2: Status & Tabs */}
        <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              {saveStatus === 'saving' ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" /><span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">Saving changes…</span></>
              ) : saveStatus === 'saved' ? (
                <><CloudCog className="h-3.5 w-3.5 text-emerald-500" /><span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">All changes saved</span></>
              ) : (
                <><Clock className="h-3.5 w-3.5 text-amber-500" /><span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">Changes not saved yet</span></>
              )}
            </div>

            <div className="flex bg-slate-200 dark:bg-slate-800 rounded-md p-0.5">
                <button onClick={() => setRightTab('properties')} className={`px-3 py-1.5 text-[11px] font-semibold rounded-lg shadow-sm transition-all ${rightTab === 'properties' ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}>Properties</button>
                <button onClick={() => setRightTab('settings')} className={`px-3 py-1.5 text-[11px] font-semibold rounded-lg shadow-sm transition-all ${rightTab === 'settings' ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}>Settings</button>
            </div>
        </div>
      </div>

      {rightTab === 'properties' && (roomMapRooms.length > 0 || roomMapStatus === 'loading' || roomMapStatus === 'error') && (
        hasActiveRoomContext ? (
          <div className="shrink-0 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setIsRoomMapExpanded((value) => !value)}
              aria-expanded={isRoomMapExpanded}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-slate-100 dark:hover:bg-slate-800/70"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Grid2X2 className="h-4 w-4 shrink-0 text-[#ff914d]" />
                <span className="min-w-0">
                  <span className="block text-[10px] font-bold text-slate-800 dark:text-slate-100">Room navigation</span>
                  <span className="mt-0.5 block truncate text-[9px] text-slate-500 dark:text-slate-400">
                    {roomMapRooms.length} rooms · {roomContext?.label || selectedRoom?.label || 'Choose another room'}
                  </span>
                </span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${isRoomMapExpanded ? 'rotate-180' : ''}`} />
            </button>
            {isRoomMapExpanded && (
              <div className="mt-1 max-h-[34vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700">
                <RoomMapNavigator
                  rooms={roomMapRooms}
                  levels={roomMapLevels}
                  jobId={roomMapJobId}
                  expectedSourceSha256={roomMapSourceSha256}
                  analysis={roomMapAnalysis}
                  status={roomMapStatus}
                  error={roomMapError}
                  onRetry={onRetryRoomMap}
                  activeRoomId={activeRoomId || roomContext?.id || selectedRoom?.id || null}
                  roomProperties={roomProperties}
                  onSelectRoom={onSelectMapRoom}
                  onExitRoom={onExitRoomMode}
                  onPlanRoom={onPlanMapRoom}
                  roomCameraMode={roomCameraMode}
                  onRoomCameraModeChange={onRoomCameraModeChange}
                  roomPickMode={roomPickMode}
                  onRoomPickModeChange={onRoomPickModeChange}
                  isDarkMode={isDarkMode}
                />
              </div>
            )}
          </div>
        ) : (
          <RoomMapNavigator
            rooms={roomMapRooms}
            levels={roomMapLevels}
            jobId={roomMapJobId}
            expectedSourceSha256={roomMapSourceSha256}
            analysis={roomMapAnalysis}
            status={roomMapStatus}
            error={roomMapError}
            onRetry={onRetryRoomMap}
            activeRoomId={activeRoomId || roomContext?.id || selectedRoom?.id || null}
            roomProperties={roomProperties}
            onSelectRoom={onSelectMapRoom}
            onExitRoom={onExitRoomMode}
            onPlanRoom={onPlanMapRoom}
            roomCameraMode={roomCameraMode}
            onRoomCameraModeChange={onRoomCameraModeChange}
            roomPickMode={roomPickMode}
            onRoomPickModeChange={onRoomPickModeChange}
            isDarkMode={isDarkMode}
          />
        )
      )}

      {showSaveLayoutForm && !activeSavedLayout?.id && (
        <div className="absolute inset-0 z-[80] overflow-y-auto bg-slate-950/60 p-3 backdrop-blur-sm">
          <div className="min-h-full rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#d96b25]">Saved design</p>
                <h3 className="mt-1 text-lg font-bold text-slate-900 dark:text-white">Save this design</h3>
                <p className="mt-1 text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">We’ll prepare a reusable saved design in the background, including a preview image.</p>
              </div>
              <button type="button" onClick={() => setShowSaveLayoutForm(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5 dark:hover:text-white" aria-label="Close save layout form">
                <X className="h-4 w-4" />
              </button>
            </div>
            <LayoutMetadataForm
              mode="create"
              fileName={fileNameForLayoutMetadata}
              existingLayouts={existingSavedLayouts}
              submitting={isLayoutSaving}
              onSubmit={async (metadata) => {
                const saved = await onSaveLayout?.(metadata);
                if (saved) setShowSaveLayoutForm(false);
              }}
              onCancel={() => setShowSaveLayoutForm(false)}
            />
          </div>
        </div>
      )}

      {/* ── Properties Tab ── */}
      {rightTab === 'properties' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {roomContext && (selectedObject || activeAsset) && !showRoomWorkspace && (
              <div className="shrink-0 px-3 pt-3">
                <RoomVisibilityControls mode={roomVisibilityMode} onChange={onRoomVisibilityModeChange} compact isDarkMode={isDarkMode} />
              </div>
            )}
            {showRoomWorkspace ? (
                <RoomPropertiesPanel
                  room={selectedRoom || roomContext}
                  roomProperties={roomProperties}
                  onUpdateRoom={onUpdateRoom}
                  onFocusRoom={onFocusRoom}
                  onWalkRoom={onWalkRoom}
                  isRoomFocusEditing={isRoomFocusEditing}
                  isRoomWalking={isRoomWalking}
                  roomVisibilityMode={roomVisibilityMode}
                  onRoomVisibilityModeChange={onRoomVisibilityModeChange}
                  onPlanRoom={onPlanRoom}
                  onOpenCeilingDesigner={onOpenRoomCeilingDesigner}
                  onEnableSurfaceSelection={onEnableSurfaceSelection}
                  roomPickMode={roomPickMode}
                  onSelectBoundaryWalls={onSelectRoomBoundaryWalls}
                  roomFurniture={roomFurniture}
                  nativeModelElements={nativeRoomElements}
                  onSelectNativeModelElement={onSelectNativeRoomElement}
                  onSelectRoomAsset={onSelectRoomAsset}
                  onReplaceRoomAsset={onReplaceRoomAsset}
                  onDeleteRoomAsset={onDeleteRoomAsset}
                  onBrowseItems={onBrowseItems}
                  hasDesignedCeiling={hasDesignedCeiling}
                  isDarkMode={isDarkMode}
                  selectedElements={selectedElements}
                  multiSelectMode={multiSelectMode}
                  onToggleMultiSelect={onToggleMultiSelect}
                  onToggleRoomItemSelection={onToggleRoomItemSelection}
                  onSelectRoomItems={onSelectRoomItems}
                  onOpenSelectionProperties={() => setRoomPanelView('selection')}
                  onOpenSelectionAppearance={() => {
                    setRoomPanelView('selection');
                    window.setTimeout(() => onOpenSelectionAppearance?.(), 160);
                  }}
                  onDeleteSelected={onDeleteSelected}
                  onClearSelection={onClearSelection}
                />
            ) : !(selectedObject || activeAsset) ? (
                <div className="flex-1 overflow-y-auto px-4 py-6 text-slate-500 dark:text-slate-400">
                    <div className="mx-auto flex max-w-[270px] flex-col items-center text-center">
                        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-orange-200 bg-orange-50 text-[#ff914d] shadow-sm dark:border-orange-500/20 dark:bg-orange-500/10">
                            <MousePointer2 className="h-6 w-6" />
                        </div>
                        <p className="mt-4 text-base font-bold text-slate-900 dark:text-white">Select something to edit</p>
                        <p className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">Click a wall, door, floor or furniture item in the model. Its editing options will appear here.</p>
                    </div>
                    <div className="mx-auto mt-6 max-w-[280px] space-y-3">
                        <div className="flex gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/60">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-200"><MousePointer2 className="h-4 w-4" /></span>
                            <div><p className="text-xs font-semibold text-slate-800 dark:text-slate-100">Choose an element</p><p className="mt-0.5 text-[10px] leading-4 text-slate-500 dark:text-slate-400">Click it in the 3D view or the Model list.</p></div>
                        </div>
                        <div className="flex gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/60">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-[#ff914d] dark:bg-orange-500/10"><Palette className="h-4 w-4" /></span>
                            <div><p className="text-xs font-semibold text-slate-800 dark:text-slate-100">Make it yours</p><p className="mt-0.5 text-[10px] leading-4 text-slate-500 dark:text-slate-400">Change its look, position or size from the tabs above.</p></div>
                        </div>
                        {onBrowseItems && (
                          <button
                            type="button"
                            onClick={() => onBrowseItems?.('')}
                            className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#ff914d]/25 bg-[#ff914d]/10 px-3 py-2.5 text-left text-xs font-bold text-[#e97831] transition hover:border-[#ff914d]/45 hover:bg-[#ff914d]/15 dark:text-orange-200"
                          >
                            <span>Browse furniture & accessories</span>
                            <span aria-hidden="true">→</span>
                          </button>
                        )}
                        <p className="px-1 text-center text-[10px] leading-4 text-slate-400">Your changes can be reversed with Undo at the top of the canvas.</p>
                    </div>
                </div>
            ) : (
                <>
                    {roomContext && (
                      <div className="mx-4 mt-3 rounded-xl border border-[#ff914d]/25 bg-[#ff914d]/[0.07] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#e97831]">Room workspace</p>
                            <p className="mt-0.5 truncate text-[11px] font-bold text-slate-800 dark:text-slate-100">{roomContext.label || roomContext.semanticSpace?.name || 'Selected room'}</p>
                          </div>
                          <button type="button" onClick={() => { setRoomPanelView('room'); onReturnToRoom?.(); }} className="shrink-0 rounded-lg border border-[#ff914d]/30 px-2.5 py-1.5 text-[9px] font-bold text-[#e97831] transition hover:bg-[#ff914d]/10">Back to room</button>
                        </div>
                        {activeAsset && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {[
                              { mode: 'move', label: 'Move', Icon: Move },
                              { mode: 'rotate', label: 'Rotate', Icon: RotateCcw },
                              { mode: 'stretch', label: 'Resize', Icon: Maximize2 },
                            ].map(({ mode, label, Icon }) => {
                              const active = engineState?.transformMode === mode;
                              return (
                                <button
                                  key={mode}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => onSetTransformMode?.(mode)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[9px] font-bold transition ${active
                                    ? 'border-[#ff914d] bg-[#ff914d] text-white shadow-sm'
                                    : 'border-slate-300 text-slate-600 hover:border-[#ff914d]/60 dark:border-slate-700 dark:text-slate-300'}`}
                                >
                                  <Icon className="h-3 w-3" /> {label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
                        <h3 className="text-slate-900 dark:text-white font-bold text-sm break-all">{isMultiSelection ? `${selectedElements.length} items selected` : (activeAsset ? projectState.furniture.find(f => f.instanceId === selectedAssetId)?.name : (selectedObject.name || formatElementType(selectedObject.type)))}</h3>
                        <span className="text-indigo-500 dark:text-indigo-400 text-[10px] uppercase tracking-wider font-bold">{isMultiSelection ? `${selectedWallCount} walls${selectedAssetCount ? ` · ${selectedAssetCount} other items` : ''}` : (activeAsset ? 'Placed item' : formatElementType(selectedObject.type))}</span>
                    </div>

                    <div className="flex border-b border-slate-200 dark:border-slate-800 shrink-0">
                        <button onClick={() => setPropertySubTab('details')} className={`flex-1 py-2.5 text-[11px] font-bold tracking-wider uppercase transition-colors ${propertySubTab === 'details' ? 'text-indigo-600 dark:text-indigo-400 border-b-2 border-[#ff914d]' : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}>Details</button>
                        <button onClick={() => setPropertySubTab('design')} className={`flex-1 py-2.5 text-[11px] font-bold tracking-wider uppercase transition-colors ${propertySubTab === 'design' ? 'text-indigo-600 dark:text-indigo-400 border-b-2 border-[#ff914d]' : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800/50'}`}>Appearance & position</button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5">
                        
                        {propertySubTab === 'details' && selectedObject && (
                            <div className="space-y-6">
                                {Object.entries(selectedObject?.groupedProperties || {}).map(([groupName, properties]) => (
                                    <div key={groupName}>
                                        <h4 className="py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2 border-b border-slate-100 dark:border-slate-800/50">{groupName}</h4>
                                        <div className="space-y-1.5">
                                            {properties.map((prop, index) => (
                                                <div key={index} className="flex justify-between items-baseline text-xs">
                                                    <span className="text-slate-500 w-1/2 pr-2 leading-tight">{prop.name}</span>
                                                    <span className="text-slate-900 dark:text-slate-300 font-mono text-right break-all w-1/2">{prop.value || '-'}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}

                        {propertySubTab === 'details' && activeAsset && !selectedObject && (
                            <div className="text-center py-8 text-slate-500 text-xs italic">No IFC metadata found for this asset.</div>
                        )}

                        {propertySubTab === 'design' && (selectedObject || activeAsset) && (
                            <div className="space-y-8 pb-8">
                                {engineState.isStretching && (
                                  <div className="flex items-center gap-2 px-3 py-2 bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-200 dark:border-indigo-800 rounded-lg text-xs font-semibold text-indigo-600 dark:text-indigo-400 animate-pulse">
                                    <span className="w-2 h-2 rounded-full bg-indigo-500 inline-block"></span>
                                    Stretching — release mouse to apply
                                  </div>
                                )}
                                {isMultiSelection && (
                                  <TransformInspector
                                    mode="batch"
                                    batchCount={selectedElements.length}
                                    batchCanEdit={batchTransformCanEdit}
                                    batchEditReason={batchTransformEditReason}
                                    onBatchTranslate={onBatchTranslate}
                                    onBatchRotate={onBatchRotate}
                                    onBatchScale={onBatchScale}
                                    onBatchAlign={onBatchAlign}
                                    onBatchDistribute={onBatchDistribute}
                                    groupId={batchGroupId}
                                    onGroup={onGroupSelection}
                                    onUngroup={onUngroupSelection}
                                  />
                                )}
                                {!isMultiSelection && activeAsset && (
                                  <TransformInspector
                                    mode="single"
                                    transform={selectedAssetTransform}
                                    canEdit={canEditSelectedTransform}
                                    editReason={selectedTransformEditReason}
                                    onApplySingle={onApplyAssetTransform}
                                  />
                                )}
                                {isSelectedLightFixture && (
                                  <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-500/25 dark:bg-amber-500/5">
                                    <div className="flex items-center justify-between gap-3">
                                      <div><h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">Fixture lighting</h4><p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">Controls this selected light only.</p></div>
                                      <button type="button" onClick={onToggleSelectedLight} className={`rounded-lg px-3 py-2 text-[10px] font-bold transition ${selectedLightEnabled ? 'bg-slate-800 text-white hover:bg-slate-700 dark:bg-slate-700' : 'bg-amber-400 text-amber-950 hover:bg-amber-300'}`}>{selectedLightEnabled ? 'Turn off' : 'Turn on'}</button>
                                    </div>
                                    <label className="mt-3 block text-[10px] font-semibold text-slate-600 dark:text-slate-300">Brightness <span className="float-right tabular-nums">{Math.round(Number(selectedLightIntensity) * 100)}%</span><input type="range" min="0.02" max="0.55" step="0.01" value={Number(selectedLightIntensity) || 0.30} onChange={(event) => onSetSelectedLightIntensity?.(Number(event.target.value), Number(selectedLightTemperature) || 4000)} className="mt-2 w-full accent-amber-500" /></label>
                                    <label className="mt-3 block text-[10px] font-semibold text-slate-600 dark:text-slate-300">Colour temperature <span className="float-right tabular-nums">{Math.round(Number(selectedLightTemperature) || 4000)} K</span><input type="range" min="2700" max="6500" step="100" value={Number(selectedLightTemperature) || 4000} onChange={(event) => onSetSelectedLightIntensity?.(Number(selectedLightIntensity) || 0.30, Number(event.target.value))} className="mt-2 w-full accent-amber-500" /></label>
                                    <p className="mt-2 text-[9px] leading-4 text-slate-500 dark:text-slate-400">The light is an editor preview. Matching 360/4K render illumination still requires renderer integration.</p>
                                  </section>
                                )}
                                {/* Material Library */}
                                <div id="hci-surface-finish-section" className="scroll-mt-4">
                                  <div className="mb-3 flex items-center justify-between gap-2">
                                    <button type="button" onClick={() => setShowMaterialPicker((open) => !open)} aria-expanded={showMaterialPicker} className="flex min-w-0 items-start gap-2 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-[#ff914d]/60">
                                      <div className="min-w-0"><h4 className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100"><Palette className="h-3.5 w-3.5 text-[#ff914d]"/> Appearance <ChevronDown className={`ml-1 h-3.5 w-3.5 text-slate-400 transition-transform ${showMaterialPicker ? 'rotate-180' : ''}`} /></h4><p className="mt-1 text-[10px] leading-4 text-slate-500 dark:text-slate-400">Choose a color, fabric or texture for the selected surface.</p></div>
                                    </button>
                                    <span className="shrink-0 text-[9px] text-slate-400 dark:text-slate-500">Finish library</span>
                                  </div>
                                  {showMaterialPicker && (
                                  <div className="space-y-3">
                                  {!activeAsset && hasWallSelection && (
                                    <div className="mb-3 rounded-xl border border-indigo-200/80 bg-indigo-50/70 p-2.5 dark:border-indigo-500/20 dark:bg-indigo-500/5">
                                      <div className="flex items-center justify-between gap-3">
                                        <div>
                                          <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-indigo-500 dark:text-indigo-300">Apply to wall side</p>
                                          <p className="mt-0.5 text-[8px] text-slate-500 dark:text-slate-400">Choose the side before picking a finish.</p>
                                        </div>
                                        <select
                                          value={wallSurfaceScope}
                                          onChange={(e) => onWallSurfaceScopeChange(e.target.value)}
                                          className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-[9px] font-bold text-slate-700 outline-none focus:border-indigo-400 dark:border-indigo-500/30 dark:bg-slate-900 dark:text-slate-200"
                                        >
                                          <option value="interior">Interior</option>
                                          <option value="exterior">Exterior</option>
                                          <option value="both">Both sides</option>
                                        </select>
                                      </div>
                                    </div>
                                  )}
                                  <div className="flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 mb-3">
                                    {['color','fabric','texture'].map(tab => (
                                      <button key={tab} type="button" onClick={() => { setMaterialMode(tab); setPaletteSearch(''); }} className={`flex-1 py-1.5 rounded-lg text-[9px] font-bold transition-colors ${materialMode === tab ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}>{tab === 'color' ? 'Palette' : tab === 'fabric' ? 'Fabric' : 'Texture'}</button>
                                    ))}
                                  </div>
                                  {materialMode === 'color' && (
                                    <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200 dark:border-slate-700/50 space-y-3">
                                      <div className="flex items-center gap-3">
                                        <label className="relative w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-600 overflow-hidden shrink-0 cursor-pointer shadow-sm">
                                          <span className="absolute inset-0" style={{ backgroundColor: customColor || '#FFFFFF' }} />
                                          <input aria-label="Choose material color" type="color" value={customColor || '#FFFFFF'} onChange={(e) => handleCustomColorChange(e, wallSurfaceScope)} className="absolute inset-0 opacity-0 cursor-pointer" />
                                        </label>
                                        <div><div className="text-[9px] text-slate-400 uppercase tracking-wider">Current color</div><div className="font-mono text-xs text-slate-700 dark:text-slate-200 mt-1">{(customColor || '#FFFFFF').toUpperCase()}</div></div>
                                      </div>
                                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
                                        <input value={paletteSearch} onChange={(event) => setPaletteSearch(event.target.value)} placeholder="Search shade, code or HEX…" aria-label="Search architectural color palette" className="min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[10px] text-slate-700 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" />
                                        <select value={paletteBrandFilter} onChange={(event) => setPaletteBrandFilter(event.target.value)} aria-label="Filter color palette by brand" className="min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[10px] text-slate-700 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                                          <option value="all">All brands / palettes</option>
                                          {paletteBrands.map((brand) => <option key={brand} value={brand}>{brand}</option>)}
                                        </select>
                                      </div>
                                      <div className="max-h-72 overflow-y-auto pr-1">
                                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                          {filteredPaletteColors.map((material) => (
                                            <button key={material.id} type="button" title={`${material.name} · ${material.brand || material.category || 'Color'} · ${material.collection || ''} · ${material.shadeCode || ''} · ${material.color}`} onClick={() => onApplyMaterial?.(material, wallSurfaceScope)} className={`flex min-w-0 items-center gap-2 rounded-lg border p-1.5 text-left transition-colors ${selectedMaterial?.kind === 'color' && selectedMaterial?.color?.toUpperCase() === material.color.toUpperCase() ? 'border-[#ff914d] bg-orange-50 ring-1 ring-[#ff914d]/20 dark:bg-orange-500/10' : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600'}`}>
                                              <span className="h-9 w-9 shrink-0 rounded-md border border-black/10 dark:border-white/10" style={{ backgroundColor: material.color }} />
                                              <span className="min-w-0 flex-1"><span className="block truncate text-[10px] font-bold text-slate-700 dark:text-slate-200">{material.name}</span><span className="block truncate text-[9px] text-slate-400">{[material.brand, material.collection, material.shadeCode].filter(Boolean).join(' · ') || material.category}</span><span className="block font-mono text-[9px] text-slate-500">{String(material.color || '#FFFFFF').toUpperCase()}</span></span>
                                            </button>
                                          ))}
                                        </div>
                                        {!filteredPaletteColors.length && <p className="px-2 py-3 text-center text-[10px] text-slate-400">No palette colors match this search.</p>}
                                      </div>
                                    </div>
                                  )}
                                  {materialMode !== 'color' && (
                                    <div>
                                      <input value={paletteSearch} onChange={(event) => setPaletteSearch(event.target.value)} placeholder={`Search ${materialMode === 'fabric' ? 'fabrics' : 'textures'}…`} aria-label={`Search ${materialMode} library`} className="mb-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[10px] text-slate-700 outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" />
                                      <div className="max-h-64 overflow-y-auto overscroll-contain pr-1">
                                        <div className="grid grid-cols-2 gap-2">
                                          {filteredSurfaceMaterials.map((material) => (
                                            <button key={material.id} type="button" onClick={() => onApplyMaterial?.(material, wallSurfaceScope)} className={`group flex min-w-0 items-center gap-2 rounded-xl border p-2 text-left transition-all ${selectedMaterial?.kind === material.kind && (selectedMaterial?.id === material.id || selectedMaterial?.materialAssetId === material.materialAssetId || selectedMaterial?.slug === material.slug || selectedMaterial?.texture?.id === material.slug || selectedMaterial?.texture?.id === material.id) ? 'border-[#ff914d] bg-orange-50 dark:bg-orange-500/10 ring-1 ring-[#ff914d]/30' : 'border-slate-200/80 dark:border-slate-700/70 hover:border-slate-300 dark:hover:border-slate-600'}`}>
                                              <span className="h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-black/10 bg-cover bg-center shadow-sm dark:border-white/10" style={{ backgroundColor: material.color || '#FFFFFF', backgroundImage: (material.textureSrc || material.texture?.src) ? `url(${material.textureSrc || material.texture.src})` : 'none' }} />
                                              <span className="min-w-0 flex-1"><span className="block truncate text-[9px] font-semibold text-slate-700 dark:text-slate-200">{material.name}</span><span className="mt-0.5 block truncate text-[8px] text-slate-400">{material.category || material.brand || 'Surface finish'}</span></span>
                                            </button>
                                          ))}
                                        </div>
                                      </div>
                                      {!filteredSurfaceMaterials.length && !materialLibraryLoading && (
                                        <div className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-center dark:border-slate-700">
                                          <p className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">{materialLibraryError ? 'Material library unavailable' : paletteSearch.trim() ? 'No matching finishes' : `No ${materialMode === 'fabric' ? 'fabrics' : 'textures'} uploaded yet`}</p>
                                          <p className="mt-1 text-[9px] leading-4 text-slate-400">{materialLibraryError || (paletteSearch.trim() ? 'Try another search term.' : 'Open Admin → Surface Materials to upload and manage reusable finishes.')}</p>
                                        </div>
                                      )}
                                      {materialLibraryLoading && (
                                        <div className="mt-2 flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-4 text-[10px] text-slate-400 dark:border-slate-700"><span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-500" /> Loading surface materials…</div>
                                      )}
                                    </div>
                                  )}
                                  {onApplyMaterialToAllWalls && hasWallSelection && (selectedMaterial || materialMode === 'color') && (selectedMaterial || customColor) && (
                                    <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-700/50">
                                      <button type="button" onClick={() => onApplyMaterialToAllWalls(selectedMaterial || materialLibrary.find(m => m.kind === 'color' && m.color.toUpperCase() === (customColor || '').toUpperCase()) || { kind:'color', color:customColor, rgb:[parseInt(customColor.slice(1,3),16)/255,parseInt(customColor.slice(3,5),16)/255,parseInt(customColor.slice(5,7),16)/255] }, wallSurfaceScope)} className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-indigo-200 dark:border-indigo-500/25 bg-indigo-50 dark:bg-indigo-500/8 text-indigo-700 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/14 transition-colors">
                                        <span className="text-left"><span className="block text-[10px] font-bold">Apply finish to every wall</span><span className="block text-[9px] text-indigo-500/80 dark:text-indigo-300/70 mt-0.5">Use this color, fabric or texture across the walls</span></span>
                                        <span className="text-[9px] font-bold uppercase tracking-wider">Apply →</span>
                                      </button>
                                    </div>
                                  )}
                                  </div>
                                  )}
                                </div>

                                {!isMultiSelection && !activeAsset && selectedObject && (
                                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/40">
                                    <h4 className="mb-3 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                      <Move className="h-3.5 w-3.5"/> Native element offset
                                    </h4>
                                    <div className="space-y-3">
                                      {AXES.map((axis, index) => (
                                        <label key={axis.key} className="block">
                                          <span className="mb-1 flex justify-between text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                            <span>{axis.helper} ({axis.key.toUpperCase()})</span>
                                            <span className="font-mono text-indigo-500">{[liveTransform.x, liveTransform.y, liveTransform.z][index].toFixed(2)} m</span>
                                          </span>
                                          <input
                                            type="range"
                                            min={index === 1 ? ELEVATION_RANGE[0] : index === 0 ? boundsRef.current.xMin : boundsRef.current.zMin}
                                            max={index === 1 ? ELEVATION_RANGE[1] : index === 0 ? boundsRef.current.xMax : boundsRef.current.zMax}
                                            step="0.02"
                                            value={[liveTransform.x, liveTransform.y, liveTransform.z][index]}
                                            onChange={(event) => handleSlider(index, event.target.value, 'position')}
                                            className="w-full accent-indigo-500"
                                          />
                                        </label>
                                      ))}
                                    </div>
                                    <button
                                      type="button"
                                      className="mt-3 w-full rounded-lg bg-[#ff914d] py-2 text-xs font-semibold text-white transition hover:bg-[#f17d35]"
                                      onClick={() => engineActions.isolateAndMakeMoveable(selectedObject.id, adoptIsolatedAsset, updateStructuralEdit)}
                                      title="Create an editable isolated copy of this native IFC element."
                                    >Enable editing</button>
                                  </div>
                                )}

                                {/* Resize section: parametric BIM edit for native elements */}
                                {isInspecting && (
                                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-center gap-2 text-slate-400 text-xs py-6">
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        Inspecting element dimensions...
                                    </div>
                                )}

                                {!isInspecting && !activeAsset && selectedObject && bimDimensions && (
                                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                                        <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                                            <Ruler className="w-3.5 h-3.5"/> Size & dimensions
                                        </h4>
                                        <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-700/50 space-y-3">
                                            <div>
                                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex justify-between mb-1">
                                                    Height
                                                </label>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    value={bimDimensions.height}
                                                    onChange={(e) => setBimDimensions(prev => ({ ...prev, height: parseFloat(e.target.value) || 0 }))}
                                                    className="w-full text-xs font-mono px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                                />
                                                <button
                                                    onClick={async () => {
                                                        const result = await engineActions.calibrateWallHeight(selectedObject.id, bimDimensions.height);
                                                        if (!result.success) console.warn('[RightPanel] Height calibration failed:', result.error);
                                                    }}
                                                    className="w-full mt-1.5 py-1.5 bg-[#ff914d] text-white rounded-md hover:bg-indigo-700 transition text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                                                    title="Calibrate the entire imported model using this reference height; this does not resize only the selected wall."
                                                >
                                                    <Maximize2 className="w-3 h-3" />
                                                    Calibrate Entire Model
                                                </button>
                                                <p className="mt-1 text-[9px] leading-4 text-slate-400">Uses this wall as a reference and updates the whole building. Individual wall editing is a separate operation.</p>
                                            </div>
                                            <div>
                                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex justify-between mb-1">
                                                    Width
                                                </label>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    value={bimDimensions.width}
                                                    onChange={(e) => setBimDimensions(prev => ({ ...prev, width: parseFloat(e.target.value) || 0 }))}
                                                    className="w-full text-xs font-mono px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex justify-between mb-1">
                                                    Length
                                                </label>
                                                <input
                                                    type="number"
                                                    step="0.01"
                                                    value={bimDimensions.length}
                                                    onChange={(e) => setBimDimensions(prev => ({ ...prev, length: parseFloat(e.target.value) || 0 }))}
                                                    className="w-full text-xs font-mono px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                                />
                                            </div>
                                            <button
                                                onClick={() => {
                                                    const original = originalDimensionsRef.current;
                                                    const entityId = selectedObject.id;
                                                    if (!original || !entityId) return;

                                                    // Width -> Scale X (axis 0), Length -> Scale Z (axis 2).
                                                    // Delta-based: input.ifc is never touched. We compute a
                                                    // ratio, apply it live to the Xeokit entity, and persist
                                                    // that ratio in projectState.structural_edits so it
                                                    // survives a reload.
                                                    if (original.width > 0 && bimDimensions.width !== original.width) {
                                                        const widthRatio = bimDimensions.width / original.width;
                                                        engineActions.updateStructuralTransform(entityId, 'scale', 0, widthRatio);
                                                        updateStructuralEdit(entityId, 'scale', 0, widthRatio);
                                                    }
                                                    if (original.length > 0 && bimDimensions.length !== original.length) {
                                                        const lengthRatio = bimDimensions.length / original.length;
                                                        engineActions.updateStructuralTransform(entityId, 'scale', 2, lengthRatio);
                                                        updateStructuralEdit(entityId, 'scale', 2, lengthRatio);
                                                    }
                                                }}
                                                className="w-full mt-1 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition text-xs font-semibold cursor-pointer"
                                                title="Scales this wall visually and stores the edit — input.ifc stays read-only"
                                            >
                                                Apply Width/Length — This Wall Only
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {!isInspecting && bimDimensions === null && (activeAsset || selectedObject) && (
                                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                                        {!activeAsset && selectedObject && (
                                            <div className="mb-3 p-2.5 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-900/40 rounded-lg text-[10px] text-amber-700 dark:text-amber-400 leading-relaxed flex items-start gap-1.5">
                                                <Info className="w-3 h-3 mt-0.5 shrink-0"/>
                                                Direct dimension editing isn’t available for this shape. You can still resize it in 3D.
                                            </div>
                                        )}
                                        {/* <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-1.5"><Maximize2 className="w-3.5 h-3.5"/> Scale / Resize</h4>
                                        <div className="space-y-4">
                                            <div>
                                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex justify-between mb-1">
                                                    Scale X (Width) <span className="font-mono text-amber-500">{liveTransform.scaleX.toFixed(2)}x</span>
                                                </label>
                                                <input type="range" min={SCALE_RANGE[0]} max={SCALE_RANGE[1]} step="0.05" value={liveTransform.scaleX} onChange={(e) => handleSlider(0, e.target.value, 'scale')} className="w-full accent-amber-500" />
                                            </div>
                                            <div>
                                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex justify-between mb-1">
                                                    Scale Y (Height) <span className="font-mono text-amber-500">{liveTransform.scaleY.toFixed(2)}x</span>
                                                </label>
                                                <input type="range" min={SCALE_RANGE[0]} max={SCALE_RANGE[1]} step="0.05" value={liveTransform.scaleY} onChange={(e) => handleSlider(1, e.target.value, 'scale')} className="w-full accent-amber-500" />
                                            </div>
                                            <div>
                                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex justify-between mb-1">
                                                    Scale Z (Depth) <span className="font-mono text-amber-500">{liveTransform.scaleZ.toFixed(2)}x</span>
                                                </label>
                                                <input type="range" min={SCALE_RANGE[0]} max={SCALE_RANGE[1]} step="0.05" value={liveTransform.scaleZ} onChange={(e) => handleSlider(2, e.target.value, 'scale')} className="w-full accent-amber-500" />
                                            </div>
                                        </div> */}
                                    </div>
                                )}

                                {activeAsset && (
                                    <button onClick={deleteSelectedAsset} className="w-full mt-4 py-2 flex items-center justify-center gap-2 border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-400 dark:hover:bg-rose-900/20 rounded-lg text-xs font-semibold transition-colors cursor-pointer">
                                        <Trash2 className="w-3.5 h-3.5"/> Delete Asset
                                    </button>
                                )}


                                {isMultiSelection ? (
                                    <div className="mt-4 rounded-xl border border-cyan-400/15 bg-cyan-500/5 p-3 text-[10px] text-slate-400 leading-relaxed">
                                        <div className="flex items-center justify-between gap-3">
                                            <div>
                                                <Info className="w-3 h-3 inline mb-0.5 mr-1 text-cyan-300"/>
                                                Multi-select is active. Choose a finish above and it will be applied to all selected elements.
                                            </div>
                                            {onDeleteSelected && (
                                                <button
                                                    type="button"
                                                    onClick={onDeleteSelected}
                                                    className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-rose-400/20 bg-rose-500/8 px-2.5 py-1.5 text-[9px] font-bold text-rose-400 hover:bg-rose-500/15 hover:text-rose-300 transition-colors"
                                                >
                                                    <Trash2 className="w-3 h-3"/> Delete {selectedElements.length}
                                                </button>
                                            )}
                                        </div>
                                        <div className="mt-2 text-[9px] text-slate-500">Wall-side scope affects walls; other selected elements receive the finish normally.</div>
                                    </div>
                                ) : selectedObject && !activeAsset && (
                                    <div className="mt-4 p-3 bg-slate-50 dark:bg-slate-800 rounded text-[10px] text-slate-500 leading-relaxed border border-slate-100 dark:border-slate-700">
                                        <Info className="w-3 h-3 inline mb-0.5 mr-1 text-slate-400"/>
                                        You are inspecting a native architectural element. You can apply materials and move it via offset.
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
      )}

      {/* ── Settings Tab ── */}
      {rightTab === 'settings' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-8">
            <section>
                <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-2">
                    <Ruler className="w-3.5 h-3.5"/> Scene Calibration
                </h4>
                {(() => {
                    const s = engineState.sceneScaleFactor || { x: 1, y: 1, z: 1 };
                    const isCalibrated = Math.abs(s.x - 1) > 0.001 || Math.abs(s.y - 1) > 0.001 || Math.abs(s.z - 1) > 0.001;
                    const isUniform = Math.abs(s.x - s.y) < 0.001 && Math.abs(s.y - s.z) < 0.001;
                    return (
                        <div className={`p-3 rounded-xl border ${isCalibrated ? 'bg-indigo-50 border-indigo-200 dark:bg-indigo-900/20 dark:border-indigo-900/40' : 'bg-slate-50 border-slate-200 dark:bg-slate-800/50 dark:border-slate-700'}`}>
                            {!isCalibrated ? (
                                <span className="text-[10px] text-slate-400">Not yet calibrated</span>
                            ) : isUniform ? (
                                <div>
                                    <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block mb-0.5">Uniform Scale</span>
                                    <span className="text-sm font-mono font-bold text-indigo-600 dark:text-indigo-400">×{s.x.toFixed(3)}</span>
                                </div>
                            ) : (
                                <div className="flex justify-between gap-2">
                                    {['x', 'y', 'z'].map((axis) => (
                                        <div key={axis}>
                                            <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400 block">{axis}</span>
                                            <span className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400">×{s[axis].toFixed(3)}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })()}
                <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-2 leading-relaxed">
                    Select a wall and set its Height to calibrate ceiling height scene-wide, or draw a ruler line to fix a uniform import-scale mismatch.
                </p>
            </section>

            <section>
                <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-2"><Settings2 className="w-3.5 h-3.5"/> Global View Modes</h4>
                <div className="grid grid-cols-2 gap-3">
                    <button onClick={engineActions.toggleXRay} className={`py-3 px-3 rounded-xl border flex flex-col items-center gap-2 transition-all cursor-pointer ${engineState.isXRay ? 'bg-indigo-50 border-[#ff914d] text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'}`}>
                        {engineState.isXRay ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
                        <span className="text-[10px] font-bold uppercase tracking-wider">X-Ray Mode</span>
                    </button>
                    <button onClick={engineActions.toggleClipping} className={`py-3 px-3 rounded-xl border flex flex-col items-center gap-2 transition-all cursor-pointer ${engineState.isClipping ? 'bg-cyan-50 border-cyan-500 text-cyan-600 dark:bg-cyan-900/30 dark:text-cyan-400' : 'bg-white border-slate-200 text-slate-600 hover:border-cyan-300 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'}`}>
                        <Scissors className="w-5 h-5" />
                        <span className="text-[10px] font-bold uppercase tracking-wider">Section Box</span>
                    </button>
                </div>
            </section>

            <section>
                <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-3 flex items-center gap-2"><Footprints className="w-3.5 h-3.5"/> Camera Navigation</h4>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800/50">
                    <button onClick={() => { engineActions.setNavMode('orbit'); engineActions.camera.setProjection('perspective'); }} className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-[10px] font-bold transition-all cursor-pointer ${engineState.navMode === 'orbit' ? 'bg-white text-indigo-600 shadow dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>
                        <Orbit className="h-3.5 w-3.5"/> Orbit
                    </button>
                    <button onClick={onPlanCamera} className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-[10px] font-bold transition-all cursor-pointer ${engineState.navMode === 'planView' ? 'bg-white text-indigo-600 shadow dark:bg-slate-700 dark:text-white' : 'text-slate-500'}`}>
                        <Grid2X2 className="h-3.5 w-3.5"/> Plan
                    </button>
                    <button onClick={() => engineActions.setNavMode('firstPerson')} className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-[10px] font-bold transition-all cursor-pointer ${engineState.navMode === 'firstPerson' ? 'bg-white text-cyan-600 shadow dark:bg-slate-700 dark:text-cyan-400' : 'text-slate-500'}`}>
                        <Footprints className="h-3.5 w-3.5"/> Walk
                    </button>
                </div>
            </section>
        </div>
      )}
    </div>
  );
};
