import { useEffect, useMemo, useState } from 'react';
import {
  DoorOpen,
  Footprints,
  Grid2X2,
  Focus,
  PencilLine,
  Ruler,
  Layers3,
  Building2,
  Sparkles,
  Package,
  Settings2,
} from 'lucide-react';
import { RoomVisibilityControls } from './RoomVisibilityControls.jsx';
import { RoomContentsPanel } from './RoomContentsPanel.jsx';

const ROOM_TYPES = [
  ['living-room', 'Living room'],
  ['bedroom', 'Bedroom'],
  ['master-bedroom', 'Master bedroom'],
  ['kitchen', 'Kitchen'],
  ['dining-room', 'Dining room'],
  ['bathroom', 'Bathroom'],
  ['office', 'Study / office'],
  ['balcony', 'Balcony / terrace'],
  ['corridor', 'Corridor'],
  ['storage', 'Storage'],
  ['utility', 'Utility'],
  ['other', 'Other'],
];

function inferRoomType(room) {
  const semanticText = Array.isArray(room?.semanticSpaces) && room.semanticSpaces.length
    ? room.semanticSpaces.flatMap((space) => [space?.name, space?.description])
    : [room?.semanticSpace?.name, room?.semanticSpace?.description];
  const source = [...semanticText, room?.label].filter(Boolean).join(' ').toLowerCase();
  const rules = [
    ['master-bedroom', /master\s*(bed|bedroom)|primary\s*bed/],
    ['bedroom', /bed\s*room|bedroom|sleep/],
    ['living-room', /living|lounge|family\s*room/],
    ['kitchen', /kitchen|pantry/],
    ['dining-room', /dining/],
    ['bathroom', /bath|toilet|wc|shower/],
    ['office', /study|office|work\s*room/],
    ['balcony', /balcony|terrace|veranda|outdoor/],
    ['corridor', /corridor|hallway|passage/],
    ['storage', /store|storage|closet/],
    ['utility', /utility|laundry/],
  ];
  const match = rules.find(([, expression]) => expression.test(source));
  if (!match) return null;
  return {
    type: match[0],
    label: ROOM_TYPES.find(([value]) => value === match[0])?.[1] || 'Other',
    source: semanticText.some(Boolean) ? 'IFC space labels' : 'detected room label',
  };
}

const formatMeters = (value) => Number.isFinite(Number(value)) ? `${Number(value).toFixed(2)} m` : '—';
const formatArea = (value) => Number.isFinite(Number(value)) ? `${Number(value).toFixed(1)} m²` : 'Area unavailable';

export const RoomPropertiesPanel = ({
  room,
  roomProperties = {},
  onUpdateRoom,
  onFocusRoom,
  onWalkRoom,
  isRoomFocusEditing = false,
  isRoomWalking = false,
  roomVisibilityMode = 'room-only',
  onRoomVisibilityModeChange,
  onPlanRoom,
  onOpenCeilingDesigner,
  onEnableSurfaceSelection,
  roomPickMode = false,
  onSelectBoundaryWalls,
  roomFurniture = [],
  nativeModelElements = [],
  onSelectNativeModelElement,
  onSelectRoomAsset,
  onReplaceRoomAsset,
  onDeleteRoomAsset,
  onBrowseItems,
  isDarkMode = true,
  hasDesignedCeiling = false,
  selectedElements = [],
  multiSelectMode = false,
  onToggleMultiSelect,
  onToggleRoomItemSelection,
  onSelectRoomItems,
  onOpenSelectionProperties,
  onOpenSelectionAppearance,
  onDeleteSelected,
  onClearSelection,
}) => {
  const saved = roomProperties?.[room?.id] || {};
  const suggestion = useMemo(() => inferRoomType(room), [room]);
  const initialName = saved.name || room?.label || 'Unnamed room';
  const initialType = saved.type || suggestion?.type || 'other';
  const [name, setName] = useState(initialName);
  const [activeTab, setActiveTab] = useState('contents');

  useEffect(() => {
    setName(initialName);
    setActiveTab('contents');
  }, [initialName, room?.id]);

  if (!room) return null;
  const area = Number(room.areaM2);
  const height = Number(room.recommendedCeilingY) - Number(room.floorY);
  const wallCount = Array.isArray(room.boundaryWallGlobalIds) ? room.boundaryWallGlobalIds.length : 0;
  const semanticSpaces = Array.isArray(room.semanticSpaces) && room.semanticSpaces.length
    ? room.semanticSpaces
    : room.semanticSpace ? [room.semanticSpace] : [];
  const itemCount = roomFurniture.length + nativeModelElements.length;
  const activeRoomType = saved.type || suggestion?.type || 'other';
  const itemNames = [
    ...roomFurniture.map((item) => String(item?.name || '').toLowerCase()),
    ...nativeModelElements.map((item) => String(item?.name || '').toLowerCase()),
  ];
  const roomSuggestion = activeRoomType.includes('bedroom') && !itemNames.some((value) => value.includes('bed'))
    ? { query: 'bed', action: 'Find a bed', message: 'A bed, bedside tables and wardrobe are common starting points for a bedroom.' }
    : activeRoomType === 'living-room' && !itemNames.some((value) => /sofa|couch/.test(value))
      ? { query: 'sofa', action: 'Find a sofa', message: 'A sofa, coffee table and media unit are common starting points for a living room.' }
      : activeRoomType === 'dining-room' && !itemNames.some((value) => /dining table|dining set/.test(value))
        ? { query: 'dining table', action: 'Find a dining table', message: 'A dining table with appropriately spaced chairs is a useful starting point.' }
        : null;
  const muted = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const card = isDarkMode ? 'border-slate-700/70 bg-slate-800/45' : 'border-slate-200 bg-slate-50';
  const control = isDarkMode ? 'border-slate-700 bg-slate-950/60 text-white' : 'border-slate-200 bg-white text-slate-900';

  const saveName = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setName(initialName);
      return;
    }
    if (trimmed !== initialName) onUpdateRoom?.(room.id, { name: trimmed });
  };

  const roomLabel = saved.name || room.label || room.semanticSpace?.name || 'Selected room';

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <header className={`shrink-0 border-b px-3 pb-3 pt-3 ${isDarkMode ? 'border-slate-700/70' : 'border-slate-200'}`}>
        <div className="mb-3 flex items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ff914d]/15 text-[#ff914d]"><DoorOpen className="h-4.5 w-4.5" /></span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#e97831]">Room workspace</p>
              {isRoomFocusEditing && <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[8px] font-bold text-emerald-500">Editing</span>}
            </div>
            <h3 className="mt-0.5 truncate text-[15px] font-bold text-slate-900 dark:text-white">{roomLabel}</h3>
            <div className={`mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] ${muted}`}>
              <span>{formatArea(area)}</span>
              <span>·</span>
              <span>{itemCount} room elements</span>
              {room.levelLabel && <><span>·</span><span>{room.levelLabel}</span></>}
            </div>
          </div>
        </div>

        <div className="mb-2.5 grid grid-cols-3 gap-1.5">
          <button type="button" onClick={onFocusRoom} aria-pressed={isRoomFocusEditing} className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[10px] font-bold transition ${isRoomFocusEditing ? 'bg-[#ff914d] text-white shadow-sm' : `border ${control} hover:border-[#ff914d]/60`}`}>
            <Focus className="h-3.5 w-3.5" /> Edit room
          </button>
          <button type="button" onClick={onWalkRoom} aria-pressed={isRoomWalking} className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-bold transition ${isRoomWalking ? 'border-[#ff914d] bg-[#ff914d] text-white' : `${control} hover:border-[#ff914d]/60`}`}>
            <Footprints className="h-3.5 w-3.5" /> Walk
          </button>
          <button type="button" onClick={onPlanRoom} className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-bold transition ${control} hover:border-[#ff914d]/60`}>
            <Grid2X2 className="h-3.5 w-3.5" /> Floor plan
          </button>
        </div>

        <RoomVisibilityControls mode={roomVisibilityMode} onChange={onRoomVisibilityModeChange} compact isDarkMode={isDarkMode} />

        <div className={`mt-3 grid grid-cols-3 gap-1 rounded-xl p-1 ${isDarkMode ? 'bg-slate-950/55' : 'bg-slate-100'}`}>
          <button type="button" onClick={() => setActiveTab('contents')} aria-pressed={activeTab === 'contents'} className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[10px] font-bold transition ${activeTab === 'contents' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : muted}`}>
            <Package className="h-3.5 w-3.5" /> Objects <span className="rounded-full bg-slate-500/10 px-1.5 py-0.5 text-[9px]">{itemCount}</span>
          </button>
          <button type="button" onClick={() => setActiveTab('surfaces')} aria-pressed={activeTab === 'surfaces'} className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[10px] font-bold transition ${activeTab === 'surfaces' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : muted}`}>
            <Layers3 className="h-3.5 w-3.5" /> Surfaces
          </button>
          <button type="button" onClick={() => setActiveTab('room')} aria-pressed={activeTab === 'room'} className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[10px] font-bold transition ${activeTab === 'room' ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : muted}`}>
            <Settings2 className="h-3.5 w-3.5" /> Settings
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {activeTab === 'contents' ? (
          <div className="space-y-3">
            {roomSuggestion && (
              <div className={`flex items-start gap-2 rounded-xl border border-emerald-500/20 p-2.5 ${isDarkMode ? 'bg-emerald-500/[0.06]' : 'bg-emerald-50'}`}>
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-300">Suggested for this room</p>
                  <p className={`mt-0.5 text-[9px] leading-4 ${muted}`}>{roomSuggestion.message}</p>
                  <button type="button" onClick={() => onBrowseItems?.(roomSuggestion.query)} className="mt-1 text-[9px] font-bold text-emerald-600 underline underline-offset-2 dark:text-emerald-300">{roomSuggestion.action}</button>
                </div>
              </div>
            )}
            <RoomContentsPanel
              roomId={room.id}
              roomFurniture={roomFurniture}
              nativeModelElements={nativeModelElements}
              selectedElements={selectedElements}
              multiSelectMode={multiSelectMode}
              onToggleMultiSelect={onToggleMultiSelect}
              onToggleRoomItemSelection={onToggleRoomItemSelection}
              onSelectRoomItems={onSelectRoomItems}
              onSelectRoomAsset={onSelectRoomAsset}
              onSelectNativeModelElement={onSelectNativeModelElement}
              onReplaceRoomAsset={onReplaceRoomAsset}
              onDeleteRoomAsset={onDeleteRoomAsset}
              onBrowseItems={onBrowseItems}
              onOpenSelectionProperties={onOpenSelectionProperties}
              onOpenSelectionAppearance={onOpenSelectionAppearance}
              onDeleteSelected={onDeleteSelected}
              onClearSelection={onClearSelection}
              isDarkMode={isDarkMode}
            />
          </div>
        ) : activeTab === 'surfaces' ? (
          <div className="space-y-3">
            <section className={`rounded-xl border p-3 ${card}`}>
              <div className="mb-2 flex items-center gap-2 text-[11px] font-bold text-slate-800 dark:text-slate-100"><Layers3 className="h-3.5 w-3.5 text-[#ff914d]" /> Floor finish & tiles</div>
              <p className={`mb-3 text-[9px] leading-4 ${muted}`}>Select the actual IFC floor/slab in the 3D view, then choose a tile or flooring material in Appearance. Room selection is separate and no longer covers the slab click.</p>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[9px] ${roomPickMode ? 'text-amber-500' : 'text-emerald-500'}`}>{roomPickMode ? 'Room picking is currently intercepting model clicks.' : 'Surface selection is ready.'}</span>
                <button type="button" onClick={onEnableSurfaceSelection} className="shrink-0 rounded-lg bg-[#ff914d] px-3 py-2 text-[9px] font-bold text-white transition hover:bg-[#ff7a28]">Select floor / slab</button>
              </div>
            </section>

            <section className={`rounded-xl border p-3 ${card}`}>
              <div className="mb-2 flex items-center gap-2 text-[11px] font-bold text-slate-800 dark:text-slate-100"><Grid2X2 className="h-3.5 w-3.5 text-[#ff914d]" /> Room outline</div>
              <p className={`mb-3 text-[9px] leading-4 ${muted}`}>Open the 2D floor-plan editor to move boundary points, expand the room or correct its shape. The same saved outline drives the 3D floor map and ceiling footprint.</p>
              <button type="button" onClick={onPlanRoom} className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-[10px] font-bold ${control} hover:border-[#ff914d]/60`}><Ruler className="h-3.5 w-3.5 text-[#ff914d]" /> Edit room outline in 2D</button>
            </section>

            <section className={`rounded-xl border p-3 ${card}`}>
              <div className="mb-2 flex items-center gap-2 text-[11px] font-bold text-slate-800 dark:text-slate-100"><Building2 className="h-3.5 w-3.5 text-[#ff914d]" /> Walls & ceiling</div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={onSelectBoundaryWalls} disabled={wallCount === 0} className={`rounded-lg border px-2.5 py-2 text-[9px] font-bold disabled:cursor-not-allowed disabled:opacity-40 ${control} hover:border-[#ff914d]/60`}>Select boundary walls</button>
                <button type="button" onClick={onOpenCeilingDesigner} className="rounded-lg bg-[#ff914d] px-2.5 py-2 text-[9px] font-bold text-white hover:bg-[#ff7a28]">{hasDesignedCeiling ? 'Edit ceiling' : 'Design ceiling'}</button>
              </div>
            </section>
          </div>
        ) : (
          <div className="space-y-3">
            <section className={`rounded-xl border p-3 ${card}`}>
              <div className="mb-3 flex items-center gap-2 text-[11px] font-bold text-slate-800 dark:text-slate-100"><PencilLine className="h-3.5 w-3.5 text-[#ff914d]" /> Room identity</div>
              <label className={`mb-1.5 block text-[9px] font-bold uppercase tracking-wider ${muted}`} htmlFor="hci-room-name">Room name</label>
              <input id="hci-room-name" value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} maxLength={120} className={`mb-3 h-10 w-full rounded-lg border px-3 text-xs outline-none focus:border-[#ff914d] ${control}`} />
              <label className={`mb-1.5 block text-[9px] font-bold uppercase tracking-wider ${muted}`} htmlFor="hci-room-type">Room type</label>
              <select id="hci-room-type" value={initialType} onChange={(event) => onUpdateRoom?.(room.id, { type: event.target.value })} className={`h-10 w-full rounded-lg border px-3 text-xs outline-none focus:border-[#ff914d] ${control}`}>
                {ROOM_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {suggestion && !saved.type && <p className="mt-2 text-[9px] text-emerald-500">Suggested from {suggestion.source}.</p>}
            </section>

            <section className={`rounded-xl border p-3 ${card}`}>
              <div className="mb-3 flex items-center gap-2 text-[11px] font-bold text-slate-800 dark:text-slate-100"><Ruler className="h-3.5 w-3.5 text-[#ff914d]" /> Room measurements</div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  ['Floor area', formatArea(area)],
                  ['Wall height', formatMeters(height)],
                  ['Floor elevation', formatMeters(Number(room.floorY))],
                  ['Boundary walls', String(wallCount)],
                ].map(([label, value]) => (
                  <div key={label} className={`rounded-lg p-2.5 ${isDarkMode ? 'bg-slate-950/45' : 'bg-white'}`}>
                    <p className={`text-[9px] ${muted}`}>{label}</p>
                    <p className="mt-1 text-[12px] font-bold text-slate-800 dark:text-slate-100">{value}</p>
                  </div>
                ))}
              </div>
              {semanticSpaces.length > 0 && (
                <div className="mt-3">
                  <p className={`mb-1.5 text-[9px] font-bold uppercase tracking-wider ${muted}`}>IFC space labels</p>
                  <div className="flex flex-wrap gap-1.5">
                    {semanticSpaces.map((space, index) => (
                      <span key={space.globalId || space.expressId || `${space.name}-${index}`} className={`rounded-lg border px-2 py-1 text-[9px] ${isDarkMode ? 'border-slate-700 bg-slate-950/40 text-slate-300' : 'border-slate-200 bg-white text-slate-600'}`}>
                        {space.name || `IFC Space ${index + 1}`}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-2">
              <button type="button" onClick={onOpenCeilingDesigner} className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition ${card} hover:border-[#ff914d]/50`}>
                <span className="flex items-center gap-2.5"><Layers3 className="h-4 w-4 text-[#ff914d]" /><span><span className="block text-[11px] font-bold">Ceiling design</span><span className={`mt-0.5 block text-[9px] ${muted}`}>{hasDesignedCeiling ? 'Custom ceiling saved' : 'Create or edit the ceiling for this room'}</span></span></span>
                <span className="text-[10px] font-bold text-[#ff914d]">Open →</span>
              </button>
              {wallCount > 0 && (
                <button type="button" onClick={onSelectBoundaryWalls} className={`flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition ${card} hover:border-[#ff914d]/50`}>
                  <span className="flex items-center gap-2.5"><Building2 className="h-4 w-4 text-[#ff914d]" /><span><span className="block text-[11px] font-bold">Select room walls</span><span className={`mt-0.5 block text-[9px] ${muted}`}>{wallCount} associated IFC wall references</span></span></span>
                  <span className="text-[10px] font-bold text-[#ff914d]">Select →</span>
                </button>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

export default RoomPropertiesPanel;
