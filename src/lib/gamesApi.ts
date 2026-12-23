import type { ImportedGameSummary } from '../types';

export async function fetchChessComGames(
  username: string,
  limit = 15
): Promise<ImportedGameSummary[]> {
  const params = new URLSearchParams({ username: username.trim(), limit: String(limit) });
  const resp = await fetch(`/api/chesscom/games?${params.toString()}`);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || 'Could not load games from Chess.com.');
  }
  return Array.isArray(data.games) ? (data.games as ImportedGameSummary[]) : [];
}

export async function fetchLichessGames(
  username: string,
  limit = 15
): Promise<ImportedGameSummary[]> {
  const params = new URLSearchParams({ username: username.trim(), limit: String(limit) });
  const resp = await fetch(`/api/lichess/games?${params.toString()}`);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || 'Could not load games from Lichess.');
  }
  return Array.isArray(data.games) ? (data.games as ImportedGameSummary[]) : [];
}
