import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Moon, PanelLeft, PanelRight, Save, Sun, Trash2 } from 'lucide-react';

const clickPanelAction = (side) => {
  const reopenLabel = side === 'left' ? 'Reopen model and item library' : 'Reopen properties and settings';
  const reopenButton = document.querySelector(`button[aria-label="${reopenLabel}"]`);
  if (reopenButton) {
    reopenButton.click();
    return;
  }
  const wrapper = document.querySelector(`.hci-editor-shell .absolute.inset-y-0.${side}-0`);
  wrapper?.querySelector('button[title="Close Panel"]')?.click();
};

const triggerSave = () => {
  const wrapper = document.querySelector('.hci-editor-shell .absolute.inset-y-0.right-0');
  const button = [...(wrapper?.querySelectorAll('button') || [])].find((item) => /Save design|Saving/.test(item.textContent || ''));
  button?.click();
};

const triggerTheme = () => {
  document.querySelector('.hci-editor-shell .absolute.inset-y-0.right-0 button[title="Toggle Theme"]')?.click();
};

export default function EditorTopBar({ projectName = '', onDelete }) {
  const [isDarkMode, setIsDarkMode] = useState(() => document.documentElement.classList.contains('dark'));
  const [isCollapsed, setIsCollapsed] = useState(false);
  const name = String(projectName || 'Untitled project').replace(/\.ifc$/i, '');
  const muted = isDarkMode ? 'text-slate-400 hover:bg-white/10 hover:text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900';
  const shell = isDarkMode ? 'border-slate-700/70 bg-[#0b1322] text-slate-100' : 'border-slate-200 bg-white text-slate-800';

  useEffect(() => {
    const observer = new MutationObserver(() => setIsDarkMode(document.documentElement.classList.contains('dark')));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return (
    <header
      className={`hci-editor-topbar relative z-[120] w-full shrink-0 overflow-visible border-b shadow-lg shadow-black/10 transition-[height] duration-200 ${isCollapsed ? 'h-10' : 'h-[68px]'} ${shell}`}
      data-editor-navbar-collapsed={isCollapsed ? 'true' : 'false'}
    >
      <div className={`absolute inset-0 flex w-full items-center gap-3 px-4 transition-opacity duration-150 ${isCollapsed ? 'pointer-events-none invisible opacity-0' : 'visible opacity-100'}`} aria-hidden={isCollapsed}>
        <div className="flex w-[280px] min-w-[180px] shrink-0 items-center gap-3">
          <button type="button" onClick={() => clickPanelAction('left')} className={`rounded-lg p-1.5 transition ${muted}`} title="Toggle model panel" aria-label="Toggle model panel">
            <PanelLeft className="h-4 w-4" />
          </button>
          <img src="/hci-logo.svg" alt="High Creation Interiors" className="h-9 w-9 shrink-0 rounded-lg bg-white p-1 object-contain" />
          <div className="min-w-0">
            <div className="text-[8px] font-bold uppercase tracking-[0.18em] text-slate-500">High Creation Interiors</div>
            <div className={`truncate text-[12px] font-semibold ${isDarkMode ? 'text-slate-100' : 'text-slate-900'}`} title={name}>{name}</div>
          </div>
        </div>

        <div id="hci-editor-toolbar-slot" className="flex min-w-0 flex-1 items-center justify-center overflow-visible" />

        <div className="flex w-[300px] min-w-[220px] shrink-0 items-center justify-end gap-1.5">
          <button type="button" onClick={() => clickPanelAction('right')} className={`rounded-lg p-1.5 transition ${muted}`} title="Toggle properties panel" aria-label="Toggle properties panel">
            <PanelRight className="h-4 w-4" />
          </button>
          <button type="button" onClick={triggerSave} className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#ff914d] px-3 text-[10px] font-bold text-white shadow-sm transition hover:bg-[#ff7a28]" title="Save design">
            <Save className="h-3.5 w-3.5" /> <span className="hidden 2xl:inline">Save design</span>
          </button>
          <button type="button" onClick={triggerTheme} className={`rounded-lg border p-2 transition ${isDarkMode ? 'border-slate-700 text-slate-300 hover:bg-white/10 hover:text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`} title="Toggle Theme" aria-label="Toggle theme">
            {isDarkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button type="button" onClick={onDelete} className="rounded-lg border border-rose-500/20 p-2 text-rose-500 transition hover:bg-rose-500/10 hover:text-rose-600" title="Delete current project" aria-label="Delete current project">
            <Trash2 className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setIsCollapsed(true)} className={`rounded-lg p-2 transition ${muted}`} title="Collapse navbar" aria-label="Collapse navbar" aria-expanded="true">
            <ChevronUp className="h-4 w-4" />
          </button>
        </div>
      </div>

      {isCollapsed && (
        <div className="relative z-10 flex h-full w-full items-center gap-2 px-3">
          <button type="button" onClick={() => setIsCollapsed(false)} className={`inline-flex h-7 items-center gap-2 rounded-lg px-2 text-[10px] font-semibold transition ${muted}`} title="Expand navbar" aria-label="Expand navbar" aria-expanded="false">
            <ChevronDown className="h-4 w-4 text-[#ff914d]" />
            Expand workspace
          </button>
          <img src="/hci-logo.svg" alt="" className="h-6 w-6 rounded bg-white p-0.5 object-contain" />
          <span className="min-w-0 truncate text-[10px] font-semibold text-slate-500">{name}</span>
        </div>
      )}
    </header>
  );
}
