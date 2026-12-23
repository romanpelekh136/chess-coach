import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { Chess } from 'chess.js';
import type { BoardArrow, BoardTheme, MoveClassification, SquareHighlight } from '../types';
import { CLASSIFICATION_META } from '../engine/accuracy';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function PieceSvg({ code }: { code: string }) {
  const isWhite = code === code.toUpperCase();
  const type = code.toUpperCase();
  const fill = isWhite ? '#ffffff' : '#1b1917';
  const stroke = '#1b1917';
  const detail = isWhite ? '#1b1917' : '#f1f5f9';
  const sw = isWhite ? 1.8 : 1.5;

  return (
    <svg viewBox="0 0 45 45" className="w-[90%] h-[90%] block pointer-events-none select-none" aria-hidden="true">
      {type === 'P' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22.5" cy="13" r="4.8" />
          <path d="M16.5 19.5 c1.5 -1.4 10.5 -1.4 12 0 c-2 3.5 -1.5 8 3 12.5 c1.2 1.2 1.5 2.4 1.5 4.2 H12 c0 -1.8 0.3 -3 1.5 -4.2 c4.5 -4.5 5 -9 3 -12.5 z" />
          <rect x="11" y="36.2" width="23" height="3.6" rx="1.5" />
          {!isWhite && <path d="M14.5 36.2 H30.5" stroke={detail} strokeWidth="1.2" fill="none" />}
        </g>
      )}
      {type === 'R' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 17 V9.5 h4.5 v3.5 h4 V9.5 h4 v3.5 h4 V9.5 h4.5 V17 Z" />
          <path d="M12 17 l3 2.5 h15 l3 -2.5 Z" />
          <rect x="15" y="19.5" width="15" height="14" />
          <path d="M13.5 36 l1.5 -2.5 h15 l1.5 2.5 Z" />
          <rect x="11" y="36" width="23" height="3.8" rx="1" />
          {!isWhite && (
            <path d="M13 17 H32 M15.5 19.5 H29.5 M15.5 33.5 H29.5 M13.5 36 H31.5" stroke={detail} strokeWidth="1.2" fill="none" />
          )}
        </g>
      )}
      {type === 'N' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M14.5 36 C15 29 19 25 21 23 C18 24 15.5 25.5 13 24.5 C11 23.8 10.5 21.5 11.5 19.5 C13 16.5 16.5 13.5 19.5 11.5 L20 7.5 L24 10 C28.5 10.5 32.5 13.5 34 19 C35.5 24.5 34.5 31 32 36 Z" />
          <rect x="11" y="36" width="23" height="3.8" rx="1.2" />
          <circle cx="18.2" cy="16" r="1.4" fill={detail} stroke="none" />
          {!isWhite && (
            <path d="M25.5 12.8 C29.8 15 31.8 20.5 30.8 30 M14 36 H31" stroke={detail} strokeWidth="1.3" fill="none" />
          )}
        </g>
      )}
      {type === 'B' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="22.5" cy="9.2" r="2.6" />
          <path d="M16 33 C13 28 13.5 20.5 22.5 12.2 C31.5 20.5 32 28 29 33 Z" />
          <path d="M14 36 C16 33.5 29 33.5 31 36 Z" />
          <rect x="11" y="36" width="23" height="3.8" rx="1.2" />
          <path d="M22.5 19 V26 M19 22.5 H26" stroke={detail} strokeWidth="1.8" fill="none" />
          {!isWhite && <path d="M16 33 H29 M14 36 H31" stroke={detail} strokeWidth="1.2" fill="none" />}
        </g>
      )}
      {type === 'Q' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="8" cy="13.5" r="2.2" />
          <circle cx="14.5" cy="10" r="2.2" />
          <circle cx="22.5" cy="8.5" r="2.2" />
          <circle cx="30.5" cy="10" r="2.2" />
          <circle cx="37" cy="13.5" r="2.2" />
          <path d="M11.5 35.8 L8.5 15.2 L15 24 L15 12.2 L20 23.5 L22.5 10.7 L25 23.5 L30 12.2 L30 24 L36.5 15.2 L33.5 35.8 Z" />
          <rect x="11" y="35.8" width="23" height="4" rx="1.2" />
          {!isWhite && <path d="M13 33.2 Q22.5 31.2 32 33.2 M13 36 H32" stroke={detail} strokeWidth="1.2" fill="none" />}
        </g>
      )}
      {type === 'K' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 12.5 V5.5 M19 8.5 H26" stroke={stroke} strokeWidth="2.4" fill="none" />
          <path d="M13 35.8 C9.5 28.5 8 20.5 12 16.5 C15 13.5 20.5 15.5 22.5 21 C24.5 15.5 30 13.5 33 16.5 C37 20.5 35.5 28.5 32 35.8 Z" />
          <path d="M22.5 24.5 C22.5 24.5 26 17.8 24.8 14.8 C24.1 13.3 20.9 13.3 20.2 14.8 C19 17.8 22.5 24.5 22.5 24.5 Z" />
          <rect x="11.5" y="35.8" width="22" height="4" rx="1.2" />
          {!isWhite && (
            <path d="M14 33 Q22.5 30.8 31 33 M13.5 36 H31.5 M22.5 21 V32" stroke={detail} strokeWidth="1.2" fill="none" />
          )}
        </g>
      )}
    </svg>
  );
}

const ARROW_RGBA: Record<string, string> = {
  green: 'rgba(22, 163, 74, 0.86)',
  orange: 'rgba(234, 88, 12, 0.86)',
  red: 'rgba(220, 38, 38, 0.86)',
  blue: 'rgba(37, 99, 235, 0.82)',
};

const HIGHLIGHT_RGBA: Record<string, string> = {
  green: 'rgba(34, 197, 94, 0.36)',
  orange: 'rgba(249, 115, 22, 0.38)',
  red: 'rgba(239, 68, 68, 0.40)',
  blue: 'rgba(59, 130, 246, 0.34)',
};

export interface ChessBoardProps {
  fen: string;
  orientation: 'white' | 'black';
  theme?: BoardTheme;
  interactive?: boolean;
  allowColor?: 'white' | 'black' | 'both' | 'none';
  lastMove?: { from: string; to: string } | null;
  arrows?: BoardArrow[];
  highlights?: SquareHighlight[];
  badge?: { square: string; classification: MoveClassification } | null;
  onMove?: (move: { from: string; to: string; promotion?: string; uci: string; san: string }) => void;
}

export function ChessBoard({
  fen,
  orientation,
  theme = 'green',
  interactive = true,
  allowColor = 'both',
  lastMove = null,
  arrows = [],
  highlights = [],
  badge = null,
  onMove,
}: ChessBoardProps) {
  const flipped = orientation === 'black';
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [selectedSq, setSelectedSq] = useState<string | null>(null);
  const [dragState, setDragState] = useState<{
    fromSq: string;
    piece: string;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: string; to: string; color: 'w' | 'b' } | null>(null);

  const { boardMap, legalMovesByFrom, checkKingSq, turn } = useMemo(() => {
    const chess = new Chess(fen);
    const map: Record<string, string> = {};
    const grid = chess.board();
    let kingSq: string | null = null;
    const isCheck = chess.inCheck();
    const curTurn = chess.turn();

    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const piece = grid[r][f];
        if (!piece) continue;
        const sq = `${FILES[f]}${8 - r}`;
        map[sq] = piece.color === 'w' ? piece.type.toUpperCase() : piece.type.toLowerCase();
        if (isCheck && piece.type === 'k' && piece.color === curTurn) {
          kingSq = sq;
        }
      }
    }

    const byFrom = new Map<string, Array<{ to: string; promotion?: string; san: string }>>();
    for (const m of chess.moves({ verbose: true })) {
      const list = byFrom.get(m.from) || [];
      list.push({ to: m.to, promotion: m.promotion, san: m.san });
      byFrom.set(m.from, list);
    }
    return { boardMap: map, legalMovesByFrom: byFrom, checkKingSq: kingSq, turn: curTurn };
  }, [fen]);

  const canDragPiece = (sq: string): boolean => {
    if (!interactive || !onMove || allowColor === 'none') return false;
    const piece = boardMap[sq];
    if (!piece) return false;
    const isWhite = piece === piece.toUpperCase();
    if (allowColor === 'white' && !isWhite) return false;
    if (allowColor === 'black' && isWhite) return false;
    if ((turn === 'w' && !isWhite) || (turn === 'b' && isWhite)) return false;
    return true;
  };

  const commitMove = (from: string, to: string) => {
    const moves = (legalMovesByFrom.get(from) || []).filter((m) => m.to === to);
    if (moves.length === 0) return false;
    const hasPromo = moves.some((m) => Boolean(m.promotion));
    if (hasPromo) {
      setPendingPromo({ from, to, color: turn });
      setSelectedSq(null);
      return true;
    }
    const chosen = moves[0];
    setSelectedSq(null);
    onMove?.({
      from,
      to,
      uci: `${from}${to}`,
      san: chosen.san,
    });
    return true;
  };

  const squareFromClientPoint = (clientX: number, clientY: number): string | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return null;
    }
    const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
    const fileIdx = flipped ? 7 - col : col;
    const rank = flipped ? row + 1 : 8 - row;
    return `${FILES[fileIdx]}${rank}`;
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>, sq: string) => {
    if (pendingPromo) return;
    if (selectedSq && selectedSq !== sq) {
      const moved = commitMove(selectedSq, sq);
      if (moved) return;
    }

    if (!canDragPiece(sq)) {
      setSelectedSq(null);
      return;
    }

    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedSq((prev) => (prev === sq ? sq : sq));
    setDragState({
      fromSq: sq,
      piece: boardMap[sq],
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      moved: false,
    });
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!dragState || !boardRef.current) return;
    const rect = boardRef.current.getBoundingClientRect();
    setDragState((prev) =>
      prev
        ? {
            ...prev,
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
            moved: true,
          }
        : null
    );
  };

  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!dragState) return;
    const targetSq = squareFromClientPoint(e.clientX, e.clientY);
    const fromSq = dragState.fromSq;
    const wasMoved = dragState.moved;
    setDragState(null);

    if (targetSq && targetSq !== fromSq && wasMoved) {
      commitMove(fromSq, targetSq);
    }
  };

  const sqToCoords = (sq: string) => {
    const f = sq.charCodeAt(0) - 97;
    const r = Number.parseInt(sq[1], 10) - 1;
    const col = flipped ? 7 - f : f;
    const row = flipped ? r : 7 - r;
    return { x: col * 100 + 50, y: row * 100 + 50, col, row };
  };

  const legalTargets = useMemo(() => {
    if (!selectedSq || !interactive || !canDragPiece(selectedSq)) return new Set<string>();
    return new Set((legalMovesByFrom.get(selectedSq) || []).map((m) => m.to));
  }, [selectedSq, interactive, legalMovesByFrom, allowColor, turn, boardMap]);

  const ranks = flipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  const files = flipped ? [...FILES].reverse() : FILES;

  return (
    <div className={`relative w-full aspect-square select-none touch-none board-theme-${theme}`}>
      <div
        ref={boardRef}
        className="relative grid grid-cols-8 grid-rows-8 w-full h-full rounded-lg overflow-hidden border border-[var(--border)] shadow-lg"
      >
        {ranks.map((rank, rIdx) =>
          files.map((file, cIdx) => {
            const sq = `${file}${rank}`;
            const fi = file.charCodeAt(0) - 97;
            const ri = rank - 1;
            const isLight = (fi + ri) % 2 === 1;
            const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
            const isSelected = selectedSq === sq;
            const isDraggingFrom = dragState?.moved && dragState.fromSq === sq;
            const isCheckSq = checkKingSq === sq;
            const piece = boardMap[sq];
            const isTarget = legalTargets.has(sq);

            const bg = isLast
              ? isLight
                ? 'var(--board-last-light)'
                : 'var(--board-last-dark)'
              : isLight
                ? 'var(--board-light)'
                : 'var(--board-dark)';

            const coordColor = isLight ? 'var(--board-dark)' : 'var(--board-light)';

            return (
              <button
                key={sq}
                type="button"
                data-sq={sq}
                onPointerDown={(e) => handlePointerDown(e, sq)}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                style={{ backgroundColor: bg }}
                className={`relative flex items-center justify-center p-0 m-0 border-0 outline-none ${
                  canDragPiece(sq) ? 'cursor-grab active:cursor-grabbing' : isTarget ? 'cursor-pointer' : 'cursor-default'
                }`}
              >
                {isSelected && (
                  <span className="absolute inset-0 ring-inset ring-4 ring-blue-500/75 pointer-events-none" />
                )}
                {isCheckSq && (
                  <span
                    className="absolute inset-0 pointer-events-none"
                    style={{
                      background:
                        'radial-gradient(circle, rgba(239,68,68,0.85) 0%, rgba(220,38,38,0.35) 60%, transparent 100%)',
                    }}
                  />
                )}
                {piece && !isDraggingFrom && <PieceSvg code={piece} />}
                {isTarget &&
                  (piece ? (
                    <span className="absolute inset-[6%] rounded-full border-[4px] border-slate-900/35 pointer-events-none" />
                  ) : (
                    <span className="w-[28%] h-[28%] rounded-full bg-slate-900/30 pointer-events-none" />
                  ))}
                {cIdx === 0 && (
                  <span
                    style={{ color: coordColor }}
                    className="absolute top-0.5 left-1 text-[10px] font-bold leading-none pointer-events-none"
                  >
                    {rank}
                  </span>
                )}
                {rIdx === 7 && (
                  <span
                    style={{ color: coordColor }}
                    className="absolute bottom-0.5 right-1 text-[10px] font-bold leading-none pointer-events-none"
                  >
                    {file}
                  </span>
                )}
              </button>
            );
          })
        )}

        {/* Highlights & SVG Arrows */}
        <svg viewBox="0 0 800 800" className="absolute inset-0 w-full h-full pointer-events-none z-10">
          {highlights.map((h, i) => {
            const { col, row } = sqToCoords(h.sq);
            return (
              <rect
                key={`hl-${i}`}
                x={col * 100}
                y={row * 100}
                width="100"
                height="100"
                fill={HIGHLIGHT_RGBA[h.color] || HIGHLIGHT_RGBA.orange}
              />
            );
          })}
          {arrows.map((a, i) => {
            if (!a.from || !a.to || a.from === a.to) return null;
            const p1 = sqToCoords(a.from);
            const p2 = sqToCoords(a.to);
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const len = Math.hypot(dx, dy);
            if (len < 1) return null;
            const ux = dx / len;
            const uy = dy / len;
            const sx = p1.x + ux * 18;
            const sy = p1.y + uy * 18;
            const ex = p2.x - ux * 10;
            const ey = p2.y - uy * 10;
            const bx = ex - ux * 30;
            const by = ey - uy * 30;
            const px = -uy;
            const py = ux;
            const pts = [
              [sx + px * 8.5, sy + py * 8.5],
              [bx + px * 8.5, by + py * 8.5],
              [bx + px * 21, by + py * 21],
              [ex, ey],
              [bx - px * 21, by - py * 21],
              [bx - px * 8.5, by - py * 8.5],
              [sx - px * 8.5, sy - py * 8.5],
            ]
              .map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`)
              .join(' ');
            return <polygon key={`ar-${i}`} points={pts} fill={ARROW_RGBA[a.color] || ARROW_RGBA.green} />;
          })}
        </svg>

        {/* Chess.com-style classification badge on destination square */}
        {badge && (() => {
          const { col, row } = sqToCoords(badge.square);
          const meta = CLASSIFICATION_META[badge.classification];
          return (
            <div
              className="absolute z-20 pointer-events-none flex items-center justify-center w-6 h-6 sm:w-7 sm:h-7 rounded-full font-extrabold text-[11px] sm:text-xs text-white shadow-md border-2 border-white/90"
              style={{
                backgroundColor: meta.bg,
                left: `calc(${(col + 1) * 12.5}% - 12px)`,
                top: `calc(${row * 12.5}% - 6px)`,
              }}
              title={meta.label}
            >
              {meta.symbol}
            </div>
          );
        })()}

        {/* Dragged ghost piece */}
        {dragState?.moved && (
          <div
            className="piece-dragging absolute w-[12.5%] h-[12.5%] flex items-center justify-center"
            style={{
              left: dragState.x,
              top: dragState.y,
              transform: 'translate(-50%, -50%)',
            }}
          >
            <PieceSvg code={dragState.piece} />
          </div>
        )}

        {/* Promotion picker overlay */}
        {pendingPromo && (
          <div className="absolute inset-0 bg-black/50 z-30 flex items-center justify-center">
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3 flex items-center gap-2 shadow-2xl">
              {(['q', 'r', 'b', 'n'] as const).map((promo) => {
                const code = pendingPromo.color === 'w' ? promo.toUpperCase() : promo;
                return (
                  <button
                    key={promo}
                    type="button"
                    onClick={() => {
                      const chess = new Chess(fen);
                      const m = chess.move({
                        from: pendingPromo.from,
                        to: pendingPromo.to,
                        promotion: promo,
                      });
                      const uci = `${pendingPromo.from}${pendingPromo.to}${promo}`;
                      setPendingPromo(null);
                      if (m) {
                        onMove?.({ from: pendingPromo.from, to: pendingPromo.to, promotion: promo, uci, san: m.san });
                      }
                    }}
                    className="w-12 h-12 rounded-lg bg-[var(--surface-2)] hover:bg-[var(--surface-hover)] border border-[var(--border)] flex items-center justify-center cursor-pointer"
                  >
                    <PieceSvg code={code} />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
