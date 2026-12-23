import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { CLASSIFICATION_META, formatEval } from '../engine/accuracy';
import type { AnalyzedMove } from '../types';

export interface EvalGraphProps {
  moves: AnalyzedMove[];
  startEvalCp?: number;
  startMateIn?: number | null;
  currentPly: number;
  onSelectPly: (ply: number) => void;
}

interface GraphPoint {
  ply: number;
  xPct: number;
  yPct: number;
  evalStr: string;
  label: string;
  classification?: AnalyzedMove['classification'];
}

function evalToYPct(evalCp: number, mateIn: number | null): number {
  let whiteShare = 0.5;
  if (mateIn !== null) {
    const whiteWins = mateIn > 0 || (mateIn === 0 && evalCp >= 0);
    whiteShare = whiteWins ? 1 : 0;
  } else {
    whiteShare = 0.5 + 0.5 * Math.tanh(evalCp / 380);
  }
  const clamped = Math.max(0.04, Math.min(0.96, whiteShare));
  return (1 - clamped) * 100;
}

const MARKER_COLORS: Partial<Record<AnalyzedMove['classification'], string>> = {
  blunder: '#ef4444',
  mistake: '#f97316',
  inaccuracy: '#eab308',
  great: '#38bdf8',
};

export function EvalGraph({
  moves,
  startEvalCp = 0,
  startMateIn = null,
  currentPly,
  onSelectPly,
}: EvalGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [hoverPly, setHoverPly] = useState<number | null>(null);

  const points: GraphPoint[] = useMemo(() => {
    const total = Math.max(1, moves.length);
    const out: GraphPoint[] = [
      {
        ply: 0,
        xPct: 0,
        yPct: evalToYPct(startEvalCp, startMateIn),
        evalStr: formatEval(startEvalCp, startMateIn),
        label: 'Start',
      },
    ];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      out.push({
        ply: i + 1,
        xPct: ((i + 1) / total) * 100,
        yPct: evalToYPct(m.evalAfterCp, m.mateAfter),
        evalStr: m.evalStr,
        label: m.mover === 'w' ? `${m.moveNumber}. ${m.san}` : `${m.moveNumber}... ${m.san}`,
        classification: m.classification,
      });
    }
    return out;
  }, [moves, startEvalCp, startMateIn]);

  const { linePath, whiteAreaPath, blackAreaPath } = useMemo(() => {
    if (points.length === 0) {
      return { linePath: '', whiteAreaPath: '', blackAreaPath: '' };
    }
    const coords = points.map((p) => `${(p.xPct * 6).toFixed(1)},${p.yPct.toFixed(1)}`);
    const line = `M ${coords.join(' L ')}`;
    const lastX = (points[points.length - 1].xPct * 6).toFixed(1);
    const whiteArea = `${line} L ${lastX},100 L 0,100 Z`;
    const blackArea = `${line} L ${lastX},0 L 0,0 Z`;
    return { linePath: line, whiteAreaPath: whiteArea, blackAreaPath: blackArea };
  }, [points]);

  const plyFromClientX = (clientX: number): number => {
    const el = containerRef.current;
    if (!el || moves.length === 0) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(ratio * moves.length);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (moves.length === 0) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const ply = plyFromClientX(e.clientX);
    setHoverPly(ply);
    onSelectPly(ply);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (moves.length === 0) return;
    const ply = plyFromClientX(e.clientX);
    setHoverPly(ply);
    if (draggingRef.current) {
      onSelectPly(ply);
    }
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const activePoint = points[Math.max(0, Math.min(points.length - 1, currentPly))];
  const hoveredPoint =
    hoverPly !== null ? points[Math.max(0, Math.min(points.length - 1, hoverPly))] : null;

  return (
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-2.5 space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)] px-0.5">
        <span className="font-medium">Evaluation Advantage</span>
        <span className="font-mono tabular-nums">
          {hoveredPoint ? (
            <>
              <span className="text-[var(--fg)] font-semibold">{hoveredPoint.label}</span>
              {' · '}
              <span>{hoveredPoint.evalStr}</span>
              {hoveredPoint.classification && (
                <>
                  {' · '}
                  <span style={{ color: CLASSIFICATION_META[hoveredPoint.classification].color }}>
                    {CLASSIFICATION_META[hoveredPoint.classification].label}
                  </span>
                </>
              )}
            </>
          ) : (
            <span>Click or drag chart to jump</span>
          )}
        </span>
      </div>

      <div
        ref={containerRef}
        role="slider"
        tabIndex={0}
        aria-label="Game evaluation timeline"
        aria-valuemin={0}
        aria-valuemax={moves.length}
        aria-valuenow={currentPly}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onSelectPly(Math.max(0, currentPly - 1));
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            onSelectPly(Math.min(moves.length, currentPly + 1));
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          draggingRef.current = false;
          setHoverPly(null);
        }}
        className="relative w-full h-24 sm:h-28 rounded-lg overflow-hidden border border-[var(--border)] bg-[#1f2420] cursor-pointer select-none touch-none"
      >
        <svg viewBox="0 0 600 100" preserveAspectRatio="none" className="w-full h-full block">
          <path d={blackAreaPath} fill="#1f2320" />
          <path d={whiteAreaPath} fill="#e8ece6" fillOpacity="0.9" />
          <line
            x1="0"
            y1="50"
            x2="600"
            y2="50"
            stroke="#64748b"
            strokeWidth="1"
            strokeDasharray="4 4"
            strokeOpacity="0.6"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={linePath}
            fill="none"
            stroke="#5c7a42"
            strokeWidth="1.8"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {/* Notable move dots */}
        {points.slice(1).map((p) => {
          const color = p.classification ? MARKER_COLORS[p.classification] : undefined;
          if (!color) return null;
          return (
            <span
              key={p.ply}
              className="pointer-events-none absolute w-2 h-2 rounded-full border border-neutral-950/75"
              style={{
                backgroundColor: color,
                left: `${p.xPct}%`,
                top: `${p.yPct}%`,
                transform: 'translate(-50%, -50%)',
              }}
            />
          );
        })}

        {/* Active ply indicator line + ring */}
        {activePoint && (
          <>
            <span
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--accent-bright)] shadow-sm"
              style={{ left: `${activePoint.xPct}%` }}
            />
            <span
              className="pointer-events-none absolute w-3 h-3 rounded-full bg-[var(--accent-bright)] border-2 border-neutral-950 shadow"
              style={{
                left: `${activePoint.xPct}%`,
                top: `${activePoint.yPct}%`,
                transform: 'translate(-50%, -50%)',
              }}
            />
          </>
        )}

        {/* Hover preview line */}
        {hoveredPoint && hoveredPoint.ply !== currentPly && (
          <span
            className="pointer-events-none absolute top-0 bottom-0 w-px bg-sky-400/70"
            style={{ left: `${hoveredPoint.xPct}%` }}
          />
        )}
      </div>
    </div>
  );
}
