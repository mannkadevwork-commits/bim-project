import { useState } from 'react';
import { ChevronDown, ChevronUp, Expand, Plus, Maximize, Minimize, Orbit, Shrink, Trash2 } from 'lucide-react';
import { EditorViewSwitcher } from './EditorViewSwitcher';

export const BottomDock = ({
  onAdd,
  onDelete,
  onRenderClick,
  viewMode = '3d',
  onViewModeChange,
  toggleMaxView,
  isMaxView,
  isFullscreen,
  toggleBrowserFullscreen,
  isDarkMode = true,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const shell = isDarkMode
    ? 'border-slate-700/80 bg-[#0b1322]/94 text-slate-100 shadow-[0_14px_40px_rgba(0,0,0,0.32)]'
    : 'border-slate-200/90 bg-white/95 text-slate-800 shadow-[0_12px_36px_rgba(15,23,42,0.16)]';
  const idle = isDarkMode
    ? 'text-slate-300 hover:bg-white/[0.08] hover:text-white'
    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950';
  const base = 'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 text-[10px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d]';
  const label = 'hidden xl:inline';
  const separator = <span aria-hidden="true" className={`mx-0.5 h-6 w-px shrink-0 ${isDarkMode ? 'bg-slate-700/80' : 'bg-slate-200'}`} />;

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        className={`pointer-events-auto inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[9px] font-bold backdrop-blur-2xl transition ${shell}`}
        title="Expand workspace dock"
        aria-label="Expand bottom dock"
        aria-expanded="false"
        data-bottom-dock-collapsed="true"
      >
        <ChevronUp className="h-3.5 w-3.5 text-[#ff914d]" />
        Show workspace dock
      </button>
    );
  }

  return (
    <div className={`pointer-events-auto mx-auto flex w-fit min-w-0 max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain rounded-2xl border px-2 py-1.5 backdrop-blur-2xl ${shell}`} aria-label="Workspace actions" data-bottom-dock-expanded="true">
      <button type="button" onClick={onAdd} className={`${base} ${idle}`} title="Import a model" aria-label="Import model">
        <Plus className="h-4 w-4 shrink-0" />
        <span className={label}>Import</span>
      </button>
      {separator}
      <EditorViewSwitcher mode={viewMode} onChange={onViewModeChange} isDarkMode={isDarkMode} />
      {separator}
      <button type="button" onClick={onRenderClick} className={`${base} ${isDarkMode ? 'text-orange-300 hover:bg-orange-400/10 hover:text-orange-200' : 'text-[#c85b1f] hover:bg-orange-50 hover:text-[#a94312]'}`} title="Render images or a 360° walkthrough" aria-label="Render and walkthrough">
        <Orbit className="h-4 w-4 shrink-0" />
        <span className={label}>Render</span>
      </button>
      {separator}
      <button type="button" onClick={toggleMaxView} aria-pressed={!!isMaxView} className={`${base} ${isMaxView ? 'bg-[#ff914d] text-white shadow-md shadow-orange-500/20' : idle}`} title={isMaxView ? 'Restore side panels' : 'Focus on the model'} aria-label={isMaxView ? 'Restore panels' : 'Focus view'}>
        {isMaxView ? <Shrink className="h-4 w-4 shrink-0" /> : <Expand className="h-4 w-4 shrink-0" />}
        <span className={label}>{isMaxView ? 'Restore panels' : 'Focus view'}</span>
      </button>
      <button type="button" onClick={toggleBrowserFullscreen} className={`${base} ${idle}`} title={isFullscreen ? 'Exit full screen' : 'Enter full screen'} aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}>
        {isFullscreen ? <Minimize className="h-4 w-4 shrink-0" /> : <Maximize className="h-4 w-4 shrink-0" />}
        <span className={label}>{isFullscreen ? 'Exit full screen' : 'Full screen'}</span>
      </button>
      {separator}
      <button type="button" onClick={onDelete} className={`${base} ${isDarkMode ? 'text-rose-300 hover:bg-rose-500/10 hover:text-rose-200' : 'text-rose-600 hover:bg-rose-50 hover:text-rose-700'}`} title="Delete current project" aria-label="Delete project">
        <Trash2 className="h-4 w-4 shrink-0" />
        <span className={label}>Delete</span>
      </button>
      <button type="button" onClick={() => setCollapsed(true)} className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition ${idle}`} title="Collapse bottom dock" aria-label="Collapse bottom dock">
        <ChevronDown className="h-4 w-4" />
      </button>
    </div>
  );
};
