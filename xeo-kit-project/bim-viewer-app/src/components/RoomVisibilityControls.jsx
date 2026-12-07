import React from 'react';
import { Eye, EyeOff, Layers3 } from 'lucide-react';

const OPTIONS = [
  { id: 'room-only', label: 'Room', Icon: Eye, title: 'Show this room with its walls, floor, doors, windows and furniture.' },
  { id: 'ghost-surroundings', label: 'Ghost', Icon: EyeOff, title: 'Keep neighbouring rooms visible as faint, non-selectable context.' },
  { id: 'full-building', label: 'Building', Icon: Layers3, title: 'Show the entire building normally.' },
];

export const RoomVisibilityControls = ({ mode = 'room-only', onChange, compact = false, isDarkMode = true }) => (
  <div className={`${compact ? 'rounded-lg border p-2' : 'rounded-xl border p-2.5'} ${isDarkMode ? 'border-slate-700/80 bg-slate-950/45' : 'border-slate-200 bg-white'}`}>
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <span className={`text-[9px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>View context</span>
      <span className={`text-[9px] ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>Visibility</span>
    </div>
    <div className="grid grid-cols-3 gap-1.5">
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
            className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-bold transition ${active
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
        Room view keeps the architectural envelope. Ghost and Building add surrounding context.
      </p>
    )}
  </div>
);

export default RoomVisibilityControls;
