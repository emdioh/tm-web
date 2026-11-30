import { beforeEach, describe, expect, it } from 'vitest';
import { parseRoutinesText } from '../src/core/parsers';
import {
  clearLibrary,
  deleteRoutineFromLibrary,
  loadLibrary,
  mergeIntoLibrary,
} from '../src/storage/libraryStore';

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

describe('libraryStore localStorage persistence', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it('persists imported routines across reloads', () => {
    const initial = loadLibrary();
    expect(initial.routines.length).toBeGreaterThan(0);

    const incoming = parseRoutinesText(`
name: Custom Hill Climb
folder: Climbs
steps:
  - 5m Warm-up 55%
  - 10m 100% @75RPM Standing
`);
    const merged = mergeIntoLibrary(initial, incoming, 'replace_matching');
    expect(merged.saved.ok).toBe(true);
    expect(merged.addedCount).toBe(1);

    // Simulate page reload by calling loadLibrary() fresh
    const reloaded = loadLibrary();
    const found = reloaded.routines.find((r) => r.name === 'Custom Hill Climb');
    expect(found).toBeDefined();
    const folder = reloaded.folders.find((f) => f.id === found?.folderId);
    expect(folder?.name).toBe('Climbs');

    // Re-importing same routine updates in place rather than duplicating
    const updated = mergeIntoLibrary(reloaded, incoming, 'replace_matching');
    expect(updated.addedCount).toBe(0);
    expect(updated.updatedCount).toBe(1);
    expect(loadLibrary().routines.length).toBe(reloaded.routines.length);

    // Deleting persists across reload
    deleteRoutineFromLibrary(updated.library, found!.id);
    expect(
      loadLibrary().routines.find((r) => r.name === 'Custom Hill Climb'),
    ).toBeUndefined();

    // Clearing persists as empty rather than re-seeding starters
    clearLibrary();
    expect(loadLibrary().routines).toHaveLength(0);
  });
});
