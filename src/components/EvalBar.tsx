import { formatEval } from '../engine/accuracy';

interface EvalBarProps {
  evalCp: number;
  mateIn: number | null;
  orientation: 'white' | 'black';
}

export function EvalBar({ evalCp, mateIn, orientation }: EvalBarProps) {
  const whiteMate = mateIn !== null && (mateIn > 0 || (mateIn === 0 && evalCp >= 0));
  let whiteShare = 50;
  if (mateIn !== null) {
    whiteShare = whiteMate ? 100 : 0;
  } else {
    const clamped = Math.max(-1000, Math.min(1000, evalCp));
    whiteShare = 50 + 50 * Math.tanh(clamped / 400);
  }

  const label = formatEval(evalCp, mateIn);
  const whiteTop = orientation === 'black';
  const whitePercent = Math.max(4, Math.min(96, whiteShare));
  const whiteWinning = mateIn !== null ? whiteMate : evalCp >= 0;

  return (
    <div
      className="relative w-6 sm:w-7 self-stretch rounded-md overflow-hidden border border-[var(--border)] bg-[#222624] shrink-0 flex flex-col select-none"
      title={`Engine evaluation: ${label}`}
    >
      <div
        className="w-full transition-all duration-300 ease-out"
        style={{
          height: `${whiteTop ? whitePercent : 100 - whitePercent}%`,
          backgroundColor: whiteTop ? '#f2f3ef' : '#262926',
        }}
      />
      <div
        className="w-full flex-1 transition-all duration-300 ease-out"
        style={{
          backgroundColor: whiteTop ? '#262926' : '#f2f3ef',
        }}
      />
      <span
        className={`absolute left-0 right-0 text-center text-[10px] font-mono font-bold tabular-nums px-0.5 ${
          whiteWinning
            ? whiteTop
              ? 'top-1 text-neutral-900'
              : 'bottom-1 text-neutral-900'
            : whiteTop
              ? 'bottom-1 text-neutral-100'
              : 'top-1 text-neutral-100'
        }`}
      >
        {label.replace('+', '')}
      </span>
    </div>
  );
}
