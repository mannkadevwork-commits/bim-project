import React from 'react';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Frame, Minus, Plus,
  RefreshCw, RotateCcw, RotateCw, Target,
} from 'lucide-react';

const buttonClass = 'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-700 transition hover:border-[#ff914d] hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-orange-500/10';

/** Contextual, host-relative controls for wall and ceiling mounted GLB assets. */
export function MountedAssetPlacementControls({
  name = 'Mounted asset',
  mountingSurface = 'wall',
  forwardAxis = '-Z',
  mountingAxis = '+Y',
  disabled = false,
  onAdjust,
}) {
  const isCeiling = mountingSurface === 'ceiling';
  const adjust = (change) => {
    if (!disabled) onAdjust?.(change);
  };

  return (
    <section className="rounded-xl border border-orange-200 bg-orange-50/70 p-3 dark:border-orange-500/20 dark:bg-orange-500/5">
      <div className="flex items-start gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
          <Frame className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">{isCeiling ? 'Ceiling placement' : 'Wall placement'}</h4>
          <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">{name} · attached to {isCeiling ? 'ceiling' : 'wall'}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="rounded-full bg-emerald-100 px-2 py-1 text-[8px] font-bold uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">Mounted</span>
          <span className="text-[8px] text-slate-500 dark:text-slate-400">{isCeiling ? `Host axis: ${mountingAxis}` : `Front: ${forwardAxis}`}</span>
        </div>
      </div>

      {isCeiling ? (
        <>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            <span />
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetV: 0.05 })} title="Move along the ceiling plane"><ArrowUp className="h-3 w-3" />Forward</button>
            <span />
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetU: -0.05 })}><ArrowLeft className="h-3 w-3" />Left</button>
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ center: true })}><Target className="h-3 w-3" />Center</button>
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetU: 0.05 })}><ArrowRight className="h-3 w-3" />Right</button>
            <span />
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetV: -0.05 })}><ArrowDown className="h-3 w-3" />Back</button>
            <span />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">Rotate along ceiling</span>
            <div className="flex gap-1.5">
              <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ rotateDegrees: -15 })}><RotateCcw className="h-3 w-3" />15°</button>
              <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ rotateDegrees: 15 })}><RotateCw className="h-3 w-3" />15°</button>
            </div>
          </div>
        </>
      ) : (
        <>
          <button type="button" className={`${buttonClass} mt-3 w-full border-orange-200 text-orange-700 dark:border-orange-500/30 dark:text-orange-300`} disabled={disabled} onClick={() => adjust({ flipFacing: true })} title="Flip the mounted asset so its front faces the room">
            <RefreshCw className="h-3.5 w-3.5" /> Flip front face
          </button>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            <span />
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetV: 0.05 })}><ArrowUp className="h-3 w-3" />Up</button>
            <span />
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetU: -0.05 })}><ArrowLeft className="h-3 w-3" />Left</button>
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ center: true })}><Target className="h-3 w-3" />Center</button>
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetU: 0.05 })}><ArrowRight className="h-3 w-3" />Right</button>
            <span />
            <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ offsetV: -0.05 })}><ArrowDown className="h-3 w-3" />Down</button>
            <span />
          </div>
        </>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">Asset size</span>
        <div className="flex gap-1.5">
          <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ scaleFactor: 0.95 })}><Minus className="h-3 w-3" />5%</button>
          <button type="button" className={buttonClass} disabled={disabled} onClick={() => adjust({ scaleFactor: 1.05 })}><Plus className="h-3 w-3" />5%</button>
        </div>
      </div>
      <p className="mt-2 text-[9px] leading-4 text-slate-500 dark:text-slate-400">
        {isCeiling
          ? 'Position changes follow the saved ceiling plane. Rotation keeps the fixture attached to its host.'
          : 'Position changes follow the wall surface. Size and face direction keep the asset attached to its host.'}
      </p>
    </section>
  );
}
