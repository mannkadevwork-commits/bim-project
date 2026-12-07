import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  ChevronRight,
  DoorOpen,
  Lightbulb,
  Lock,
  Package,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  buildRoomContentItems,
  filterRoomContentItems,
  getRoomContentSelectionSummary,
  ROOM_CONTENT_FILTERS,
} from '../utils/roomContentsModel.mjs';

const CATEGORY_ICON = {
  furniture: Package,
  openings: DoorOpen,
  structure: Building2,
  lighting: Lightbulb,
  fixtures: Wrench,
  other: Package,
};

export function RoomContentsPanel({
  roomId = null,
  roomFurniture = [],
  nativeModelElements = [],
  selectedElements = [],
  multiSelectMode = false,
  onToggleMultiSelect,
  onToggleRoomItemSelection,
  onSelectRoomItems,
  onSelectRoomAsset,
  onSelectNativeModelElement,
  onReplaceRoomAsset,
  onDeleteRoomAsset,
  onBrowseItems,
  onOpenSelectionProperties,
  isDarkMode = true,
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  useEffect(() => {
    setQuery('');
    setCategory('all');
  }, [roomId]);
  const allItems = useMemo(
    () => buildRoomContentItems(roomFurniture, nativeModelElements),
    [roomFurniture, nativeModelElements],
  );
  const visibleItems = useMemo(
    () => filterRoomContentItems(allItems, { category, query }),
    [allItems, category, query],
  );
  const selectedIds = useMemo(() => selectedElements.map((item) => String(item?.id || '')).filter(Boolean), [selectedElements]);
  const selected = useMemo(
    () => getRoomContentSelectionSummary(allItems, selectedIds),
    [allItems, selectedIds],
  );
  const selectionMode = Boolean(multiSelectMode);
  const countFor = (filterId) => filterId === 'all'
    ? allItems.length
    : allItems.filter((item) => item.category === filterId).length;
  const dark = isDarkMode;
  const card = dark ? 'border-slate-700/70 bg-slate-950/35' : 'border-slate-200 bg-white';
  const muted = dark ? 'text-slate-400' : 'text-slate-500';
  const selectedStyle = dark ? 'border-[#ff914d]/60 bg-[#ff914d]/10' : 'border-orange-300 bg-orange-50';

  const selectRow = (item) => {
    if (selectionMode) {
      onToggleRoomItemSelection?.(item.selection);
      return;
    }
    if (item.kind === 'asset') onSelectRoomAsset?.(item.sourceItem);
    else onSelectNativeModelElement?.(item.sourceItem);
  };

  const toggleSelectAll = () => {
    if (visibleItems.length === 0) return;
    if (selectionMode && visibleItems.every((item) => selectedIds.includes(item.id))) {
      visibleItems.forEach((item) => onToggleRoomItemSelection?.(item.selection));
      return;
    }
    onSelectRoomItems?.(visibleItems.map((item) => item.selection));
  };

  return (
    <section className={`rounded-xl border p-3 ${dark ? 'border-slate-700/70 bg-slate-800/45' : 'border-slate-200 bg-slate-50'}`}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[12px] font-bold text-slate-800 dark:text-slate-100">
            <Package className="h-4 w-4 text-[#ff914d]" /> Room contents
            <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${dark ? 'bg-slate-700 text-slate-300' : 'bg-slate-200 text-slate-600'}`}>{allItems.length}</span>
          </div>
          <p className={`mt-1 text-[10px] ${muted}`}>Furniture, openings, lighting and room structure.</p>
        </div>
        <button type="button" onClick={() => onBrowseItems?.('')} className="shrink-0 rounded-lg bg-[#ff914d] px-3 py-2 text-[10px] font-bold text-white transition hover:bg-[#ff7a28]">Add item</button>
      </div>

      <div className="relative mb-2">
        <Search className={`pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 ${muted}`} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search this room…"
          aria-label="Search room contents"
          className={`h-9 w-full rounded-lg border pl-8 pr-8 text-[10px] outline-none focus:border-[#ff914d] ${dark ? 'border-slate-700 bg-slate-950/70 text-white placeholder:text-slate-500' : 'border-slate-200 bg-white text-slate-900'}`}
        />
        {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className={`absolute right-2 top-1/2 -translate-y-1/2 ${muted}`}><X className="h-3.5 w-3.5" /></button>}
      </div>

      <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
        {ROOM_CONTENT_FILTERS.map((filter) => {
          const active = category === filter.id;
          const count = countFor(filter.id);
          if (filter.id !== 'all' && count === 0) return null;
          return (
            <button
              key={filter.id}
              type="button"
              onClick={() => setCategory(filter.id)}
              aria-pressed={active}
              className={`shrink-0 rounded-full border px-2.5 py-1.5 text-[10px] font-semibold transition ${active ? 'border-[#ff914d] bg-[#ff914d] text-white' : dark ? 'border-slate-700 text-slate-300 hover:border-slate-500' : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'}`}
            >
              {filter.label} <span className={active ? 'text-white/80' : muted}>{count}</span>
            </button>
          );
        })}
      </div>

      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleMultiSelect}
          aria-pressed={selectionMode}
          className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-bold transition ${selectionMode ? 'border-cyan-400/50 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300' : dark ? 'border-slate-700 text-slate-300 hover:border-[#ff914d]/60' : 'border-slate-200 bg-white text-slate-600 hover:border-orange-300'}`}
        >
          {selectionMode ? 'Done selecting' : 'Select multiple'}
        </button>
        {selectionMode && (
          <button type="button" onClick={toggleSelectAll} disabled={!visibleItems.length} title="Select shown replaces the current selection with the visible filtered items" className={`text-[10px] font-semibold ${muted} hover:text-[#e97831] disabled:opacity-40`}>
            {visibleItems.length && visibleItems.every((item) => selectedIds.includes(item.id)) ? 'Deselect shown' : 'Select shown (replace)'}
          </button>
        )}
      </div>

      {selectedIds.length > selected.count && (
        <div className={`mb-3 rounded-lg border p-2.5 ${dark ? 'border-amber-500/20 bg-amber-500/[0.06]' : 'border-amber-200 bg-amber-50'}`}>
          <p className="text-[9px] leading-4 text-amber-700 dark:text-amber-200">
            {selectedIds.length - selected.count} selected element{selectedIds.length - selected.count === 1 ? '' : 's'} {selectedIds.length - selected.count === 1 ? 'is' : 'are'} not listed in this room contents set.
          </p>
          <button type="button" onClick={onOpenSelectionProperties} className="mt-1 text-[9px] font-bold text-amber-700 underline underline-offset-2 dark:text-amber-200">Open full selection properties</button>
        </div>
      )}

      {selectionMode && selected.count > 0 && (
        <p className={`mb-2 rounded-lg border px-2.5 py-2 text-[9px] leading-4 ${dark ? 'border-cyan-500/20 bg-cyan-500/[0.05] text-cyan-200/80' : 'border-cyan-200 bg-cyan-50 text-cyan-800'}`}>
          {selected.count} room item{selected.count === 1 ? '' : 's'} selected. Names and the Clear action are available in the floating canvas toolbar.
        </p>
      )}

      <div className="max-h-[48vh] space-y-1.5 overflow-y-auto pr-1">
        {visibleItems.map((item) => {
          const Icon = CATEGORY_ICON[item.category] || Package;
          const isSelected = selectedIds.includes(item.id);
          return (
            <div key={item.key} className={`rounded-xl border p-2.5 transition ${isSelected ? selectedStyle : card}`}>
              <div className="flex min-w-0 items-center gap-2">
                {selectionMode && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={isSelected}
                    aria-label={`${isSelected ? 'Deselect' : 'Select'} ${item.name}`}
                    onClick={() => onToggleRoomItemSelection?.(item.selection)}
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${isSelected ? 'border-[#ff914d] bg-[#ff914d] text-white' : dark ? 'border-slate-600 text-transparent' : 'border-slate-300 text-transparent'}`}
                  >
                    {isSelected && <Check className="h-3 w-3" />}
                  </button>
                )}
                <button type="button" onClick={() => selectRow(item)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" title={`Select ${item.name} for editing`}>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#ff914d]/10 text-[#ff914d]"><Icon className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-bold text-slate-800 dark:text-slate-100">{item.name}</span>
                    <span className={`mt-0.5 block truncate text-[10px] ${muted}`}>{item.detail}</span>
                  </span>
                  {item.kind === 'native' && <span className="shrink-0 rounded bg-slate-500/10 px-1.5 py-0.5 text-[8px] font-bold text-slate-500">IFC</span>}
                  {!selectionMode && <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${muted}`} />}
                </button>
              </div>
              {item.kind === 'asset' && !selectionMode && (
                <div className="mt-2 flex items-center gap-1.5 pl-[42px]">
                  <button type="button" onClick={() => onSelectRoomAsset?.(item.sourceItem)} className={`rounded-md border px-2 py-1 text-[9px] font-semibold ${dark ? 'border-slate-700 text-slate-300 hover:border-[#ff914d]/60' : 'border-slate-200 text-slate-600 hover:border-orange-300'}`}>Select & edit</button>
                  {item.canReplace && <button type="button" onClick={() => onReplaceRoomAsset?.(item.sourceItem)} className="inline-flex items-center gap-1 rounded-md border border-[#ff914d]/25 px-2 py-1 text-[9px] font-semibold text-[#e97831] hover:bg-[#ff914d]/10"><RefreshCw className="h-2.5 w-2.5" /> Replace</button>}
                  {item.canDelete && <button type="button" onClick={() => onDeleteRoomAsset?.(item.sourceItem)} className="inline-flex items-center gap-1 rounded-md border border-rose-500/20 px-2 py-1 text-[9px] font-semibold text-rose-500 hover:bg-rose-500/10"><Trash2 className="h-2.5 w-2.5" /> Remove</button>}
                  {item.protectedItem && <span className={`ml-auto inline-flex items-center gap-1 text-[8px] ${muted}`}><Lock className="h-2.5 w-2.5" /> Linked</span>}
                </div>
              )}
            </div>
          );
        })}
        {visibleItems.length === 0 && (
          <div className={`rounded-lg border border-dashed px-3 py-6 text-center ${dark ? 'border-slate-700 text-slate-400' : 'border-slate-300 text-slate-500'}`}>
            <Package className="mx-auto h-5 w-5 opacity-60" />
            <p className="mt-2 text-[10px] font-semibold">No matching room items</p>
            <p className="mt-1 text-[9px] leading-4">Try another category or search term.</p>
          </div>
        )}
      </div>
      <p className={`mt-2 text-[10px] leading-4 ${muted}`}>
        {selectionMode ? 'Choose several items using the checkboxes. Finish and delete actions use the existing project history pipeline.' : 'Select an item to focus it in the room, then use the existing Move, Rotate, Resize and Finish tools.'}
      </p>
    </section>
  );
}
