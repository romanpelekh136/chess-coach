import { Chess } from 'chess.js';
import type { EngineLine, MoveComparison, PositionEval } from '../types';
import { classifyMove, formatEval, verdictFromCpLoss } from './accuracy';
import { sideToMove, uciToSanList } from './fen';

interface PendingSearch {
  fen: string;
  depth: number;
  multipv: number;
  side: 'w' | 'b';
  linesByRank: Map<number, EngineLine>;
  resolve: (value: PositionEval) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  onProgress?: (evalResult: PositionEval) => void;
  searchMoves?: string[];
}

interface Manifest {
  workerUrl: string;
  wasmUrl: string;
  engineFile: string;
}

const INFO_RE = /info depth (\d+).*?(?:multipv (\d+).*?)?score (cp|mate) (-?\d+).*? pv (.+)$/;

/**
 * Serialized browser-side Stockfish WASM Web Worker wrapper.
 * Uses the lite single-threaded build so it runs on every modern browser
 * without SharedArrayBuffer / COOP-COEP headers.
 */
export class StockfishClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Array<() => Promise<void>> = [];
  private running = false;
  private active: PendingSearch | null = null;
  private readyWaiters: Array<() => void> = [];
  private cache = new Map<string, PositionEval>();

  async ensureReady(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      const resp = await fetch('/stockfish/manifest.json');
      if (!resp.ok) {
        throw new Error('Could not load engine manifest (/stockfish/manifest.json).');
      }
      const manifest = (await resp.json()) as Manifest;
      const worker = new Worker(manifest.workerUrl);
      this.worker = worker;

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Engine initialization timed out.')), 20_000);
        let sawUciOk = false;

        worker.onerror = (ev) => {
          clearTimeout(timeout);
          reject(new Error(ev.message || 'Stockfish worker failed to start.'));
        };

        worker.onmessage = (ev) => {
          const line = String(ev.data || '').trim();
          if (!line) return;
          if (!sawUciOk && line === 'uciok') {
            sawUciOk = true;
            worker.postMessage('setoption name Hash value 32');
            worker.postMessage('isready');
            return;
          }
          if (line === 'readyok') {
            clearTimeout(timeout);
            const waiters = this.readyWaiters.splice(0);
            waiters.forEach((w) => w());
            resolve();
            return;
          }
          this.handleEngineLine(line);
        };

        worker.postMessage('uci');
      });
    })();

    this.readyPromise.catch(() => {
      this.readyPromise = null;
    });
    return this.readyPromise;
  }

  private handleEngineLine(line: string): void {
    const job = this.active;
    if (!job) return;

    if (line.startsWith('info ')) {
      const m = line.match(INFO_RE);
      if (!m) return;
      const depth = Number.parseInt(m[1], 10);
      const rank = m[2] ? Number.parseInt(m[2], 10) : 1;
      const scoreType = m[3];
      const rawScore = Number.parseInt(m[4], 10);
      const pvUci = m[5].trim().split(/\s+/).slice(0, 10);

      const sign = job.side === 'w' ? 1 : -1;
      let evalCp = 0;
      let mateIn: number | null = null;
      if (scoreType === 'mate') {
        mateIn = rawScore * sign;
        evalCp = mateIn > 0 ? 10000 - Math.min(900, Math.abs(mateIn) * 10) : -10000 + Math.min(900, Math.abs(mateIn) * 10);
      } else {
        evalCp = rawScore * sign;
      }

      const pvSan = uciToSanList(job.fen, pvUci, 8);
      job.linesByRank.set(rank, {
        rank,
        depth,
        evalCp,
        mateIn,
        evalStr: formatEval(evalCp, mateIn),
        bestUci: pvUci[0] || '',
        bestSan: pvSan[0] || pvUci[0] || '',
        pvUci,
        pvSan,
      });

      if (job.onProgress && rank === 1 && depth >= 6) {
        job.onProgress(this.buildResult(job));
      }
      return;
    }

    if (line.startsWith('bestmove')) {
      clearTimeout(job.timer);
      const result = this.buildResult(job);
      this.active = null;
      if (job.multipv >= 1 && !job.searchMoves?.length && result.lines.length > 0) {
        const key = `${job.fen}|d${job.depth}|m${job.multipv}`;
        if (this.cache.size >= 1000 && !this.cache.has(key)) {
          const first = this.cache.keys().next().value;
          if (first) this.cache.delete(first);
        }
        this.cache.set(key, result);
      }
      job.resolve(result);
    }
  }

  private buildResult(job: PendingSearch): PositionEval {
    const lines = Array.from(job.linesByRank.values()).sort((a, b) => a.rank - b.rank);
    const top = lines[0];
    return {
      fen: job.fen,
      depth: top?.depth ?? 0,
      evalCp: top?.evalCp ?? 0,
      mateIn: top?.mateIn ?? null,
      evalStr: top ? formatEval(top.evalCp, top.mateIn) : '+0.0',
      lines,
    };
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(async () => {
        try {
          resolve(await task());
        } catch (err) {
          reject(err);
        }
      });
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) await next();
    }
    this.running = false;
  }

  stop(): void {
    if (this.worker && this.active) {
      this.worker.postMessage('stop');
    }
  }

  clearQueue(): void {
    this.queue = [];
    this.stop();
  }

  async analyze(
    fen: string,
    options: {
      depth?: number;
      multipv?: number;
      searchMoves?: string[];
      timeoutMs?: number;
      onProgress?: (res: PositionEval) => void;
    } = {}
  ): Promise<PositionEval> {
    const depth = options.depth ?? 12;
    const multipv = options.multipv ?? 3;
    const searchMoves = options.searchMoves;
    const cacheKey = `${fen}|d${depth}|m${multipv}`;

    if (!searchMoves?.length && this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }

    // Handle terminal positions cleanly without asking Stockfish
    const chess = new Chess(fen);
    if (chess.isGameOver()) {
      const side = sideToMove(fen);
      let evalCp = 0;
      let mateIn: number | null = null;
      if (chess.isCheckmate()) {
        mateIn = side === 'w' ? -0 : 0;
        evalCp = side === 'w' ? -10000 : 10000;
      }
      return {
        fen,
        depth: 0,
        evalCp,
        mateIn,
        evalStr: chess.isCheckmate() ? (side === 'w' ? '-M0' : '+M0') : '0.0',
        lines: [],
      };
    }

    const legalCount = chess.moves().length;
    const effectiveMpv = Math.min(multipv, Math.max(1, searchMoves?.length || legalCount));

    return this.enqueue(async () => {
      await this.ensureReady();
      if (!searchMoves?.length && this.cache.has(cacheKey)) {
        return this.cache.get(cacheKey)!;
      }
      const worker = this.worker!;
      const side = sideToMove(fen);

      return new Promise<PositionEval>((resolve, reject) => {
        const timeoutMs = options.timeoutMs ?? 20_000;
        const timer = setTimeout(() => {
          worker.postMessage('stop');
          if (this.active) {
            const partial = this.buildResult(this.active);
            this.active = null;
            resolve(partial);
          }
        }, timeoutMs);

        this.active = {
          fen,
          depth,
          multipv: effectiveMpv,
          side,
          linesByRank: new Map(),
          resolve,
          reject,
          timer,
          onProgress: options.onProgress,
          searchMoves,
        };

        worker.postMessage(`setoption name MultiPV value ${effectiveMpv}`);
        worker.postMessage(`position fen ${fen}`);
        const sm = searchMoves?.length ? ` searchmoves ${searchMoves.join(' ')}` : '';
        worker.postMessage(`go depth ${depth}${sm}`);
      });
    });
  }

  async compareMove(fenBefore: string, playedUci: string, depth = 13): Promise<MoveComparison> {
    const chess = new Chess(fenBefore);
    const moverColor = sideToMove(fenBefore);
    const from = playedUci.slice(0, 2);
    const to = playedUci.slice(2, 4);
    const promotion = playedUci.length >= 5 ? playedUci[4] : undefined;
    const moveObj = chess.move({ from, to, promotion });
    if (!moveObj) {
      throw new Error(`Illegal move: ${playedUci}`);
    }
    const fenAfter = chess.fen();

    const beforeEval = await this.analyze(fenBefore, { depth, multipv: 3 });
    const afterEval = await this.analyze(fenAfter, { depth, multipv: 1 });

    const bestLine = beforeEval.lines[0];
    const secondLine = beforeEval.lines[1];
    const oppLine = afterEval.lines[0];

    const bestUci = bestLine?.bestUci || playedUci;
    const bestSan = bestLine?.bestSan || moveObj.san;

    const cls = classifyMove({
      beforeWhiteCp: beforeEval.evalCp,
      afterWhiteCp: afterEval.evalCp,
      playedUci,
      bestUci,
      secondBestWhiteCp: secondLine?.evalCp,
      moverColor,
    });

    return {
      fenBefore,
      fenAfter,
      playedUci,
      playedSan: moveObj.san,
      bestUci,
      bestSan,
      bestEvalStr: bestLine ? bestLine.evalStr : beforeEval.evalStr,
      playedEvalStr: afterEval.evalStr,
      evalBeforeCp: beforeEval.evalCp,
      evalAfterCp: afterEval.evalCp,
      cpLoss: cls.cpLoss,
      winDiff: cls.winDiff,
      classification: cls.classification,
      verdict: verdictFromCpLoss(cls.cpLoss),
      bestLineSan: bestLine?.pvSan || [],
      bestLineUci: bestLine?.pvUci || [],
      oppThreatUci: oppLine?.bestUci || null,
      oppThreatSan: oppLine?.bestSan || null,
      refutationLineSan: oppLine?.pvSan || [],
      refutationLineUci: oppLine?.pvUci || [],
      topLines: beforeEval.lines,
    };
  }

  terminate(): void {
    this.clearQueue();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.readyPromise = null;
    }
  }
}

let sharedEngine: StockfishClient | null = null;
export function getSharedEngine(): StockfishClient {
  if (!sharedEngine) {
    sharedEngine = new StockfishClient();
  }
  return sharedEngine;
}
