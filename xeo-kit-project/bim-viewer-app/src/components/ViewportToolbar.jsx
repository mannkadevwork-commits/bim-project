import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DraggableTransformToolbar } from './DraggableTransformToolbar';
import '../styles/editorChromeEnhancements.css';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Box,
  Camera,
  Crosshair,
  DoorOpen,
  Footprints,
  Loader2,
  Map,
  MousePointer2,
  Redo2,
  RotateCcw,
  Ruler,
  Scan,
  Slice,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  dispatchCameraCommand,
  getCameraWorkspaceSnapshot,
  subscribeCameraWorkspace,
} from '../engine/cameraCommandBus.mjs';

const CAMERA_PRESETS = [
  { id: 'iso', label: '3D angle', title: 'Isometric view', Icon: Box, description: 'Isometric view' },
  { id: 'top', label: 'Top', title: 'Top view', Icon: ArrowUp, description: 'Plan view' },
  { id: 'front', label: 'Front', title: 'Front view', Icon: ArrowDown, description: 'Front elevation' },
  { id: 'back', label: 'Back', title: 'Back view', Icon: ArrowUpRight, description: 'Rear elevation' },
  { id: 'right', label: 'Right', title: 'Right view', Icon: ArrowRight, description: 'Right elevation' },
  { id: 'left', label: 'Left', title: 'Left view', Icon: ArrowLeft, description: 'Left elevation' },
];

export const ViewportToolbar = ({
  isMeasuring = false,
  isClipping = false,
  onOpenRooms,
  roomsOpen = false,
  roomCount = 0,
  roomsLoading = false,
  roomMapAvailable = false,
  cameraMapOpen = true,
  onToggleCameraMap,
  onSelect,
  onNavMode,
  navMode = 'orbit',
  onMeasure,
  onClip,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onCameraPreset,
  projection = 'perspective',
  onProjection,
  onFocus,
  onFit,
  savedViews = [],
  onSaveView,
  onRestoreView,
  onDeleteView,
  onResetCamera,
  isDarkMode = true,
  leftOffset = 12,
  rightOffset = 12,
}) => {
  const [cameraWorkspace, setCameraWorkspace] = useState(() => getCameraWorkspaceSnapshot());
  const [viewsOpen, setViewsOpen] = useState(false);
  const [savedViewName, setSavedViewName] = useState('');
  const [activePreset, setActivePreset] = useState(() => getCameraWorkspaceSnapshot().activePreset);
  const [toolbarTarget, setToolbarTarget] = useState(null);
  const toolbarRef = useRef(null);
  const triggerRef = useRef(null);

  useEffect(() => subscribeCameraWorkspace(() => setCameraWorkspace(getCameraWorkspaceSnapshot())), []);
  useEffect(() => setToolbarTarget(document.getElementById('hci-editor-toolbar-slot')), []);
  useEffect(() => {
    if (!viewsOpen) return undefined;

    const handlePointerDown = (event) => {
      if (!toolbarRef.current?.contains(event.target)) setViewsOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setViewsOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [viewsOpen]);
  useEffect(() => setActivePreset(cameraWorkspace.activePreset), [cameraWorkspace.activePreset]);

  const shell = isDarkMode
    ? 'border-slate-700/80 bg-[#0b1322]/94 text-slate-100 shadow-[0_14px_38px_rgba(0,0,0,0.30)]'
    : 'border-slate-200/90 bg-white/95 text-slate-800 shadow-[0_12px_32px_rgba(15,23,42,0.16)]';
  const panelShell = isDarkMode
    ? 'border-slate-700/90 bg-[#0b1322]/[0.98] text-slate-100 shadow-[0_18px_55px_rgba(0,0,0,0.48)]'
    : 'border-slate-200 bg-white text-slate-800 shadow-[0_18px_48px_rgba(15,23,42,0.2)]';
  const idle = isDarkMode
    ? 'text-slate-300 hover:bg-white/[0.08] hover:text-white'
    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950';
  const selected = 'bg-[#ff914d] text-white shadow-md shadow-[#ff914d]/20';
  const divider = isDarkMode ? 'bg-slate-700/80' : 'bg-slate-200';
  const base = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-[9px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d]';
  const label = 'hidden xl:inline';
  const separator = <span aria-hidden="true" className={`mx-0.5 h-6 w-px shrink-0 ${divider}`} />;
  const showGlobalCameraPresets = !cameraWorkspace.insideRoom && !cameraWorkspace.roomEditActive;
  const panelCard = isDarkMode
    ? 'border-slate-700 bg-slate-900/75 hover:border-orange-400/70 hover:bg-slate-800/90'
    : 'border-slate-200 bg-slate-50 hover:border-orange-400 hover:bg-orange-50/60';
  const panelMuted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const panelInput = isDarkMode
    ? 'border-slate-700 bg-slate-950/70 text-slate-100 placeholder:text-slate-500 focus:border-orange-400'
    : 'border-slate-200 bg-white text-slate-800 placeholder:text-slate-400 focus:border-orange-400';

  const closeViews = () => setViewsOpen(false);

  const activatePreset = (preset) => {
    setActivePreset(preset);
    if (onCameraPreset) onCameraPreset(preset);
    else dispatchCameraCommand({ type: 'global-preset', preset, duration: 0.58 });
    closeViews();
  };

  const saveCurrentView = (event) => {
    event.preventDefault();
    const name = savedViewName.trim() || `View ${savedViews.length + 1}`;
    onSaveView?.(name);
    setSavedViewName('');
  };

  const toolbarContent = (
    <div
      className={toolbarTarget ? 'flex w-full min-w-0 justify-center' : 'pointer-events-none absolute left-0 right-0 top-3 z-[60] flex min-w-0 justify-center px-2'}
      style={toolbarTarget ? undefined : { left: `${leftOffset}px`, right: `${rightOffset}px` }}
    >
      <div ref={toolbarRef} className="relative flex min-w-0 max-w-full justify-center">
        <div
          className={`pointer-events-auto flex w-max max-w-full min-w-0 flex-nowrap items-center gap-1 overflow-x-auto overscroll-x-contain rounded-2xl border px-2 py-1.5 backdrop-blur-2xl ${shell}`}
          aria-label="Editing tools and camera views"
        >
          <button
            type="button"
            onClick={onSelect}
            className={`${base} ${idle}`}
            title="Select model elements"
            aria-label="Select"
          >
            <MousePointer2 className="h-4 w-4 shrink-0" />
            <span className={label}>Select</span>
          </button>
          <button
            type="button"
            onClick={onOpenRooms}
            aria-pressed={roomsOpen}
            className={`${base} ${roomsOpen ? selected : idle}`}
            title="Browse rooms and zones"
            aria-label="Rooms and zones"
          >
            {roomsLoading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <DoorOpen className="h-4 w-4 shrink-0" />}
            <span className={label}>Rooms &amp; zones{roomCount ? ` (${roomCount})` : ''}</span>
          </button>
          {roomMapAvailable && (
            <button
              type="button"
              onClick={onToggleCameraMap}
              aria-pressed={cameraMapOpen}
              className={`${base} ${cameraMapOpen ? selected : idle}`}
              title={cameraMapOpen ? 'Hide room navigator' : 'Show room navigator'}
              aria-label="Camera and floor plan navigator"
            >
              <Map className="h-4 w-4 shrink-0" />
              <span className={label}>Camera map</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => { onNavMode?.(navMode === 'firstPerson' ? 'orbit' : 'firstPerson'); closeViews(); }}
            aria-pressed={navMode === 'firstPerson'}
            className={`${base} ${navMode === 'firstPerson' ? selected : idle}`}
            title={navMode === 'firstPerson' ? 'Exit interior walk mode' : 'Enter interior walk mode'}
            aria-label={navMode === 'firstPerson' ? 'Exit walk mode' : 'Walk'}
          >
            <Footprints className="h-4 w-4 shrink-0" />
            <span className={label}>{navMode === 'firstPerson' ? 'Exit walk' : 'Walk'}</span>
          </button>
          <button
            type="button"
            ref={triggerRef}
            onClick={() => setViewsOpen((open) => !open)}
            aria-expanded={viewsOpen}
            aria-controls="camera-views-panel"
            className={`${base} ${viewsOpen ? selected : idle}`}
            title="Choose a camera viewpoint and manage saved views"
            aria-label="Views"
          >
            <Camera className="h-4 w-4 shrink-0" />
            <span className={label}>Views</span>
          </button>
          {separator}
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className={`${base} ${canUndo ? idle : 'cursor-not-allowed opacity-30'}`}
            title="Undo last change"
            aria-label="Undo"
          >
            <Undo2 className="h-4 w-4 shrink-0" />
            <span className={label}>Undo</span>
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className={`${base} ${canRedo ? idle : 'cursor-not-allowed opacity-30'}`}
            title="Redo last change"
            aria-label="Redo"
          >
            <Redo2 className="h-4 w-4 shrink-0" />
            <span className={label}>Redo</span>
          </button>
          {separator}
          <button
            type="button"
            onClick={onMeasure}
            aria-pressed={isMeasuring}
            className={`${base} ${isMeasuring ? selected : idle}`}
            title="Measure distances"
            aria-label="Measure"
          >
            <Ruler className="h-4 w-4 shrink-0" />
            <span className={label}>Measure</span>
          </button>
          <button
            type="button"
            onClick={onClip}
            aria-pressed={isClipping}
            className={`${base} ${isClipping ? selected : idle}`}
            title="Toggle building cutaway"
            aria-label="Cutaway"
          >
            <Slice className="h-4 w-4 shrink-0" />
            <span className={label}>Cutaway</span>
          </button>
        </div>

        {viewsOpen && (
          <div
            id="camera-views-panel"
            role="dialog"
            aria-label="Camera and views"
            className={`pointer-events-auto absolute left-1/2 top-full z-[75] mt-2 w-full max-w-[420px] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-2xl border backdrop-blur-2xl ${panelShell}`}
            style={{ width: 'min(420px, calc(100vw - 24px))', maxHeight: 'min(560px, calc(100dvh - 14rem))' }}
          >
            <div className={`sticky top-0 z-10 flex items-center justify-between border-b px-4 py-3 backdrop-blur-2xl ${isDarkMode ? 'border-slate-700/80 bg-[#0b1322]/95' : 'border-slate-200 bg-white/95'}`}>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400">
                  <Camera className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-sm font-bold">Camera &amp; views</h2>
                  <p className={`mt-0.5 text-[10px] ${panelMuted}`}>Choose a viewpoint or frame the model</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeViews}
                className={`rounded-lg p-2 ${idle}`}
                title="Close views"
                aria-label="Close views"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-3">
              <section>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className={`text-[10px] font-extrabold uppercase tracking-[0.16em] ${panelMuted}`}>Viewpoint</h3>
                  <span className={`text-[9px] ${panelMuted}`}>6 presets</span>
                </div>
                {showGlobalCameraPresets ? (
                  <div className="grid grid-cols-3 gap-2">
                    {CAMERA_PRESETS.map(({ id, label: presetName, title, description, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => activatePreset(id)}
                        aria-pressed={activePreset === id}
                        title={title}
                        className={`flex min-h-[68px] flex-col items-start justify-between rounded-xl border p-2.5 text-left transition ${activePreset === id ? 'border-orange-400 bg-orange-500/10 text-orange-400' : panelCard}`}
                      >
                        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${activePreset === id ? 'bg-orange-500/15' : isDarkMode ? 'bg-slate-800' : 'bg-white'}`}>
                          <Icon className="h-4 w-4" />
                        </span>
                        <span>
                          <span className="block text-[11px] font-bold">{presetName}</span>
                          <span className={`mt-0.5 block text-[9px] ${panelMuted}`}>{description}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className={`rounded-xl border px-3 py-3 text-[10px] ${isDarkMode ? 'border-slate-700 bg-slate-900/70' : 'border-slate-200 bg-slate-50'} ${panelMuted}`}>
                    Global viewpoints are available from the full model view. Exit interior walk or room edit mode to use these presets.
                  </p>
                )}
              </section>

              <section className={`border-t pt-3 ${isDarkMode ? 'border-slate-700/80' : 'border-slate-200'}`}>
                <h3 className={`mb-2 text-[10px] font-extrabold uppercase tracking-[0.16em] ${panelMuted}`}>Quick actions</h3>
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" onClick={() => { onFocus?.(); closeViews(); }} disabled={!onFocus} className={`flex min-h-[54px] flex-col items-start justify-center gap-2 rounded-xl border px-3 py-2 text-left ${panelCard} disabled:cursor-not-allowed disabled:opacity-40`}>
                    <Crosshair className="h-4 w-4 text-orange-400" />
                    <span className="text-[10px] font-semibold">Focus item</span>
                  </button>
                  <button type="button" onClick={() => { onFit?.(); closeViews(); }} className={`flex min-h-[54px] flex-col items-start justify-center gap-2 rounded-xl border px-3 py-2 text-left ${panelCard}`}>
                    <Scan className="h-4 w-4 text-orange-400" />
                    <span className="text-[10px] font-semibold">Whole model</span>
                  </button>
                  <button type="button" onClick={() => { onResetCamera?.(); closeViews(); }} className={`flex min-h-[54px] flex-col items-start justify-center gap-2 rounded-xl border px-3 py-2 text-left ${panelCard}`}>
                    <RotateCcw className="h-4 w-4 text-orange-400" />
                    <span className="text-[10px] font-semibold">Reset view</span>
                  </button>
                </div>
              </section>

              <section className={`border-t pt-3 ${isDarkMode ? 'border-slate-700/80' : 'border-slate-200'}`}>
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <h3 className="text-[11px] font-bold">Projection</h3>
                    <p className={`mt-0.5 text-[9px] ${panelMuted}`}>Perspective for depth, flat for technical plans</p>
                  </div>
                  <Box className={`h-4 w-4 ${panelMuted}`} />
                </div>
                <div className={`grid grid-cols-2 gap-1 rounded-xl p-1 ${isDarkMode ? 'bg-slate-950/80' : 'bg-slate-100'}`}>
                  <button
                    type="button"
                    onClick={() => { onProjection?.('perspective'); closeViews(); }}
                    aria-pressed={projection === 'perspective'}
                    className={`flex h-9 items-center justify-center gap-2 rounded-lg text-[10px] font-bold transition ${projection === 'perspective' ? selected : idle}`}
                  >
                    <Box className="h-4 w-4" />
                    Perspective
                  </button>
                  <button
                    type="button"
                    onClick={() => { onProjection?.('ortho'); closeViews(); }}
                    aria-pressed={projection === 'ortho'}
                    className={`flex h-9 items-center justify-center gap-2 rounded-lg text-[10px] font-bold transition ${projection === 'ortho' ? selected : idle}`}
                  >
                    <Map className="h-4 w-4" />
                    Flat view
                  </button>
                </div>
              </section>

              <section className={`border-t pt-3 ${isDarkMode ? 'border-slate-700/80' : 'border-slate-200'}`}>
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <h3 className="text-[11px] font-bold">Saved views</h3>
                    <p className={`mt-0.5 text-[9px] ${panelMuted}`}>Save a camera angle to return to it later</p>
                  </div>
                  <Bookmark className="h-4 w-4 text-orange-400" />
                </div>
                <form onSubmit={saveCurrentView} className="mb-2 flex gap-2">
                  <input
                    value={savedViewName}
                    onChange={(event) => setSavedViewName(event.target.value)}
                    placeholder="Name this view"
                    aria-label="Saved view name"
                    className={`h-9 min-w-0 flex-1 rounded-lg border px-3 text-[10px] outline-none ${panelInput}`}
                  />
                  <button
                    type="submit"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#ff914d] px-3 text-[10px] font-bold text-white transition hover:bg-[#ff7a28]"
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    Save
                  </button>
                </form>
                {savedViews.length ? (
                  <div className="max-h-24 space-y-1 overflow-y-auto">
                    {savedViews.map((view) => (
                      <div key={view.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${isDarkMode ? 'border-slate-700 bg-slate-900/60' : 'border-slate-200 bg-slate-50'}`}>
                        <button
                          type="button"
                          onClick={() => { onRestoreView?.(view.id); closeViews(); }}
                          className="min-w-0 flex-1 truncate text-left text-[10px] font-semibold hover:text-orange-400"
                          title={`Restore ${view.name}`}
                        >
                          {view.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteView?.(view.id)}
                          className="rounded-md p-1.5 text-rose-400 transition hover:bg-rose-500/10"
                          title={`Delete ${view.name}`}
                          aria-label={`Delete ${view.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className={`rounded-lg border border-dashed px-3 py-2 text-center text-[9px] ${isDarkMode ? 'border-slate-700 text-slate-500' : 'border-slate-300 text-slate-400'}`}>
                    No saved camera views yet.
                  </p>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <DraggableTransformToolbar />
      {toolbarTarget ? createPortal(toolbarContent, toolbarTarget) : toolbarContent}
    </>
  );
};
