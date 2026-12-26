import { useMemo } from 'react';
import { Layers3, LayoutGrid, RotateCw, Scan, Sparkles, Grid2X2, Paintbrush, MousePointerClick } from 'lucide-react';
import { normalizeFloorTileSettings } from '../engine/floorTileMaterial.mjs';

const DENSITY_PRESETS = [
  { value: 1, label: 'Large' },
  { value: 2, label: 'Medium' },
  { value: 4, label: 'Fine' },
  { value: 8, label: 'Dense' },
];
const ANGLES = [0, 45, 90];

export const FloorTilesWorkflow = ({
  selectedObject = null,
  selectedMaterial = null,
  settings = { repeat: [2, 2], uvRotation: 0 },
  onSettingsChange,
  onBrowseMaterials,
  onSelectSurface,
  onPlanCamera,
}) => {
  const normalized = useMemo(() => normalizeFloorTileSettings(settings), [settings]);
  const selectedName = selectedObject?.name || selectedObject?.label || selectedObject?.type || 'Selected floor surface';
  const textureSrc = selectedMaterial?.textureSrc || selectedMaterial?.texture?.src || '';
  const density = Math.round((normalized.repeat[0] + normalized.repeat[1]) / 2);

  return (
    <div className="space-y-3 pb-5" aria-label="Floor and tile designer">
      <section className="rounded-2xl border border-[#ff914d]/25 bg-gradient-to-br from-orange-50/90 via-white to-amber-50/60 p-3 dark:border-orange-500/20 dark:from-orange-500/10 dark:via-slate-900 dark:to-slate-900">
        <div className="flex items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ff914d]/15 text-[#d96b25]"><Grid2X2 className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-[#d96b25]">Floor & Tiles</p>
            <h3 className="mt-0.5 truncate text-[12px] font-bold text-slate-900 dark:text-white">{selectedName}</h3>
            <p className="mt-0.5 text-[9px] leading-4 text-slate-500 dark:text-slate-400">Choose a finish, tune its texture scale and set the tile direction.</p>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-1.5">
          <button type="button" onClick={onBrowseMaterials} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#ff914d] px-2.5 py-2.5 text-[9px] font-bold text-white shadow-sm transition hover:bg-[#f17d35]"><Paintbrush className="h-3.5 w-3.5" /> Browse tiles</button>
          <button type="button" onClick={onPlanCamera} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2.5 text-[9px] font-bold text-slate-700 transition hover:border-[#ff914d]/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"><Scan className="h-3.5 w-3.5" /> Top view</button>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"><Layers3 className="h-3.5 w-3.5" /></span><div><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">1. Surface</p><p className="text-[8px] text-slate-400">Selected IFC slab or floor</p></div></div>
          <button type="button" onClick={onSelectSurface} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[8px] font-bold text-slate-600 hover:border-[#ff914d]/60 hover:text-[#d96b25] dark:border-slate-700 dark:text-slate-300"><MousePointerClick className="h-3 w-3" /> Change</button>
        </div>
        <div className="mt-2 rounded-lg bg-slate-50 px-2.5 py-2 text-[8px] text-slate-500 dark:bg-slate-950/70 dark:text-slate-400">Only the selected floor surface is changed in this workflow. Other slabs remain untouched.</div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
        <div className="flex items-center justify-between gap-2"><div><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">2. Finish</p><p className="text-[8px] text-slate-400">Tile, stone, wood or concrete texture</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-[7px] font-bold uppercase text-slate-500 dark:bg-slate-800 dark:text-slate-300">{selectedMaterial?.name ? 'Applied' : 'Not set'}</span></div>
        {selectedMaterial ? (
          <div className="mt-2 flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2 dark:border-emerald-500/20 dark:bg-emerald-500/5">
            <div className="h-11 w-11 shrink-0 rounded-md border border-black/10 bg-cover bg-center dark:border-white/10" style={{ backgroundColor: selectedMaterial.color || '#ddd8cd', ...(textureSrc ? { backgroundImage: `url("${textureSrc}")` } : {}) }} />
            <div className="min-w-0 flex-1"><p className="truncate text-[9px] font-bold text-slate-800 dark:text-slate-100">{selectedMaterial.name || 'Selected finish'}</p><p className="mt-0.5 truncate text-[8px] text-slate-500 dark:text-slate-400">{selectedMaterial.category || selectedMaterial.collection || 'Surface material'}</p></div>
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
          </div>
        ) : (
          <button type="button" onClick={onBrowseMaterials} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-4 text-[9px] font-semibold text-slate-500 transition hover:border-[#ff914d] hover:text-[#d96b25] dark:border-slate-700 dark:text-slate-400"><Paintbrush className="h-3.5 w-3.5" /> Choose a floor finish from Materials</button>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
        <div className="flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"><LayoutGrid className="h-3.5 w-3.5" /></span><div><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">3. Tile layout</p><p className="text-[8px] text-slate-400">Adjust texture scale and direction</p></div></div>
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between"><span className="text-[8px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Texture scale</span><span className="text-[8px] font-mono text-slate-500">{normalized.repeat[0].toFixed(1)} × {normalized.repeat[1].toFixed(1)}</span></div>
          <div className="grid grid-cols-4 gap-1">
            {DENSITY_PRESETS.map((preset) => {
              const active = Math.abs(normalized.repeat[0] - preset.value) < 0.01 && Math.abs(normalized.repeat[1] - preset.value) < 0.01;
              return <button key={preset.value} type="button" aria-pressed={active} disabled={!selectedMaterial} onClick={() => onSettingsChange?.({ repeat: [preset.value, preset.value] })} className={`rounded-lg border px-1 py-2 text-[8px] font-bold transition disabled:opacity-40 ${active ? 'border-[#ff914d] bg-[#ff914d]/10 text-[#d96b25]' : 'border-slate-200 text-slate-600 hover:border-[#ff914d]/50 dark:border-slate-700 dark:text-slate-300'}`}><span className="block">{preset.value}×</span><span className="mt-0.5 block text-[7px] font-medium opacity-70">{preset.label}</span></button>;
            })}
          </div>
          <label className="mt-3 block"><span className="mb-1 flex items-center justify-between text-[8px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400"><span>Texture repeats</span><span>{density}×</span></span><input aria-label="Floor texture repeat scale" type="range" min="1" max="16" step="1" value={Math.max(1, Math.min(16, density))} disabled={!selectedMaterial} onChange={(event) => onSettingsChange?.({ repeat: [Number(event.target.value), Number(event.target.value)] })} className="w-full accent-[#ff914d] disabled:opacity-40" /></label>
        </div>
        <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="mb-1.5 flex items-center justify-between"><span className="text-[8px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Tile direction</span><span className="text-[8px] font-mono text-slate-500">{normalized.uvRotation}°</span></div>
          <div className="grid grid-cols-3 gap-1">
            {ANGLES.map((angle) => <button key={angle} type="button" aria-pressed={normalized.uvRotation === angle} disabled={!selectedMaterial} onClick={() => onSettingsChange?.({ uvRotation: angle })} className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[8px] font-bold transition disabled:opacity-40 ${normalized.uvRotation === angle ? 'border-[#ff914d] bg-[#ff914d]/10 text-[#d96b25]' : 'border-slate-200 text-slate-600 hover:border-[#ff914d]/50 dark:border-slate-700 dark:text-slate-300'}`}><RotateCw className="h-3 w-3" />{angle}°</button>)}
          </div>
        </div>
        {!selectedMaterial && <p className="mt-2 text-[8px] leading-4 text-slate-400">Choose a texture first to enable layout controls.</p>}
      </section>
      <p className="px-1 text-[8px] leading-4 text-slate-400">Texture scale and UV direction are saved with this floor material. Physical tile dimensions, grout width and named laying patterns are not yet implemented.</p>
    </div>
  );
};
