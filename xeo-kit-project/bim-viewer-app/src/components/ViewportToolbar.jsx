import { useEffect, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Box, DoorOpen, Loader2, Map, MousePointer2, Redo2, Ruler, Slice, Undo2, } from 'lucide-react';
import { dispatchCameraCommand, getCameraWorkspaceSnapshot, subscribeCameraWorkspace, } from '../engine/cameraCommandBus.mjs';
const CAMERA_PRESETS = [
    { id: 'iso', label: '3D', title: 'Isometric 3D view', Icon: Box },
    { id: 'top', label: 'Top', title: 'Top view', Icon: ArrowUp },
    { id: 'front', label: 'Front', title: 'Front view', Icon: ArrowDown },
    { id: 'back', label: 'Back', title: 'Back view', Icon: ArrowUpRight },
    { id: 'left', label: 'Left', title: 'Left view', Icon: ArrowLeft },
    { id: 'right', label: 'Right', title: 'Right view', Icon: ArrowRight },
];
export const ViewportToolbar = ({ isMeasuring = false, isClipping = false, onOpenRooms, roomsOpen = false, roomCount = 0, roomsLoading = false, roomMapAvailable = false, cameraMapOpen = true, onToggleCameraMap, onSelect, onMeasure, onClip, canUndo = false, canRedo = false, onUndo, onRedo, isDarkMode = true, leftOffset = 12, rightOffset = 12, }) => {
    const [cameraWorkspace, setCameraWorkspace] = useState(() => getCameraWorkspaceSnapshot());
    useEffect(() => subscribeCameraWorkspace(() => setCameraWorkspace(getCameraWorkspaceSnapshot())), []);
    const shell = isDarkMode
        ? 'border-slate-700/80 bg-[#0b1322]/94 text-slate-100 shadow-[0_14px_38px_rgba(0,0,0,0.30)]'
        : 'border-slate-200/90 bg-white/95 text-slate-800 shadow-[0_12px_32px_rgba(15,23,42,0.16)]';
    const idle = isDarkMode
        ? 'text-slate-300 hover:bg-white/[0.08] hover:text-white'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950';
    const selected = 'bg-[#ff914d] text-white shadow-md shadow-[#ff914d]/20';
    const divider = isDarkMode ? 'bg-slate-700/80' : 'bg-slate-200';
    const base = 'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-[9px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d]';
    const label = 'hidden xl:inline';
    const presetLabel = 'hidden 2xl:inline';
    const separator = <span aria-hidden="true" className={`mx-0.5 h-6 w-px shrink-0 ${divider}`}/>;
    const showGlobalCameraPresets = !cameraWorkspace.insideRoom && !cameraWorkspace.roomEditActive;
    return (<div className="pointer-events-none absolute left-0 right-0 top-3 z-[60] flex min-w-0 justify-center px-2" style={{ left: `${leftOffset}px`, right: `${rightOffset}px` }}>
      <div className={`pointer-events-auto flex w-max max-w-full min-w-0 flex-nowrap items-center gap-1 overflow-x-auto overscroll-x-contain rounded-2xl border px-2 py-1.5 backdrop-blur-2xl ${shell}`} aria-label="Editing tools and camera views">
        <button type="button" onClick={onSelect} className={`${base} ${idle}`} title="Select model elements" aria-label="Select">
          <MousePointer2 className="h-4 w-4 shrink-0"/>
          <span className={label}>Select</span>
        </button>
        <button type="button" onClick={onOpenRooms} aria-pressed={roomsOpen} className={`${base} ${roomsOpen ? selected : idle}`} title="Browse rooms and zones" aria-label="Rooms and zones">
          {roomsLoading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin"/> : <DoorOpen className="h-4 w-4 shrink-0"/>}
          <span className={label}>Rooms &amp; zones{roomCount ? ` (${roomCount})` : ''}</span>
        </button>
        {showGlobalCameraPresets && (<>
            {separator}
            <div className={`inline-flex shrink-0 items-center gap-0.5 rounded-xl border p-0.5 ${isDarkMode ? 'border-slate-700/80 bg-slate-950/45' : 'border-slate-200 bg-slate-50'}`} aria-label="Global camera views">
              {CAMERA_PRESETS.map(({ id, label: presetName, title, Icon }) => (<button key={id} type="button" onClick={() => dispatchCameraCommand({ type: 'global-preset', preset: id, duration: 0.58 })} aria-pressed={cameraWorkspace.activePreset === id} title={title} aria-label={`${presetName} camera view`} className={`inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-[8px] font-bold transition ${cameraWorkspace.activePreset === id ? 'bg-[#ff914d] text-white shadow-sm' : idle}`}>
                  <Icon className="h-3.5 w-3.5"/>
                  <span className={presetLabel}>{presetName}</span>
                </button>))}
            </div>
          </>)}
        {roomMapAvailable && (<button type="button" onClick={onToggleCameraMap} aria-pressed={cameraMapOpen} className={`${base} ${cameraMapOpen ? selected : idle}`} title={cameraMapOpen ? 'Hide room navigator' : 'Show room navigator'} aria-label="Camera and floor plan navigator">
            <Map className="h-4 w-4 shrink-0"/>
            <span className={label}>Camera &amp; floor plan</span>
          </button>)}
        {separator}
        <button type="button" onClick={onUndo} disabled={!canUndo} className={`${base} ${canUndo ? idle : 'cursor-not-allowed opacity-30'}`} title="Undo last change" aria-label="Undo">
          <Undo2 className="h-4 w-4 shrink-0"/>
          <span className={label}>Undo</span>
        </button>
        <button type="button" onClick={onRedo} disabled={!canRedo} className={`${base} ${canRedo ? idle : 'cursor-not-allowed opacity-30'}`} title="Redo last change" aria-label="Redo">
          <Redo2 className="h-4 w-4 shrink-0"/>
          <span className={label}>Redo</span>
        </button>
        {separator}
        <button type="button" onClick={onMeasure} aria-pressed={isMeasuring} className={`${base} ${isMeasuring ? selected : idle}`} title="Measure distances" aria-label="Measure">
          <Ruler className="h-4 w-4 shrink-0"/>
          <span className={label}>Measure</span>
        </button>
        <button type="button" onClick={onClip} aria-pressed={isClipping} className={`${base} ${isClipping ? selected : idle}`} title="Toggle building cutaway" aria-label="Cutaway">
          <Slice className="h-4 w-4 shrink-0"/>
          <span className={label}>Cutaway</span>
        </button>
      </div>
    </div>);
};
