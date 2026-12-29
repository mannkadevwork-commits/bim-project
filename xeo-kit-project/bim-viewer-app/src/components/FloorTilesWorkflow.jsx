import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  ArrowDownToLine,
  Grid2X2,
  Layers3,
  Maximize2,
  Paintbrush,
  RotateCw,
  Scan,
  Sparkles,
  SquareDashedMousePointer,
  SwatchBook,
  Waves,
} from 'lucide-react';
import { normalizeFloorTileSettings, getFloorTileSettingsKey, isFloorTilePatternCurrent } from '../engine/floorTileMaterial.mjs';
import { buildFloorTileLayout, buildFloorTilePatternDataUrl, uploadFloorTilePatternDataUrl, resolveFloorTileTextureUrl, normalizeFloorBoundary, getFloorBoundaryBounds } from '../engine/floorTilePattern.mjs';

const PATTERNS = [
  { id: 'grid', label: 'Grid', detail: 'Straight aligned', icon: Grid2X2 },
  { id: 'brick', label: 'Brick', detail: 'Staggered rows', icon: Layers3 },
  { id: 'herringbone', label: 'Herringbone', detail: 'Interlocking', icon: Waves },
];

const PRESETS = [
  { label: '600 × 600', width: 600, length: 600 },
  { label: '600 × 1200', width: 600, length: 1200 },
  { label: '200 × 1200', width: 200, length: 1200 },
  { label: '300 × 600', width: 300, length: 600 },
];

function boundaryPath(boundary) {
  if (!boundary?.outer?.length) return '';
  return [boundary.outer, ...(boundary.holes || [])].map((ring) => (
    `${ring.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.z}`).join(' ')} Z`
  )).join(' ');
}

function boundsFromAabb(aabb) {
  if ((!Array.isArray(aabb) && !ArrayBuffer.isView(aabb)) || aabb.length < 6) return null;
  const values = Array.from(aabb).slice(0, 6).map(Number);
  if (!values.every(Number.isFinite)) return null;
  return { minX: values[0], minZ: values[2], maxX: values[3], maxZ: values[5] };
}

function PatternPreview({ settings, textureSrc, selectedObject, floorBoundary = null }) {
  const clipId = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const previewBoundary = useMemo(() => normalizeFloorBoundary(
    floorBoundary || selectedObject?.floorBoundary || selectedObject?.boundary || selectedObject?.roomBoundary,
  ), [floorBoundary, selectedObject?.id]);
  const previewBounds = useMemo(() => (
    getFloorBoundaryBounds(previewBoundary)
    || boundsFromAabb(selectedObject?.aabb)
    || { minX: 0, minZ: 0, maxX: 4.8, maxZ: 3.6 }
  ), [previewBoundary, selectedObject?.id, selectedObject?.aabb]);
  const layout = useMemo(() => {
    try {
      return buildFloorTileLayout(previewBounds, settings, { maxTiles: 500, boundary: previewBoundary });
    } catch {
      return null;
    }
  }, [previewBounds, previewBoundary, settings.layout, settings.tileSizeMm.width, settings.tileSizeMm.length, settings.groutWidthMm, settings.brickOffset, settings.uvRotation, settings.alignment, settings.originMm.x, settings.originMm.z]);
  const previewTextureSrc = resolveFloorTileTextureUrl(textureSrc);

  if (!layout || !previewTextureSrc) {
    return <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs text-slate-400 dark:border-slate-700 dark:bg-slate-950/50">Choose a floor texture to preview the tile layout.</div>;
  }

  const bounds = layout.bounds;
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  const clipPath = boundaryPath(previewBoundary);
  const hasActualBoundary = Boolean(previewBoundary);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-950">
      <svg viewBox={`${bounds.minX} ${bounds.minZ} ${width} ${depth}`} className="block h-44 w-full" role="img" aria-label={`${settings.layout} floor tile pattern preview`}>
        <defs>
          <clipPath id={`hci-floor-pattern-clip-${clipId}`} clipPathUnits="userSpaceOnUse">
            {clipPath
              ? <path d={clipPath} fillRule="evenodd" clipRule="evenodd" />
              : <rect x={bounds.minX} y={bounds.minZ} width={width} height={depth} />}
          </clipPath>
        </defs>
        <rect x={bounds.minX} y={bounds.minZ} width={width} height={depth} fill={settings.groutColor}/>
        <g clipPath={`url(#hci-floor-pattern-clip-${clipId})`}>
          {layout.tiles.map((tile) => {
            const imageX = tile.center.x - tile.width / 2;
            const imageZ = tile.center.z - tile.depth / 2;
            return (
              <g key={tile.id} transform={`rotate(${tile.rotation} ${tile.center.x} ${tile.center.z})`}>
                <image href={previewTextureSrc} x={imageX} y={imageZ} width={tile.width} height={tile.depth} preserveAspectRatio="none" />
                <rect x={imageX} y={imageZ} width={tile.width} height={tile.depth} fill="none" stroke="rgba(30,41,59,0.30)" strokeWidth="0.008" />
              </g>
            );
          })}
        </g>
        {clipPath && <path d={clipPath} fill="none" stroke="#64748B" strokeWidth="0.018" fillRule="evenodd" />}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-slate-200 bg-white px-3 py-2 text-[9px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <span>{layout.tileCount.toLocaleString()} tiles · {layout.edgeTileCount.toLocaleString()} edge cuts</span>
        <span>{settings.tileSizeMm.width} × {settings.tileSizeMm.length} mm</span>
        <span>{hasActualBoundary ? `${layout.floorAreaM2.toFixed(2)} m² boundary` : 'Illustrative sample · IFC mesh clips final finish'}</span>
      </div>
    </div>
  );
}

function NumberField({ label, value, suffix = 'mm', min = 0, max = 5000, onCommit }) {
  const [inputValue, setInputValue] = useState(String(value));

  useEffect(() => { setInputValue(String(value)); }, [value]);

  const commitValue = () => {
    const numeric = Number(inputValue);
    if (!Number.isFinite(numeric)) {
      setInputValue(String(value));
      return;
    }
    const next = Math.min(max, Math.max(min, numeric));
    setInputValue(String(next));
    onCommit?.(next);
  };

  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[9px] font-semibold text-slate-500 dark:text-slate-400">{label}</span>
      <span className="flex items-center rounded-lg border border-slate-200 bg-white px-2 dark:border-slate-700 dark:bg-slate-950">
        <input
          aria-label={label}
          type="number"
          min={min}
          max={max}
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          onBlur={commitValue}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          className="w-full min-w-0 bg-transparent py-2 text-xs font-semibold text-slate-800 outline-none dark:text-slate-100"
        />
        <span className="shrink-0 text-[9px] text-slate-400">{suffix}</span>
      </span>
    </label>
  );
}

export const FloorTilesWorkflow = ({
  selectedObject = null,
  selectedMaterial = null,
  settings = {},
  onSettingsChange,
  onBrowseMaterials,
  onSelectSurface,
  onPlanCamera,
  floorBoundary = null,
}) => {
  const normalized = useMemo(() => normalizeFloorTileSettings(settings), [
    settings.layout,
    settings.tileSizeMm?.width,
    settings.tileSizeMm?.length,
    settings.groutWidthMm,
    settings.groutColor,
    settings.brickOffset,
    settings.repeat?.[0],
    settings.repeat?.[1],
    settings.pattern,
    settings.uvRotation,
    settings.alignment,
    settings.originMm?.x,
    settings.originMm?.z,
    settings.tilePatternTextureSrc,
    settings.tilePatternSourceTextureSrc,
    settings.tilePatternLayoutKey,
  ]);
  const [draft, setDraft] = useState(normalized);
  const [activeSection, setActiveSection] = useState('pattern');
  const [patternStatus, setPatternStatus] = useState('idle');
  const [patternError, setPatternError] = useState('');
  const onSettingsChangeRef = useRef(onSettingsChange);
  const generationRef = useRef({ key: '', token: 0, status: 'idle' });
  const sourceTextureSrc = selectedMaterial?.sourceTextureSrc || selectedMaterial?.texture?.sourceSrc || selectedMaterial?.tilePatternSourceTextureSrc || selectedMaterial?.textureSrc || selectedMaterial?.texture?.src || null;
  const sourceTextureIdentity = selectedMaterial?.sourceTextureSrc || selectedMaterial?.texture?.sourceSrc || selectedMaterial?.tilePatternSourceTextureSrc || selectedMaterial?.texture?.src || selectedMaterial?.textureSrc || null;
  const selectedName = selectedObject?.name || selectedObject?.label || 'Selected floor surface';
  const textureName = selectedMaterial?.name || 'No floor finish selected';

  useEffect(() => { onSettingsChangeRef.current = onSettingsChange; }, [onSettingsChange]);

  const generateAndSave = useCallback(async (settingsInput) => {
    const next = normalizeFloorTileSettings(settingsInput);
    if (!sourceTextureSrc || !sourceTextureIdentity) {
      onSettingsChangeRef.current?.({ ...next, tilePatternTextureSrc: null, tilePatternSourceTextureSrc: null, tilePatternLayoutKey: null });
      setPatternStatus('idle');
      return;
    }
    const settingsKey = getFloorTileSettingsKey(next);
    if (isFloorTilePatternCurrent(next, sourceTextureIdentity)) {
      setPatternStatus('ready');
      setPatternError('');
      return;
    }
    const key = `${sourceTextureIdentity}|${settingsKey}`;
    if (generationRef.current.key === key && generationRef.current.status === 'generating') return;
    const token = generationRef.current.token + 1;
    generationRef.current = { key, token, status: 'generating' };
    setPatternStatus('generating');
    setPatternError('');
    try {
      const dataUrl = await buildFloorTilePatternDataUrl(sourceTextureSrc, next, { maxDimension: 2048 });
      if (generationRef.current.token !== token) return;
      const texturePath = await uploadFloorTilePatternDataUrl(dataUrl, next);
      if (generationRef.current.token !== token) return;
      generationRef.current.status = 'ready';
      setPatternStatus('ready');
      onSettingsChangeRef.current?.({
        ...next,
        tilePatternTextureSrc: texturePath,
        tilePatternSourceTextureSrc: sourceTextureIdentity,
        tilePatternLayoutKey: settingsKey,
      });
    } catch (error) {
      if (generationRef.current.token !== token) return;
      generationRef.current.status = 'error';
      setPatternStatus('error');
      setPatternError(error?.message || 'Unable to generate the tile pattern.');
    }
  }, [sourceTextureSrc, sourceTextureIdentity]);

  useEffect(() => {
    setDraft(normalized);
    generationRef.current = { key: '', token: generationRef.current.token + 1, status: 'idle' };
    if (!sourceTextureSrc || !sourceTextureIdentity) {
      setPatternStatus('idle');
      setPatternError('');
      return;
    }
    if (isFloorTilePatternCurrent(normalized, sourceTextureIdentity)) {
      setPatternStatus('ready');
      setPatternError('');
      return;
    }
    const timer = window.setTimeout(() => { void generateAndSave(normalized); }, 80);
    return () => window.clearTimeout(timer);
  }, [selectedObject?.id, selectedMaterial?.id, sourceTextureSrc, sourceTextureIdentity, normalized.layout, normalized.tileSizeMm.width, normalized.tileSizeMm.length, normalized.groutWidthMm, normalized.groutColor, normalized.brickOffset, normalized.uvRotation, normalized.alignment, normalized.originMm.x, normalized.originMm.z, normalized.tilePatternTextureSrc, normalized.tilePatternSourceTextureSrc, normalized.tilePatternLayoutKey, generateAndSave]);

  const commit = async (nextInput = draft) => {
    const next = normalizeFloorTileSettings(nextInput);
    setDraft(next);
    await generateAndSave(next);
  };

  const update = (patch) => setDraft((current) => normalizeFloorTileSettings({ ...current, ...patch }));
  const apply = (patch) => {
    const next = normalizeFloorTileSettings({ ...draft, ...patch });
    setDraft(next);
    void commit(next);
  };
  const commitTileSize = (axis, value) => void commit({ ...draft, tileSizeMm: { ...draft.tileSizeMm, [axis]: value } });
  const isHerringboneCompatible = Math.abs(Math.max(draft.tileSizeMm.width, draft.tileSizeMm.length) / Math.max(1, Math.min(draft.tileSizeMm.width, draft.tileSizeMm.length)) - 2) <= 0.02;

  return (
    <div className="space-y-3 pb-5" aria-label="HCI floor studio">
      <section className="overflow-hidden rounded-2xl border border-[#ff914d]/25 bg-gradient-to-br from-orange-50 via-white to-amber-50/70 dark:border-orange-500/20 dark:from-orange-500/10 dark:via-slate-900 dark:to-slate-900">
        <div className="p-3">
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ff914d]/15 text-[#d96b25]"><SwatchBook className="h-4 w-4"/></span>
            <div className="min-w-0 flex-1">
              <p className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-[#d96b25]">HCI Floor Studio</p>
              <h3 className="mt-0.5 truncate text-[12px] font-bold text-slate-900 dark:text-white">{selectedName}</h3>
              <p className="mt-0.5 text-[9px] leading-4 text-slate-500 dark:text-slate-400">Design the real tile layout, not just its texture repeat.</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5">
            <button type="button" onClick={onBrowseMaterials} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#ff914d] px-2.5 py-2.5 text-[9px] font-bold text-white shadow-sm transition hover:bg-[#f17d35]"><Paintbrush className="h-3.5 w-3.5"/> Change finish</button>
            <button type="button" onClick={() => { onPlanCamera?.(); onSelectSurface?.(); }} className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2.5 text-[9px] font-bold text-slate-700 transition hover:border-[#ff914d]/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"><Maximize2 className="h-3.5 w-3.5"/> Top-down floor view</button>
          </div>
        </div>
        <div className="flex items-center justify-between border-t border-orange-100/80 bg-white/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/30">
          <div className="flex min-w-0 items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"/><span className="truncate text-[9px] font-semibold text-slate-600 dark:text-slate-300">{textureName}</span></div>
          <span className="shrink-0 text-[8px] font-bold uppercase tracking-wide text-slate-400">{patternStatus === 'generating' ? 'Updating' : patternStatus === 'error' ? 'Preview error' : selectedMaterial ? 'Finish loaded' : 'Select finish'}</span>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">Floor pattern preview</p><p className="text-[8px] text-slate-400">Real tile spacing, grout and edge cuts</p></div>
          {patternStatus === 'generating' && <span className="inline-flex items-center gap-1 text-[8px] font-semibold text-[#d96b25]"><Sparkles className="h-3 w-3 animate-pulse"/> Updating</span>}
        </div>
        <PatternPreview settings={draft} textureSrc={sourceTextureSrc} selectedObject={selectedObject} floorBoundary={floorBoundary}/>
        {patternError && <p className="mt-2 text-[8px] leading-4 text-rose-500">{patternError}</p>}
        {!selectedMaterial && <button type="button" onClick={onBrowseMaterials} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-3 text-[9px] font-semibold text-slate-500 hover:border-[#ff914d] hover:text-[#d96b25] dark:border-slate-700 dark:text-slate-400"><Paintbrush className="h-3.5 w-3.5"/> Choose a tile from Materials</button>}
      </section>

      <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950/70">
        {[
          { id: 'pattern', label: 'Pattern', icon: Grid2X2 },
          { id: 'size', label: 'Tile size', icon: Scan },
          { id: 'grout', label: 'Grout', icon: SquareDashedMousePointer },
          { id: 'align', label: 'Align', icon: AlignCenter },
        ].map((item) => {
          const Icon = item.icon;
          return <button key={item.id} type="button" onClick={() => setActiveSection(item.id)} className={`flex flex-col items-center gap-1 rounded-lg px-1 py-2 text-[8px] font-bold transition ${activeSection === item.id ? 'bg-white text-[#d96b25] shadow-sm dark:bg-slate-800 dark:text-orange-300' : 'text-slate-500 dark:text-slate-400'}`}><Icon className="h-3.5 w-3.5"/>{item.label}</button>;
        })}
      </div>

      {activeSection === 'pattern' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
          <div className="mb-2"><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">Paving pattern</p><p className="text-[8px] text-slate-400">Choose how each tile is laid</p></div>
          <div className="grid grid-cols-3 gap-1.5">
            {PATTERNS.map((pattern) => {
              const Icon = pattern.icon;
              const active = draft.layout === pattern.id;
              const disabled = pattern.id === 'herringbone' && !isHerringboneCompatible;
              return <button key={pattern.id} type="button" disabled={disabled} onClick={() => apply({ layout: pattern.id })} className={`rounded-xl border p-2 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${active ? 'border-[#ff914d] bg-[#ff914d]/10 ring-1 ring-[#ff914d]/20' : 'border-slate-200 hover:border-[#ff914d]/50 dark:border-slate-700'}`}><span className={`mb-2 flex h-7 w-7 items-center justify-center rounded-lg ${active ? 'bg-[#ff914d]/15 text-[#d96b25]' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300'}`}><Icon className="h-3.5 w-3.5"/></span><span className="block text-[9px] font-bold text-slate-800 dark:text-slate-100">{pattern.label}</span><span className="mt-0.5 block text-[7px] leading-3 text-slate-400">{pattern.detail}</span></button>;
            })}
          </div>
          {draft.layout === 'brick' && <label className="mt-3 block"><span className="mb-1 block text-[9px] font-semibold text-slate-500 dark:text-slate-400">Row offset</span><select value={draft.brickOffset} onChange={(event) => apply({ brickOffset: Number(event.target.value) })} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"><option value={0.25}>25% stagger</option><option value={1 / 3}>33% stagger</option><option value={0.5}>50% stagger</option></select></label>}
          {draft.layout === 'herringbone' && !isHerringboneCompatible && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-[8px] leading-4 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">Herringbone needs a 2:1 tile proportion. Choose a 300 × 600 mm or 600 × 1200 mm preset.</p>}
        </section>
      )}

      {activeSection === 'size' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
          <div className="mb-3"><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">Physical tile dimensions</p><p className="text-[8px] text-slate-400">Measurements are in millimetres</p></div>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="Tile width" value={draft.tileSizeMm.width} min={50} max={3000} onCommit={(value) => commitTileSize('width', value)}/>
            <NumberField label="Tile length" value={draft.tileSizeMm.length} min={50} max={5000} onCommit={(value) => commitTileSize('length', value)}/>
          </div>
          <p className="mb-1 mt-3 text-[9px] font-semibold text-slate-500 dark:text-slate-400">Common sizes</p>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => <button key={preset.label} type="button" onClick={() => apply({ tileSizeMm: { width: preset.width, length: preset.length } })} className={`rounded-lg border px-2 py-1.5 text-[8px] font-bold transition ${draft.tileSizeMm.width === preset.width && draft.tileSizeMm.length === preset.length ? 'border-[#ff914d] bg-[#ff914d]/10 text-[#d96b25]' : 'border-slate-200 text-slate-600 hover:border-[#ff914d]/50 dark:border-slate-700 dark:text-slate-300'}`}>{preset.label}</button>)}
          </div>
          <div className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-950/70"><Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-[#d96b25]"/><p className="text-[8px] leading-4 text-slate-500 dark:text-slate-400">Tile dimensions control the real-world pattern scale. Texture repeat is no longer the main design control.</p></div>
        </section>
      )}

      {activeSection === 'grout' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
          <div className="mb-3"><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">Grout and joints</p><p className="text-[8px] text-slate-400">Set the visible joint between tiles</p></div>
          <NumberField label="Grout width" value={draft.groutWidthMm} suffix="mm" min={0} max={30} onCommit={(value) => void commit({ ...draft, groutWidthMm: value })}/>
          <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-2 dark:border-slate-700">
            <div><p className="text-[9px] font-semibold text-slate-700 dark:text-slate-200">Grout colour</p><p className="font-mono text-[8px] text-slate-400">{draft.groutColor}</p></div>
            <input type="color" aria-label="Grout colour" value={draft.groutColor} onChange={(event) => update({ groutColor: event.target.value.toUpperCase() })} onBlur={() => void commit(draft)} className="h-8 w-10 cursor-pointer rounded border-0 bg-transparent"/>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {['#D8D5CE', '#A9A7A1', '#777777', '#F1EEE8', '#343434'].map((color) => <button key={color} type="button" aria-label={`Set grout colour ${color}`} onClick={() => apply({ groutColor: color })} className={`h-7 w-7 rounded-full border-2 ${draft.groutColor === color ? 'border-[#ff914d] ring-2 ring-[#ff914d]/20' : 'border-slate-200 dark:border-slate-600'}`} style={{ backgroundColor: color }}/>) }
          </div>
        </section>
      )}

      {activeSection === 'align' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900/50">
          <div className="mb-3"><p className="text-[10px] font-bold text-slate-800 dark:text-slate-100">Pattern alignment</p><p className="text-[8px] text-slate-400">Control the starting position and direction</p></div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { id: 'center', label: 'Centre' },
              { id: 'corner', label: 'Corner' },
              { id: 'custom', label: 'Custom' },
            ].map((item) => <button key={item.id} type="button" onClick={() => apply({ alignment: item.id })} className={`rounded-lg border px-2 py-2 text-[8px] font-bold ${draft.alignment === item.id ? 'border-[#ff914d] bg-[#ff914d]/10 text-[#d96b25]' : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'}`}>{item.label}</button>)}
          </div>
          {draft.alignment === 'custom' && <div className="mt-3 grid grid-cols-2 gap-2"><NumberField label="Offset X" value={draft.originMm.x} onCommit={(value) => void commit({ ...draft, originMm: { ...draft.originMm, x: value } })}/><NumberField label="Offset Z" value={draft.originMm.z} onCommit={(value) => void commit({ ...draft, originMm: { ...draft.originMm, z: value } })}/></div>}
          <div className="mt-4">
            <div className="mb-1 flex items-center justify-between"><span className="text-[9px] font-semibold text-slate-500 dark:text-slate-400">Pattern rotation</span><span className="font-mono text-[9px] text-slate-600 dark:text-slate-300">{draft.uvRotation}°</span></div>
            <input aria-label="Pattern rotation" type="range" min="-180" max="180" step="15" value={draft.uvRotation} onChange={(event) => update({ uvRotation: Number(event.target.value) })} onPointerUp={() => void commit(draft)} onKeyUp={() => void commit(draft)} className="w-full accent-[#ff914d]"/>
            <div className="mt-1 flex justify-between text-[7px] text-slate-400"><span>-180°</span><span>0°</span><span>180°</span></div>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/5">
        <div className="flex items-center gap-2"><ArrowDownToLine className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300"/><p className="text-[9px] font-bold text-emerald-800 dark:text-emerald-200">Project-safe floor finish</p></div>
        <p className="mt-1 text-[8px] leading-4 text-emerald-700/80 dark:text-emerald-200/70">The tile pattern image and its physical layout settings are saved with this floor material and reused by the final GLB compiler.</p>
      </section>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onSelectSurface} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2 py-2 text-[8px] font-bold text-slate-600 hover:border-[#ff914d]/60 dark:border-slate-700 dark:text-slate-300"><SquareDashedMousePointer className="h-3 w-3"/> Select another floor</button>
        <button type="button" onClick={() => void commit(draft)} disabled={!selectedMaterial || patternStatus === 'generating'} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#ff914d] px-2 py-2 text-[8px] font-bold text-white disabled:opacity-50"><RotateCw className="h-3 w-3"/> Apply layout</button>
      </div>
    </div>
  );
};
