import { beforeEach, describe, expect, it } from 'vitest';
import { formatRelativeDate } from '../src/core/formatters';
import { parseRoutinesText } from '../src/core/parsers';
import {
  buildRoutineRecencyMap,
  clearHistory,
  deleteHistoryEntry,
  exportHistoryToCsv,
  importTimerStampsToHistory,
  loadHistory,
  recordHistoryEntry,
} from '../src/storage/historyStore';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('historyStore', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('records, persists, deletes, clears, and exports workout history', () => {
    const t1 = Date.UTC(2026, 11, 5, 10, 0);
    const t2 = Date.UTC(2026, 11, 8, 9, 0);

    let hist = loadHistory();
    expect(hist).toHaveLength(0);

    hist = recordHistoryEntry(hist, {
      routineId: 'r1',
      routineName: 'Sweet Spot 3x8',
      startedAt: t1 - 2_400_000,
      finishedAt: t1,
      durationMs: 2_400_000,
      totalDurationMs: 2_400_000,
      completed: true,
      difficultyFactor: 0.96,
      viaCast: false,
    });

    hist = recordHistoryEntry(hist, {
      routineId: 'r2',
      routineName: 'VO2 Max 4x3',
      startedAt: t2 - 1_800_000,
      finishedAt: t2,
      durationMs: 1_800_000,
      totalDurationMs: 1_800_000,
      completed: true,
      difficultyFactor: 1.12,
      viaCast: true,
    });

    // Reloaded newest-first
    const reloaded = loadHistory();
    expect(reloaded).toHaveLength(2);
    expect(reloaded[0].routineName).toBe('VO2 Max 4x3');
    expect(reloaded[1].routineName).toBe('Sweet Spot 3x8');

    const csv = exportHistoryToCsv(reloaded);
    expect(csv).toContain('VO2 Max 4x3');
    expect(csv).toContain(',Yes');

    hist = deleteHistoryEntry(reloaded, reloaded[0].id);
    expect(loadHistory()).toHaveLength(1);

    clearHistory();
    expect(loadHistory()).toHaveLength(0);
  });

  it('imports Timer Machine Android timerStamps without duplicates and computes recency map', () => {
    const androidJson = JSON.stringify({
      timers: [
        {
          id: 11,
          name: 'Hill Climb',
          loop: 1,
          steps: [{ step_type: 'step', label: '100% Seated', length: 600_000 }],
        },
        {
          id: 12,
          name: 'Easy Spin',
          loop: 1,
          steps: [{ step_type: 'step', label: '70% Seated', length: 600_000 }],
        },
      ],
      timerStamps: [
        { id: 1, timerId: 11, start: 1_700_000_000_000, date: 1_700_000_600_000 },
        { id: 2, timerId: 11, start: 1_700_100_000_000, date: 1_700_100_600_000 },
      ],
    });

    const parsed = parseRoutinesText(androidJson);
    expect(parsed.timerStamps).toHaveLength(2);

    const first = importTimerStampsToHistory(
      [],
      parsed.timerStamps!,
      parsed.routines,
    );
    expect(first.addedCount).toBe(2);

    // Re-importing the exact same backup deduplicates cleanly
    const second = importTimerStampsToHistory(
      first.history,
      parsed.timerStamps!,
      parsed.routines,
    );
    expect(second.addedCount).toBe(0);

    const recency = buildRoutineRecencyMap(second.history, parsed.routines);
    const climb = parsed.routines.find((r) => r.name === 'Hill Climb')!;
    const spin = parsed.routines.find((r) => r.name === 'Easy Spin')!;
    expect(recency.get(climb.id)).toEqual({
      lastRiddenAt: 1_700_100_600_000,
      count: 2,
    });
    expect(recency.get(spin.id)).toBeUndefined();
  });

  it('formats relative dates cleanly', () => {
    const now = new Date(2026, 11, 8, 12, 0, 0).getTime();
    expect(formatRelativeDate(now - 20_000, now)).toBe('Just now');
    expect(formatRelativeDate(now - 15 * 60_000, now)).toBe('15m ago');
    expect(formatRelativeDate(now - 3 * 3_600_000, now)).toBe('Today');
    expect(formatRelativeDate(now - 26 * 3_600_000, now)).toBe('Yesterday');
    expect(formatRelativeDate(now - 4 * 86_400_000, now)).toBe('4d ago');
  });
});
