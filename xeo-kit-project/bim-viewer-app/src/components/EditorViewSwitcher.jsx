import { Box, Grid2X2 } from 'lucide-react';

/**
 * Shared Coohom-style 2D/3D mode switcher.
 * The 2D mode opens the dedicated sketch authoring workspace; 3D returns to
 * the existing BIM viewport. It intentionally does not claim that sketch
 * edits regenerate the imported 3D geometry yet.
 */
export function EditorViewSwitcher({
  mode = '3d',
  onChange,
  isDarkMode = true,
  className = '',
}) {
  const shell = isDarkMode
    ? 'border-slate-700 bg-[#101827]/95 text-slate-200 shadow-[0_10px_30px_rgba(0,0,0,0.28)]'
    : 'border-slate-200 bg-white/95 text-slate-700 shadow-[0_10px_30px_rgba(15,23,42,0.14)]';
  const idle = isDarkMode
    ? 'text-slate-300 hover:bg-white/[0.07] hover:text-white'
    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950';
  const active = 'bg-[#ff914d] text-white shadow-sm shadow-orange-500/20';

  return (
    <div
      className={`pointer-events-auto inline-flex items-center gap-1 rounded-2xl border p-1.5 backdrop-blur-xl ${shell} ${className}`}
      role="group"
      aria-label="Editor view mode"
    >
      <button
        type="button"
        onClick={() => onChange?.('2d')}
        aria-pressed={mode === '2d'}
        className={`inline-flex h-10 min-w-[76px] items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d] ${mode === '2d' ? active : idle}`}
        title="Switch to 2D floor-plan editing"
      >
        <Grid2X2 size={16} />
        <span>2D</span>
      </button>
      <button
        type="button"
        onClick={() => onChange?.('3d')}
        aria-pressed={mode === '3d'}
        className={`inline-flex h-10 min-w-[76px] items-center justify-center gap-2 rounded-xl px-3 text-xs font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d] ${mode === '3d' ? active : idle}`}
        title="Switch to 3D BIM editing"
      >
        <Box size={16} />
        <span>3D</span>
      </button>
    </div>
  );
}
