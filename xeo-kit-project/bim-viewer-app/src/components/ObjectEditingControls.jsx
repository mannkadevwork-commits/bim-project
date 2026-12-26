import { useState } from 'react';
import {
  ChevronDown,
  Grid3X3,
  Magnet,
  Move,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Waves,
} from 'lucide-react';

const RuleChip = ({ checked, disabled, label, onChange, icon: Icon }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`inline-flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[8px] font-semibold transition ${checked
      ? 'border-[#ff914d]/30 bg-[#ff914d]/[0.08] text-[#d96b25] dark:text-orange-200'
      : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-400'} disabled:cursor-not-allowed disabled:opacity-40`}
  >
    <Icon className="h-3 w-3 shrink-0" />
    <span className="truncate">{label}</span>
    <span className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${checked ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'}`} />
  </button>
);

export const ObjectEditingControls = ({
  settings = {},
  onChange,
  feedback = null,
  disabled = false,
  disabledReason = '',
  smartAssistAvailable = true,
  smartAssistUnavailableReason = '',
  canAlignToWall = false,
  wallAlignmentLabel = 'Align to wall',
  wallAlignmentHint = '',
  showWallAlignAction = false,
  onAlignToWall,
  canAlignToFurniture = false,
  onAlignToFurniture,
  onRotate90,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const update = (patch) => onChange?.(patch);
  const enabled = settings.enabled !== false;
  const assistReady = !disabled && smartAssistAvailable;
  const rulesDisabled = !assistReady || !enabled;
  const status = feedback?.status || (enabled ? 'ready' : 'off');
  const statusLabel = status === 'blocked' ? 'Blocked' : status === 'snapped' ? 'Aligned' : enabled ? 'Ready' : 'Off';
  const statusTone = status === 'blocked'
    ? 'bg-rose-500/10 text-rose-600 dark:text-rose-300'
    : status === 'snapped'
      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : 'bg-slate-500/10 text-slate-500 dark:text-slate-400';

  return (
    <section className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 dark:border-slate-700 dark:bg-slate-900/55" aria-label="Smart placement">
      <div className="flex items-center gap-2.5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#ff914d]/10 text-[#e97831]">
          <Sparkles className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-[10px] font-extrabold text-slate-800 dark:text-slate-100">Smart Assist</p>
            <span className={`rounded px-1.5 py-0.5 text-[7px] font-bold uppercase tracking-wide ${statusTone}`}>{statusLabel}</span>
          </div>
          <p className="mt-0.5 truncate text-[8px] text-slate-500 dark:text-slate-400">
            {feedback?.status === 'blocked' || feedback?.status === 'snapped'
              ? feedback.message
              : enabled ? 'Guides movement and prevents overlaps.' : 'Move freely without placement assistance.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Enable Smart Assist"
          disabled={!assistReady}
          onClick={() => update({ enabled: !enabled })}
          className={`relative h-5 w-9 shrink-0 rounded-full transition ${enabled ? 'bg-[#ff914d]' : 'bg-slate-300 dark:bg-slate-700'} disabled:opacity-40`}
        >
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${enabled ? 'left-[18px]' : 'left-0.5'}`} />
        </button>
        <button
          type="button"
          aria-expanded={showAdvanced}
          aria-label={showAdvanced ? 'Hide placement options' : 'Show placement options'}
          onClick={() => setShowAdvanced((value) => !value)}
          className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {!assistReady && (
        <p className="mt-2 rounded-md bg-amber-500/10 px-2 py-1.5 text-[8px] leading-4 text-amber-700 dark:text-amber-200">
          {disabled ? (disabledReason || 'This item cannot be moved.') : (smartAssistUnavailableReason || '3D bounds are not ready yet.')}
        </p>
      )}

      {showWallAlignAction && (
        <div className="mt-2">
          <button type="button" title={wallAlignmentHint} disabled={!canAlignToWall || disabled} onClick={onAlignToWall} className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#ff914d]/35 bg-[#ff914d]/10 px-3 py-2 text-[9px] font-bold text-[#d96b25] transition hover:border-[#ff914d]/70 hover:bg-[#ff914d]/15 disabled:cursor-not-allowed disabled:opacity-45 dark:text-orange-200">
            <Magnet className="h-3.5 w-3.5" /> {wallAlignmentLabel}
          </button>
          {!canAlignToWall && wallAlignmentHint && <p className="mt-1 px-1 text-[8px] leading-4 text-slate-400">{wallAlignmentHint}</p>}
        </div>
      )}

      {showAdvanced && assistReady && (
        <div className="mt-2.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={rulesDisabled || !canAlignToFurniture} onClick={onAlignToFurniture} className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[8px] font-bold text-slate-600 transition hover:border-[#ff914d]/60 hover:text-[#d96b25] disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300">
              <Magnet className="h-3 w-3" /> Align to item
            </button>
            <button type="button" disabled={disabled || !enabled} onClick={onRotate90} className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[8px] font-bold text-slate-600 transition hover:border-[#ff914d]/60 hover:text-[#d96b25] disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:text-slate-300">
              <RotateCw className="h-3 w-3" /> Rotate 90°
            </button>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <RuleChip checked={settings.gridSnap !== false} disabled={rulesDisabled} label="Grid snap" icon={Grid3X3} onChange={(value) => update({ gridSnap: value })} />
            <RuleChip checked={settings.preventOverlap !== false} disabled={rulesDisabled} label="Avoid overlap" icon={ShieldCheck} onChange={(value) => update({ preventOverlap: value })} />
            <RuleChip checked={settings.wallSnap !== false} disabled={rulesDisabled || !canAlignToWall} label="Wall snap" icon={Magnet} onChange={(value) => update({ wallSnap: value })} />
            <RuleChip checked={settings.objectSnap !== false} disabled={rulesDisabled} label="Object snap" icon={Magnet} onChange={(value) => update({ objectSnap: value })} />
            <RuleChip checked={settings.keepInsideRoom === true} disabled={!enabled} label="Stay in room" icon={Move} onChange={(value) => update({ keepInsideRoom: value })} />
            <RuleChip checked={settings.floorSnap === true} disabled={!enabled} label="Floor snap" icon={Waves} onChange={(value) => update({ floorSnap: value })} />
            <RuleChip checked={settings.rotationSnap !== false} disabled={!enabled} label="Angle snap" icon={RotateCw} onChange={(value) => update({ rotationSnap: value })} />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="min-w-0"><span className="mb-1 block text-[7px] font-bold uppercase tracking-wider text-slate-400">Grid size</span><select value={String(settings.gridSize ?? 0.05)} disabled={!enabled || settings.gridSnap === false} onChange={(event) => update({ gridSize: Number(event.target.value) })} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[8px] font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"><option value="0.01">1 cm</option><option value="0.025">2.5 cm</option><option value="0.05">5 cm</option><option value="0.1">10 cm</option><option value="0.25">25 cm</option></select></label>
            <label className="min-w-0"><span className="mb-1 block text-[7px] font-bold uppercase tracking-wider text-slate-400">Angle step</span><select value={String(settings.rotationStep ?? 15)} disabled={!enabled || settings.rotationSnap === false} onChange={(event) => update({ rotationStep: Number(event.target.value) })} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[8px] font-semibold text-slate-700 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">{[5, 10, 15, 30, 45, 90].map((step) => <option key={step} value={step}>{step}°</option>)}</select></label>
          </div>
          <p className="mt-2 text-[8px] leading-4 text-slate-400">Shift locks movement to X/Z. Alt temporarily bypasses snapping.</p>
        </div>
      )}
    </section>
  );
};
