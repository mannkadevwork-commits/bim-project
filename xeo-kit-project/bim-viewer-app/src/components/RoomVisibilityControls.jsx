import React from 'react';
import { Eye, EyeOff, Layers3, Building2 } from 'lucide-react';

const OPTIONS = [
  { id: 'room-cutaway', label: 'Cutaway', Icon: EyeOff, title: 'Show the selected room and hide the nearest wall side panels for a clean, solid interior view.' },
  { id: 'room-only', label: 'Room', Icon: Eye, title: 'Show this room with all of its walls, floor, doors, windows and furniture.' },
  { id: 'ghost-surroundings', label: 'Context', Icon: Layers3, title: 'Show neighbouring building geometry as a very faint 6% opacity, non-selectable context layer. This is surrounding geometry, not a floor or wall texture reflection.' },
  { id: 'full-building', label: 'Building', Icon: Building2, title: 'Show the entire building normally.' },
];

export const RoomVisibilityControls = ({ mode = 'room-cutaway', onChange, compact = false, isDarkMode = true }) => (
  <div className={`${compact ? 'rounded-lg border p-2' : 'rounded-xl border p-2.5'} ${isDarkMode ? 'border-slate-700/80 bg-slate-950/45' : 'border-slate-200 bg-white'}`}>
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <span className={`text-[9px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>View context</span>
      <span className={`text-[9px] ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>Visibility</span>
    </div>
    <div className="grid grid-cols-4 gap-1">
      {OPTIONS.map(({ id, label, Icon, title }) => {
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange?.(id)}
            aria-pressed={active}
            aria-label={title}
            title={title}
            className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-1 py-2 text-[9px] font-bold transition ${active
              ? 'border-[#ff914d] bg-[#ff914d] text-white shadow-sm'
              : isDarkMode
                ? 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-[#ff914d]/50'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-orange-300'}`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
    {!compact && (
      <p className={`mt-2 text-[9px] leading-4 ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>
        Room and Cutaway focus on the selected room. Context and Building add surrounding geometry.
      </p>
    )}
  </div>
);

export default RoomVisibilityControls;
