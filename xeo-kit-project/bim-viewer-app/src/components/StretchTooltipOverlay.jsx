import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Grip, Move, RotateCw, Scaling, ShieldAlert, Sparkles, Magnet, ToggleLeft, ToggleRight, Paintbrush } from 'lucide-react';

const parseStretchLabel = (label, status, message, kindHint) => {
  const raw = String(label || '');
  if (status === 'blocked') return { kind: 'move', title: 'Placement blocked', subtitle: message || raw || 'Choose another position', value: null };
  if (status === 'snapped') return { kind: 'move', title: 'Smart snap', subtitle: message || raw || 'Object aligned', value: null };
  if (kindHint === 'move' || /move/i.test(raw)) return { kind: 'move', title: 'Move object', subtitle: message || 'Drag to reposition', value: null };

  const valueMatch = raw.match(/^(.+?):\s*(.+)$/);
  if (valueMatch && !raw.startsWith('Drag')) {
    const [, dimensions, value] = valueMatch;
    return { kind: 'resize', title: `Resizing ${dimensions}`, subtitle: 'Pull in or push out', value };
  }
  if (/^Drag to resize/i.test(raw)) return { kind: 'resize', title: `Resize ${raw.replace(/^Drag to resize\s*/i, '').trim() || 'size'}`, subtitle: 'Drag either end in or out', value: null };
  if (/rotate/i.test(raw)) return { kind: 'rotate', title: 'Rotate', subtitle: 'Drag around the arc', value: raw.replace(/^Rotate\s*[•:]?\s*/i, '') || null };
  return { kind: 'resize', title: 'Resize', subtitle: 'Drag the handle', value: raw };
};

const CONFIG = {
  resize: { icon: Scaling, accent: 'text-amber-200', tone: 'text-amber-300 bg-amber-400/10 border-amber-300/20', chip: 'IN / OUT' },
  move: { icon: Move, accent: 'text-emerald-200', tone: 'text-emerald-300 bg-emerald-400/10 border-emerald-300/20', chip: 'X / Z PLANE' },
  rotate: { icon: RotateCw, accent: 'text-sky-200', tone: 'text-sky-300 bg-sky-400/10 border-sky-300/20', chip: 'DRAG ARC' },
};

export const StretchTooltipOverlay = ({ visible, label, status = 'ready', message = '', kind = null, x = null, y = null, smartAssistEnabled = true, smartAssistAvailable = true, onToggleSmartAssist = null, onOpenAppearance = null, guides = [], guideViewport = null }) => {
  const [manualPosition, setManualPosition] = useState(null);
  const dragRef = useRef(null);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!visible) setManualPosition(null);
  }, [visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const onPointerMove = (event) => {
      if (!dragRef.current) return;
      const { startX, startY, left, top } = dragRef.current;
      const nextLeft = left + event.clientX - startX;
      const nextTop = top + event.clientY - startY;
      const rect = rootRef.current?.getBoundingClientRect();
      const width = rect?.width || 240;
      const height = rect?.height || 90;
      setManualPosition({
        left: Math.max(8, Math.min(window.innerWidth - width - 8, nextLeft)),
        top: Math.max(8, Math.min(window.innerHeight - height - 8, nextTop)),
      });
    };
    const onPointerUp = () => { dragRef.current = null; };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [visible]);

  const parsed = useMemo(() => parseStretchLabel(label, status, message, kind), [label, status, message, kind]);
  if (!visible || !label) return null;

  const config = CONFIG[parsed.kind] || CONFIG.resize;
  const isMove = parsed.kind === 'move' || kind === 'move';
  const Icon = status === 'blocked' ? ShieldAlert : status === 'snapped' ? Magnet : status === 'ready' ? Sparkles : config.icon;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
  const fallbackLeft = typeof x === 'number' ? x + 18 : Math.max(12, viewportWidth - 270);
  const fallbackTop = typeof y === 'number' ? y + 18 : 86;
  const style = manualPosition
    ? { left: `${manualPosition.left}px`, top: `${manualPosition.top}px` }
    : {
      left: `${Math.max(8, Math.min(viewportWidth - 270, fallbackLeft))}px`,
      top: `${Math.max(8, Math.min(viewportHeight - 150, fallbackTop))}px`,
    };

  const beginDrag = (event) => {
    if (event.button !== 0) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = { startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top };
    event.preventDefault();
    event.stopPropagation();
  };

  const tone = status === 'blocked'
    ? 'border-rose-400/35 bg-rose-500/10 text-rose-200'
    : status === 'snapped'
      ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
      : 'border-white/10 bg-white/[0.04] text-slate-300';

  return (
    <>
      {Array.isArray(guides) && guides.length > 0 && guideViewport?.width > 0 && guideViewport?.height > 0 && (
        <svg
          className="pointer-events-none fixed z-[130] overflow-visible"
          aria-hidden="true"
          style={{ left: `${guideViewport.left}px`, top: `${guideViewport.top}px`, width: `${guideViewport.width}px`, height: `${guideViewport.height}px` }}
          viewBox={`0 0 ${guideViewport.width} ${guideViewport.height}`}
        >
          {guides.map((guide, index) => {
            const isGap = guide.type === 'object-gap';
            const isWall = guide.type === 'wall';
            const stroke = isGap ? '#fbbf24' : isWall ? '#38bdf8' : '#34d399';
            const midX = (guide.x1 + guide.x2) / 2;
            const midY = (guide.y1 + guide.y2) / 2;
            return (
              <g key={`${guide.type || 'guide'}-${index}`}>
                <line x1={guide.x1} y1={guide.y1} x2={guide.x2} y2={guide.y2} stroke={stroke} strokeWidth="5" opacity="0.14" />
                <line x1={guide.x1} y1={guide.y1} x2={guide.x2} y2={guide.y2} stroke={stroke} strokeWidth="1.6" strokeDasharray={isGap ? '3 3' : '7 4'} opacity="0.96" />
                <circle cx={guide.x1} cy={guide.y1} r="2.5" fill={stroke} />
                <circle cx={guide.x2} cy={guide.y2} r="2.5" fill={stroke} />
                {guide.label && <text x={midX + 7} y={midY - 7} fill={stroke} fontSize="10" fontWeight="700" paintOrder="stroke" stroke="#0f172a" strokeWidth="3" strokeLinejoin="round">{guide.label}</text>}
              </g>
            );
          })}
        </svg>
      )}
      <div
      ref={rootRef}
      className="fixed z-[150] w-[min(260px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-white/10 bg-slate-950/95 text-white shadow-[0_16px_48px_rgba(0,0,0,0.5)] backdrop-blur-xl pointer-events-auto"
      style={style}
      role="group"
      aria-label="Transform context controls"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex cursor-grab items-center justify-between gap-2 border-b border-white/10 bg-white/[0.035] px-3 py-1.5 active:cursor-grabbing" onPointerDown={beginDrag} title="Drag to reposition this helper">
        <span className="inline-flex items-center gap-1.5 text-[8px] font-bold uppercase tracking-[0.14em] text-slate-400"><Grip className="h-3 w-3" /> Drag to reposition</span>
        <span className={`rounded-md border px-1.5 py-0.5 text-[7px] font-bold uppercase tracking-wider ${tone}`}>{status === 'snapped' ? 'Snapped' : status === 'blocked' ? 'Blocked' : status === 'free' ? 'Free move' : config.chip}</span>
      </div>
      <div className="flex items-start gap-2.5 px-3 py-2.5">
        <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${config.tone}`}><Icon className="h-4 w-4" strokeWidth={2.2} /></div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[11px] font-semibold tracking-wide text-slate-100">{parsed.title}</div>
          <div className="mt-0.5 break-words text-[9px] leading-4 text-slate-400">{parsed.subtitle}</div>
          {parsed.value && <div className={`mt-1.5 font-mono text-[10px] font-semibold ${config.accent}`}>{parsed.value}</div>}
        </div>
      </div>
      {isMove && (
        <div className="flex items-center gap-2 border-t border-white/10 px-2.5 py-2">
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onToggleSmartAssist}
            disabled={!smartAssistAvailable}
            className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-[9px] font-bold transition ${smartAssistEnabled ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200 hover:bg-emerald-400/15' : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]'} disabled:cursor-not-allowed disabled:opacity-40`}
            aria-pressed={smartAssistEnabled}
            title={!smartAssistAvailable ? 'Smart Assist requires a movable item with valid 3D bounds' : smartAssistEnabled ? 'Turn Smart Assist off' : 'Turn Smart Assist on'}
          >
            {smartAssistEnabled ? <ToggleRight className="h-3.5 w-3.5" /> : <ToggleLeft className="h-3.5 w-3.5" />}
            Smart Assist {smartAssistEnabled ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onOpenAppearance}
            className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[9px] font-bold text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
            title="Open material catalogue"
          >
            <Paintbrush className="h-3.5 w-3.5" /> Finish
          </button>
        </div>
      )}
      </div>
    </>
  );
};
