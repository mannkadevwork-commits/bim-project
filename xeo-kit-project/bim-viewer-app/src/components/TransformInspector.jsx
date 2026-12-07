import { useEffect, useMemo, useState } from 'react';
import {
  AlignCenterHorizontal, AlignHorizontalJustifyStart, AlignHorizontalJustifyEnd,
  ArrowDownUp, Crosshair, Group, Lock, Move, RotateCw, Scaling, Ungroup, Unlock, Ruler, Check,
} from 'lucide-react';

const AXES = [
  { key: 'x', label: 'X', helper: 'Left / right' },
  { key: 'y', label: 'Y', helper: 'Up / down' },
  { key: 'z', label: 'Z', helper: 'Front / back' },
];

const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const copyVector = (value, fallback) => Array.isArray(value) && value.length === 3
  ? value.map((entry, index) => finite(entry, fallback[index]))
  : [...fallback];

const NumberField = ({ label, value, unit, onChange, step = '0.01', min = undefined, max = undefined, disabled = false }) => (
  <label className="block min-w-0">
    <span className="mb-1 flex items-center justify-between gap-1 text-[9px] font-semibold text-slate-500 dark:text-slate-400">
      <span>{label}</span><span className="text-slate-400">{unit}</span>
    </span>
    <input
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      max={max}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-[11px] font-semibold tabular-nums text-slate-800 outline-none transition focus:border-[#ff914d] focus:ring-2 focus:ring-[#ff914d]/15 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-950/80 dark:text-slate-100"
    />
  </label>
);

export const TransformInspector = ({
  mode = 'single',
  transform = null,
  canEdit = false,
  editReason = '',
  onApplySingle,
  batchCount = 0,
  batchCanEdit = false,
  batchEditReason = '',
  onBatchTranslate,
  onBatchRotate,
  onBatchScale,
  onBatchAlign,
  onBatchDistribute,
  groupId = null,
  onGroup,
  onUngroup,
}) => {
  const baseDimensions = copyVector(transform?.baseDimensions, [0, 0, 0]);
  const currentPosition = copyVector(transform?.position, [0, 0, 0]);
  const currentRotation = copyVector(transform?.rotation, [0, 0, 0]);
  const currentScale = copyVector(transform?.scale, [1, 1, 1]);
  const currentDimensions = copyVector(
    transform?.dimensions,
    baseDimensions.map((value, axis) => value * currentScale[axis]),
  );
  const transformKey = useMemo(() => JSON.stringify({ currentPosition, currentRotation, currentScale, currentDimensions }), [
    currentPosition.join(','), currentRotation.join(','), currentScale.join(','), currentDimensions.join(','),
  ]);

  const [position, setPosition] = useState(currentPosition.map((value) => value.toFixed(3)));
  const [rotation, setRotation] = useState(currentRotation.map((value) => value.toFixed(1)));
  const [dimensions, setDimensions] = useState(currentDimensions.map((value) => value.toFixed(3)));
  const [lockProportions, setLockProportions] = useState(false);
  const [changedDimensionAxis, setChangedDimensionAxis] = useState(0);
  const [batchDelta, setBatchDelta] = useState(['0', '0', '0']);
  const [batchAngle, setBatchAngle] = useState('0');
  const [batchScale, setBatchScale] = useState('1');
  const [activeBatchSection, setActiveBatchSection] = useState('transform');

  useEffect(() => {
    setPosition(currentPosition.map((value) => value.toFixed(3)));
    setRotation(currentRotation.map((value) => value.toFixed(1)));
    setDimensions(currentDimensions.map((value) => value.toFixed(3)));
  }, [transformKey]);

  const applySingle = () => {
    const nextPosition = position.map((value) => Number(value));
    const nextRotation = rotation.map((value) => Number(value));
    const nextDimensions = dimensions.map((value) => Number(value));
    if (![...nextPosition, ...nextRotation].every(Number.isFinite)) return;

    const hasBaseDimensions = baseDimensions.every((value) => Number.isFinite(value) && value > 0);
    let nextScale = null;
    if (hasBaseDimensions) {
      if (nextDimensions.some((value) => !Number.isFinite(value) || value <= 0)) return;
      nextScale = [...currentScale];
      if (lockProportions) {
        const axis = changedDimensionAxis;
        const ratio = nextDimensions[axis] / Math.max(0.0001, currentDimensions[axis]);
        nextScale = nextScale.map((value) => Math.max(0.001, value * ratio));
      } else {
        nextScale = nextScale.map((value, axis) => (
          Math.max(0.001, nextDimensions[axis] / baseDimensions[axis])
        ));
      }
    }
    onApplySingle?.({ position: nextPosition, rotation: nextRotation, scale: nextScale });
  };

  const applyBatchDelta = () => {
    const delta = batchDelta.map(Number);
    if (!delta.every(Number.isFinite) || delta.every((value) => Math.abs(value) < 1e-8)) return;
    onBatchTranslate?.(delta);
    setBatchDelta(['0', '0', '0']);
  };

  const applyBatchRotation = () => {
    const angle = Number(batchAngle);
    if (!Number.isFinite(angle) || Math.abs(angle) < 1e-8) return;
    onBatchRotate?.(angle);
    setBatchAngle('0');
  };

  const applyBatchScale = () => {
    const factor = Number(batchScale);
    if (!Number.isFinite(factor) || factor < 0.1 || factor > 10 || Math.abs(factor - 1) < 1e-8) return;
    onBatchScale?.(factor);
    setBatchScale('1');
  };

  if (mode === 'batch') {
    return (
      <section className="rounded-2xl border border-cyan-400/20 bg-gradient-to-br from-cyan-500/[0.07] to-indigo-500/[0.04] p-3 shadow-sm">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-extrabold text-slate-800 dark:text-slate-100">
              <Move className="h-4 w-4 text-cyan-500" /> Transform selection
            </div>
            <p className="mt-1 text-[9px] text-slate-500 dark:text-slate-400">{batchCount} objects · relative spacing is preserved</p>
          </div>
          <span className="rounded-full border border-cyan-500/20 bg-cyan-500/10 px-2 py-1 text-[8px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-300">Batch</span>
        </div>

        {!batchCanEdit && (
          <div className="mb-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.07] px-3 py-2 text-[9px] leading-relaxed text-amber-700 dark:text-amber-300">
            {batchEditReason || 'Batch transforms are available when every selected item is a movable catalogue asset in this room.'}
          </div>
        )}

        <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950/70">
          {[
            ['transform', 'Transform'], ['align', 'Align'], ['distribute', 'Distribute'],
          ].map(([key, label]) => (
            <button key={key} type="button" onClick={() => setActiveBatchSection(key)} className={`rounded-lg px-2 py-2 text-[9px] font-bold transition ${activeBatchSection === key ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
              {label}
            </button>
          ))}
        </div>

        {activeBatchSection === 'transform' && (
          <div className="space-y-3">
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-500"><Move className="h-3 w-3"/> Move together · metres</div>
              <div className="grid grid-cols-3 gap-2">
                {AXES.map((axis, index) => <NumberField key={axis.key} label={axis.label} unit="m" value={batchDelta[index]} onChange={(value) => setBatchDelta((previous) => previous.map((entry, itemIndex) => itemIndex === index ? value : entry))} disabled={!batchCanEdit} />)}
              </div>
              <button type="button" disabled={!batchCanEdit} onClick={applyBatchDelta} className="mt-2 w-full rounded-lg bg-cyan-600 px-3 py-2 text-[10px] font-bold text-white transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-40">Apply movement delta</button>
            </div>
            <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-3 dark:border-slate-700">
              <div>
                <label className="mb-1 block text-[9px] font-bold text-slate-500">Rotate around group centre</label>
                <div className="flex items-center gap-1.5"><input type="number" step="1" value={batchAngle} onChange={(event) => setBatchAngle(event.target.value)} disabled={!batchCanEdit} className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-950 dark:text-white"/><span className="text-[9px] text-slate-400">° Y</span></div>
                <button type="button" disabled={!batchCanEdit} onClick={applyBatchRotation} className="mt-2 w-full rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-700 hover:border-cyan-400 hover:text-cyan-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"><RotateCw className="mr-1 inline h-3 w-3"/> Rotate group</button>
              </div>
              <div>
                <label className="mb-1 block text-[9px] font-bold text-slate-500">Uniform group scale</label>
                <div className="flex items-center gap-1.5"><input type="number" min="0.1" max="10" step="0.05" value={batchScale} onChange={(event) => setBatchScale(event.target.value)} disabled={!batchCanEdit} className="min-w-0 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-[10px] font-bold dark:border-slate-700 dark:bg-slate-950 dark:text-white"/><span className="text-[9px] text-slate-400">×</span></div>
                <button type="button" disabled={!batchCanEdit} onClick={applyBatchScale} className="mt-2 w-full rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-700 hover:border-cyan-400 hover:text-cyan-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"><Scaling className="mr-1 inline h-3 w-3"/> Scale group</button>
              </div>
            </div>
          </div>
        )}

        {activeBatchSection === 'align' && (
          <div className="space-y-3">
            <div>
              <p className="mb-2 text-[9px] font-bold uppercase tracking-wider text-slate-500">Horizontal · X</p>
              <div className="grid grid-cols-3 gap-1">
                <button type="button" disabled={!batchCanEdit} onClick={() => onBatchAlign?.(0, 'min')} className="rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-600 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"><AlignHorizontalJustifyStart className="mx-auto mb-1 h-4 w-4"/>Left</button>
                <button type="button" disabled={!batchCanEdit} onClick={() => onBatchAlign?.(0, 'center')} className="rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-600 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"><AlignCenterHorizontal className="mx-auto mb-1 h-4 w-4"/>Centre</button>
                <button type="button" disabled={!batchCanEdit} onClick={() => onBatchAlign?.(0, 'max')} className="rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-600 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"><AlignHorizontalJustifyEnd className="mx-auto mb-1 h-4 w-4"/>Right</button>
              </div>
            </div>
            <div>
              <p className="mb-2 text-[9px] font-bold uppercase tracking-wider text-slate-500">Depth · Z</p>
              <div className="grid grid-cols-3 gap-1">
                <button type="button" disabled={!batchCanEdit} onClick={() => onBatchAlign?.(2, 'min')} className="rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-600 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300">Front</button>
                <button type="button" disabled={!batchCanEdit} onClick={() => onBatchAlign?.(2, 'center')} className="rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-600 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300">Centre</button>
                <button type="button" disabled={!batchCanEdit} onClick={() => onBatchAlign?.(2, 'max')} className="rounded-lg border border-slate-200 px-2 py-2 text-[9px] font-bold text-slate-600 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300">Back</button>
              </div>
            </div>
          </div>
        )}

        {activeBatchSection === 'distribute' && (
          <div>
            <p className="mb-2 text-[9px] leading-relaxed text-slate-500">Distribute object centres evenly between the first and last selected items. At least three objects are required.</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={!batchCanEdit || batchCount < 3} onClick={() => onBatchDistribute?.(0)} className="rounded-lg border border-slate-200 px-3 py-3 text-[10px] font-bold text-slate-700 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"><ArrowDownUp className="mx-auto mb-1 h-4 w-4"/>Distribute X</button>
              <button type="button" disabled={!batchCanEdit || batchCount < 3} onClick={() => onBatchDistribute?.(2)} className="rounded-lg border border-slate-200 px-3 py-3 text-[10px] font-bold text-slate-700 hover:border-cyan-400 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"><ArrowDownUp className="mx-auto mb-1 h-4 w-4 rotate-90"/>Distribute Z</button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-700">
          <div className="text-[9px] text-slate-500">Group: {groupId ? 'Grouped' : 'Not grouped'}</div>
          {groupId ? (
            <button type="button" disabled={!batchCanEdit} onClick={onUngroup} className="rounded-lg border border-slate-200 px-2.5 py-2 text-[9px] font-bold text-slate-600 hover:border-rose-400 hover:text-rose-500 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"><Ungroup className="mr-1 inline h-3 w-3"/>Ungroup</button>
          ) : (
            <button type="button" disabled={!batchCanEdit} onClick={onGroup} className="rounded-lg border border-slate-200 px-2.5 py-2 text-[9px] font-bold text-slate-600 hover:border-cyan-400 hover:text-cyan-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-300"><Group className="mr-1 inline h-3 w-3"/>Group selection</button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-900/65">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-extrabold text-slate-800 dark:text-slate-100"><Crosshair className="h-4 w-4 text-[#ff914d]"/> Exact transform</div>
          <p className="mt-1 text-[9px] text-slate-500 dark:text-slate-400">Set exact placement, angle and local dimensions.</p>
        </div>
        <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[8px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-300">Single item</span>
      </div>

      {!canEdit && (
        <div className="mb-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.07] px-3 py-2 text-[9px] leading-relaxed text-amber-700 dark:text-amber-300">
          {editReason || 'Exact transform fields are available for movable catalogue assets. Unlock native IFC elements first.'}
        </div>
      )}

      <div className="space-y-3">
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-500"><Move className="h-3 w-3"/> Position · metres</div>
          <div className="grid grid-cols-3 gap-2">
            {AXES.map((axis, index) => <NumberField key={axis.key} label={axis.key.toUpperCase()} unit="m" value={position[index]} onChange={(value) => setPosition((previous) => previous.map((entry, itemIndex) => itemIndex === index ? value : entry))} disabled={!canEdit} />)}
          </div>
        </div>
        <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="mb-2 flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-500"><RotateCw className="h-3 w-3"/> Rotation · degrees</div>
          <div className="grid grid-cols-3 gap-2">
            {AXES.map((axis, index) => <NumberField key={axis.key} label={axis.key.toUpperCase()} unit="°" value={rotation[index]} onChange={(value) => setRotation((previous) => previous.map((entry, itemIndex) => itemIndex === index ? value : entry))} disabled={!canEdit} />)}
          </div>
        </div>
        <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-500"><Ruler className="h-3 w-3"/> Dimensions · metres</div>
            <button type="button" disabled={!canEdit || !baseDimensions.every((value) => value > 0)} onClick={() => setLockProportions((value) => !value)} className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[8px] font-bold ${lockProportions ? 'bg-[#ff914d]/12 text-[#e97831]' : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
              {lockProportions ? <Lock className="h-3 w-3"/> : <Unlock className="h-3 w-3"/>}{lockProportions ? 'Ratio locked' : 'Lock ratio'}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {AXES.map((axis, index) => <NumberField key={axis.key} label={axis.key.toUpperCase()} unit="m" min="0.01" value={dimensions[index]} onChange={(value) => { setChangedDimensionAxis(index); setDimensions((previous) => previous.map((entry, itemIndex) => itemIndex === index ? value : entry)); }} disabled={!canEdit || !baseDimensions.every((value) => value > 0)} />)}
          </div>
          {!baseDimensions.every((value) => value > 0) && <p className="mt-2 text-[8px] leading-relaxed text-slate-400">Dimensions are not available for this source model. Use the 3D resize gizmo instead.</p>}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
        <button type="button" onClick={() => { setPosition(currentPosition.map((value) => value.toFixed(3))); setRotation(currentRotation.map((value) => value.toFixed(1))); setDimensions(currentDimensions.map((value) => value.toFixed(3))); }} className="rounded-lg border border-slate-200 px-3 py-2 text-[9px] font-bold text-slate-500 transition hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Reset fields</button>
        <button type="button" disabled={!canEdit} onClick={applySingle} className="rounded-lg bg-[#ff914d] px-4 py-2 text-[10px] font-extrabold text-white shadow-sm transition hover:bg-[#f17d35] disabled:cursor-not-allowed disabled:opacity-40"><Check className="mr-1 inline h-3 w-3"/>Apply transform</button>
      </div>
    </section>
  );
};
