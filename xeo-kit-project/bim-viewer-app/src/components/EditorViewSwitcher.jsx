import { Box, Grid2X2 } from 'lucide-react';

export function EditorViewSwitcher({ mode = '3d', onChange, isDarkMode = true, className = '' }) {
  const shell = isDarkMode
    ? 'border-slate-700 bg-[#101827]/95 text-slate-200'
    : 'border-slate-200 bg-white/95 text-slate-700';
  const idle = isDarkMode
    ? 'text-slate-300 hover:bg-white/[0.07] hover:text-white'
    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950';
  const active = 'bg-[#ff914d] text-white shadow-sm shadow-orange-500/20';

  return (
    <div className={`pointer-events-auto inline-flex items-center gap-0.5 rounded-xl border p-1 ${shell} ${className}`} role="group" aria-label="Main workspace view">
      <button type="button" onClick={() => onChange?.('2d')} aria-pressed={mode === '2d'} className={`inline-flex h-8 min-w-[58px] items-center justify-center gap-1.5 rounded-lg px-2.5 text-[10px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d] ${mode === '2d' ? active : idle}`} title="Open 2D floor-plan editor">
        <Grid2X2 size={14} />
        <span>2D</span>
      </button>
      <button type="button" onClick={() => onChange?.('3d')} aria-pressed={mode === '3d'} className={`inline-flex h-8 min-w-[58px] items-center justify-center gap-1.5 rounded-lg px-2.5 text-[10px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff914d] ${mode === '3d' ? active : idle}`} title="Open 3D BIM editor">
        <Box size={14} />
        <span>3D</span>
      </button>
    </div>
  );
}
