import { generateId } from '../core/parsers';
import { calculateTimerSummary } from '../core/summaryCalculator';
import type {
  HistoryEntry,
  ImportedTimerStamp,
  TimerRoutine,
} from '../core/types';

const HISTORY_STORAGE_KEY = 'tm_web_history_v1';
const MAX_HISTORY_ENTRIES = 500;

export interface RoutineHistoryStats {
  lastRiddenAt: number;
  count: number;
}

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as HistoryEntry[])
      .filter(
        (e) =>
          e &&
          typeof e.id === 'string' &&
          typeof e.routineName === 'string' &&
          typeof e.finishedAt === 'number',
      )
      .sort((a, b) => b.finishedAt - a.finishedAt);
  } catch {
    return [];
  }
}

export function saveHistory(entries: HistoryEntry[]): boolean {
  try {
    const sorted = [...entries]
      .sort((a, b) => b.finishedAt - a.finishedAt)
      .slice(0, MAX_HISTORY_ENTRIES);
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(sorted));
    return true;
  } catch {
    return false;
  }
}

export function recordHistoryEntry(
  current: HistoryEntry[],
  entry: Omit<HistoryEntry, 'id'>,
): HistoryEntry[] {
  const full: HistoryEntry = {
    ...entry,
    id: generateId('hist'),
  };
  const next = [full, ...current]
    .sort((a, b) => b.finishedAt - a.finishedAt)
    .slice(0, MAX_HISTORY_ENTRIES);
  saveHistory(next);
  return next;
}

export function deleteHistoryEntry(
  current: HistoryEntry[],
  entryId: string,
): HistoryEntry[] {
  const next = current.filter((e) => e.id !== entryId);
  saveHistory(next);
  return next;
}

export function clearHistory(): HistoryEntry[] {
  saveHistory([]);
  return [];
}

/**
 * Merges imported Timer Machine Android `timerStamps` into local history,
 * deduplicating by (routineName, finishedAt) so re-importing backups won't create duplicates.
 */
export function importTimerStampsToHistory(
  current: HistoryEntry[],
  stamps: ImportedTimerStamp[],
  importedRoutines: TimerRoutine[],
): { history: HistoryEntry[]; addedCount: number } {
  if (stamps.length === 0) return { history: current, addedCount: 0 };

  const byLegacyId = new Map<number, TimerRoutine>();
  for (const r of importedRoutines) {
    if (r.legacyId !== undefined) {
      byLegacyId.set(r.legacyId, r);
    }
  }

  const seen = new Set(
    current.map((e) => `${e.routineName.toLowerCase()}::${e.finishedAt}`),
  );

  const additions: HistoryEntry[] = [];
  for (const stamp of stamps) {
    const routine = byLegacyId.get(stamp.legacyTimerId);
    if (!routine) continue;
    const key = `${routine.name.toLowerCase()}::${stamp.finishedAt}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const summary = calculateTimerSummary(routine);
    const rawDuration =
      stamp.finishedAt > stamp.startedAt
        ? stamp.finishedAt - stamp.startedAt
        : summary.totalDuration;

    additions.push({
      id: generateId('hist'),
      routineId: routine.id,
      routineName: routine.name,
      startedAt: stamp.startedAt,
      finishedAt: stamp.finishedAt,
      durationMs: rawDuration,
      totalDurationMs: summary.totalDuration,
      completed: true,
      difficultyFactor: summary.difficultyFactor,
      viaCast: false,
    });
  }

  if (additions.length === 0) {
    return { history: current, addedCount: 0 };
  }

  const next = [...additions, ...current]
    .sort((a, b) => b.finishedAt - a.finishedAt)
    .slice(0, MAX_HISTORY_ENTRIES);
  saveHistory(next);
  return { history: next, addedCount: additions.length };
}

/**
 * Builds lookup maps for last-ridden timestamp & ride count by routineId AND by lowercase routineName
 * (so renamed/re-imported routines still preserve recency cleanly).
 */
export function buildRoutineRecencyMap(
  history: HistoryEntry[],
  routines: TimerRoutine[],
): Map<string, RoutineHistoryStats> {
  const byId = new Map<string, RoutineHistoryStats>();
  const byName = new Map<string, RoutineHistoryStats>();

  for (const entry of history) {
    const prevId = byId.get(entry.routineId);
    if (!prevId) {
      byId.set(entry.routineId, { lastRiddenAt: entry.finishedAt, count: 1 });
    } else {
      prevId.lastRiddenAt = Math.max(prevId.lastRiddenAt, entry.finishedAt);
      prevId.count += 1;
    }

    const nameKey = entry.routineName.trim().toLowerCase();
    if (nameKey) {
      const prevName = byName.get(nameKey);
      if (!prevName) {
        byName.set(nameKey, { lastRiddenAt: entry.finishedAt, count: 1 });
      } else {
        prevName.lastRiddenAt = Math.max(prevName.lastRiddenAt, entry.finishedAt);
        prevName.count += 1;
      }
    }
  }

  const result = new Map<string, RoutineHistoryStats>();
  for (const r of routines) {
    const direct = byId.get(r.id);
    const named = byName.get(r.name.trim().toLowerCase());
    if (direct && named) {
      result.set(r.id, {
        lastRiddenAt: Math.max(direct.lastRiddenAt, named.lastRiddenAt),
        count: Math.max(direct.count, named.count),
      });
    } else if (direct) {
      result.set(r.id, direct);
    } else if (named) {
      result.set(r.id, named);
    }
  }
  return result;
}

export function exportHistoryToCsv(entries: HistoryEntry[]): string {
  const header = 'Date,Routine,Duration (min),Status,Difficulty,Cast';
  const rows = entries.map((e) => {
    const date = new Date(e.finishedAt).toISOString();
    const name = `"${e.routineName.replace(/"/g, '""')}"`;
    const mins = (e.durationMs / 60_000).toFixed(1);
    const status = e.completed ? 'Completed' : 'Partial';
    const diff = e.difficultyFactor > 0 ? e.difficultyFactor.toFixed(2) : '';
    const cast = e.viaCast ? 'Yes' : 'No';
    return [date, name, mins, status, diff, cast].join(',');
  });
  return [header, ...rows].join('\n');
}
