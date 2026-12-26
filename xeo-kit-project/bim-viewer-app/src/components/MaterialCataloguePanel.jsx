import { useEffect, useMemo, useState } from 'react';
import { Check, Paintbrush, Search, Sparkles, Layers3 } from 'lucide-react';

const MODES = [
  { id: 'all', label: 'All' },
  { id: 'color', label: 'Colours' },
  { id: 'fabric', label: 'Fabrics' },
  { id: 'texture', label: 'Textures' },
];

const normalizeMaterialKey = (material) => [
  material?.id,
  material?.materialAssetId,
  material?.slug,
  material?.texture?.id,
].filter(Boolean).map(String);

const isSelectedMaterial = (material, selectedMaterial) => {
  if (!selectedMaterial || selectedMaterial.kind !== material.kind) return false;
  if (material.kind === 'color') {
    return String(selectedMaterial.color || '').toUpperCase() === String(material.color || '').toUpperCase();
  }
  const selectedKeys = new Set(normalizeMaterialKey(selectedMaterial));
  return normalizeMaterialKey(material).some((key) => selectedKeys.has(key));
};

const previewStyle = (material) => {
  const image = material?.textureSrc || material?.texture?.src;
  return {
    backgroundColor: material?.color || '#E8E5DF',
    ...(image ? { backgroundImage: `url("${image}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
  };
};

export const MaterialCataloguePanel = ({
  materials = [],
  loading = false,
  error = '',
  selectedMaterial = null,
  selectionLabel = 'Selected element',
  hasSelection = false,
  hasWallSelection = false,
  wallSurfaceScope = 'both',
  onWallSurfaceScopeChange,
  onApplyMaterial,
  onApplyToAllWalls,
  currentColor = '#FFFFFF',
  onApplyCustomColor,
  catalogContext = 'general',
}) => {
  const [mode, setMode] = useState('all');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');

  useEffect(() => {
    if (catalogContext === 'floor') {
      setMode('texture');
      setCategory('all');
      setQuery('');
    } else {
      setMode('all');
      setCategory('all');
    }
  }, [catalogContext]);

  const available = useMemo(() => (Array.isArray(materials) ? materials : []).filter((item) => (
    catalogContext === 'floor' ? item?.kind === 'texture' : ['color', 'fabric', 'texture'].includes(item?.kind)
  )), [materials, catalogContext]);

  const categories = useMemo(() => {
    const source = available.filter((item) => mode === 'all' || item.kind === mode);
    return [...new Set(source.map((item) => String(item.category || item.collection || 'General').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }, [available, mode]);

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return available.filter((item) => {
      if (mode !== 'all' && item.kind !== mode) return false;
      if (category !== 'all' && String(item.category || item.collection || 'General') !== category) return false;
      if (!normalizedQuery) return true;
      return [item.name, item.category, item.brand, item.collection, item.shadeCode, item.shade_code, item.color, item.slug]
        .filter(Boolean).join(' ').toLowerCase().includes(normalizedQuery);
    });
  }, [available, mode, category, query]);

  const modeCounts = useMemo(() => Object.fromEntries(MODES.map(({ id }) => [
    id,
    id === 'all' ? available.length : available.filter((item) => item.kind === id).length,
  ])), [available]);

  const handleModeChange = (nextMode) => {
    setMode(nextMode);
    setCategory('all');
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-white dark:bg-slate-900">
      <div className="shrink-0 border-b border-slate-200 px-4 pb-3 pt-4 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ff914d]/12 text-[#e97831]"><Paintbrush className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{catalogContext === 'floor' ? 'Floor & Tiles' : 'Materials'}</h3>
            <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{catalogContext === 'floor' ? 'Browse tile, stone, wood and floor textures' : 'Colours, upholstery and surface finishes'}</p>
          </div>
          <span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-300">{available.length}</span>
        </div>

        {catalogContext !== 'floor' && <div className="mt-3 flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="tablist" aria-label="Material types">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              onClick={() => handleModeChange(item.id)}
              className={`min-w-0 flex-1 rounded-lg px-1.5 py-2 text-[9px] font-bold transition ${mode === item.id ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'}`}
            >
              <span className="block truncate">{item.label}</span>
              <span className={`mt-0.5 block text-[8px] font-medium ${mode === item.id ? 'text-[#d96b25]' : 'text-slate-400'}`}>{modeCounts[item.id] || 0}</span>
            </button>
          ))}
        </div>}

        <label className="mt-3 flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 focus-within:border-[#ff914d] dark:border-slate-700 dark:bg-slate-950">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={catalogContext === 'floor' ? 'Search tiles, stone, wood…' : `Search ${mode === 'all' ? 'materials' : `${mode}s`}…`} aria-label="Search materials" className="min-w-0 flex-1 bg-transparent text-[10px] text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100" />
          {query && <button type="button" onClick={() => setQuery('')} className="text-[9px] font-semibold text-slate-400 hover:text-slate-700 dark:hover:text-white">Clear</button>}
        </label>
        {categories.length > 1 && (
          <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
            <button type="button" onClick={() => setCategory('all')} className={`shrink-0 rounded-full px-2.5 py-1 text-[8px] font-bold ${category === 'all' ? 'bg-[#ff914d]/15 text-[#d96b25]' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>All categories</button>
            {categories.map((item) => <button key={item} type="button" onClick={() => setCategory(item)} className={`shrink-0 rounded-full px-2.5 py-1 text-[8px] font-bold ${category === item ? 'bg-[#ff914d]/15 text-[#d96b25]' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>{item}</button>)}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <div className={`mb-3 flex items-center gap-2 rounded-xl border px-3 py-2 ${hasSelection ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/20 dark:bg-emerald-500/5' : 'border-amber-200 bg-amber-50/70 dark:border-amber-500/20 dark:bg-amber-500/5'}`}>
          <Sparkles className={`h-3.5 w-3.5 shrink-0 ${hasSelection ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}`} />
          <div className="min-w-0">
            <p className="truncate text-[9px] font-bold text-slate-700 dark:text-slate-200">{hasSelection ? `Applying to ${selectionLabel}` : 'Select an element first'}</p>
            <p className="mt-0.5 text-[8px] text-slate-500 dark:text-slate-400">{hasSelection ? 'Choose a swatch to apply it to the current selection.' : 'You can browse finishes now; applying is enabled after selecting an object or surface.'}</p>
          </div>
        </div>

        {hasWallSelection && (
          <div className="mb-3 rounded-xl border border-indigo-200/80 bg-indigo-50/70 p-2.5 dark:border-indigo-500/20 dark:bg-indigo-500/5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[9px] font-bold text-indigo-700 dark:text-indigo-200"><Layers3 className="h-3 w-3" /> Wall finish side</div>
            <div className="grid grid-cols-3 gap-1">
              {[['interior', 'Inside'], ['exterior', 'Outside'], ['both', 'Both']].map(([value, label]) => (
                <button key={value} type="button" onClick={() => onWallSurfaceScopeChange?.(value)} aria-pressed={wallSurfaceScope === value} className={`rounded-lg px-2 py-1.5 text-[8px] font-bold ${wallSurfaceScope === value ? 'bg-indigo-600 text-white' : 'bg-white text-indigo-700 dark:bg-slate-900 dark:text-indigo-200'}`}>{label}</button>
              ))}
            </div>
          </div>
        )}

        {catalogContext !== 'floor' && mode === 'color' && (
          <label className={`mb-3 flex items-center gap-3 rounded-xl border border-slate-200 p-2.5 transition dark:border-slate-700 ${hasSelection ? 'cursor-pointer hover:border-[#ff914d]/50' : 'cursor-not-allowed opacity-55'}`}>
            <span className="relative h-9 w-9 overflow-hidden rounded-lg border border-black/10 dark:border-white/10" style={{ backgroundColor: currentColor || '#FFFFFF' }}><input type="color" aria-label="Choose custom material colour" value={currentColor || '#FFFFFF'} disabled={!hasSelection} onChange={(event) => onApplyCustomColor?.(event.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" /></span>
            <span className="min-w-0 flex-1"><span className="block text-[9px] font-bold text-slate-800 dark:text-slate-100">Custom colour</span><span className="mt-0.5 block font-mono text-[8px] text-slate-400">{String(currentColor || '#FFFFFF').toUpperCase()}</span></span>
            <span className={`text-[8px] font-bold ${hasSelection ? 'text-[#d96b25]' : 'text-slate-400'}`}>{hasSelection ? 'Choose' : 'Select item'}</span>
          </label>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[10px] text-slate-400"><span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-300 border-t-[#ff914d]" /> Loading materials…</div>
        ) : error && !filtered.length ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[9px] leading-4 text-rose-600 dark:border-rose-900/40 dark:bg-rose-900/10 dark:text-rose-300">{error}</div>
        ) : filtered.length ? (
          <div className="grid grid-cols-2 gap-2">
            {filtered.map((material) => {
              const active = isSelectedMaterial(material, selectedMaterial);
              const isColor = material.kind === 'color';
              return (
                <button
                  key={`${material.kind}-${material.id}`}
                  type="button"
                  disabled={!hasSelection}
                  onClick={() => onApplyMaterial?.(material, wallSurfaceScope)}
                  title={`${material.name || 'Material'}${material.color ? ` · ${material.color}` : ''}`}
                  aria-label={`Apply ${material.name || 'material'}`}
                  className={`group min-w-0 overflow-hidden rounded-xl border text-left transition ${active ? 'border-[#ff914d] ring-2 ring-[#ff914d]/20' : 'border-slate-200 hover:border-[#ff914d]/60 dark:border-slate-700 dark:hover:border-slate-500'} ${!hasSelection ? 'cursor-not-allowed opacity-60' : 'hover:-translate-y-0.5 hover:shadow-md'}`}
                >
                  <div className="relative h-[76px] overflow-hidden bg-slate-100 dark:bg-slate-800" style={previewStyle(material)}>
                    {isColor && <span className="absolute inset-0 bg-gradient-to-br from-white/20 to-black/5" />}
                    {active && <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ff914d] text-white shadow"><Check className="h-3 w-3" /></span>}
                    {!isColor && !material.textureSrc && !material.texture?.src && <span className="absolute inset-0 flex items-center justify-center text-[8px] font-bold uppercase tracking-wider text-slate-500">Preview</span>}
                  </div>
                  <div className="min-w-0 p-2">
                    <p className="truncate text-[9px] font-bold text-slate-800 dark:text-slate-100">{material.name || 'Untitled material'}</p>
                    <div className="mt-0.5 flex items-center justify-between gap-1">
                      <span className="truncate text-[8px] text-slate-400">{material.category || material.collection || (isColor ? 'Paint' : material.kind)}</span>
                      {isColor && <span className="shrink-0 font-mono text-[7px] text-slate-400">{String(material.color || '').toUpperCase()}</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center dark:border-slate-700">
            <Paintbrush className="mx-auto h-6 w-6 text-slate-300 dark:text-slate-600" />
            <p className="mt-2 text-[10px] font-bold text-slate-600 dark:text-slate-300">No materials found</p>
            <p className="mt-1 text-[9px] leading-4 text-slate-400">{query ? 'Try another search term.' : 'Upload fabrics and textures under Admin → Surface Materials.'}</p>
          </div>
        )}

        {hasWallSelection && onApplyToAllWalls && selectedMaterial && (
          <button type="button" onClick={() => onApplyToAllWalls(selectedMaterial, wallSurfaceScope)} className="mt-3 flex w-full items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-left text-[9px] font-bold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/20 dark:bg-indigo-500/5 dark:text-indigo-200">
            Apply this finish to all walls <span>→</span>
          </button>
        )}
      </div>
    </div>
  );
};
