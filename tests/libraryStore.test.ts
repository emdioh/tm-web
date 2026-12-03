import { beforeEach, describe, expect, it } from 'vitest';
import { parseRoutinesText } from '../src/core/parsers';
import {
  clearLibrary,
  deleteRoutineFromLibrary,
  loadLibrary,
  mergeIntoLibrary,
  renameRoutineInLibrary,
  updateRoutineInLibrary,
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

    // Renaming and moving folders persists across reload
    const renamed = renameRoutineInLibrary(
      updated.library,
      found!.id,
      'Alpe du Zwift Sim',
      'Favorites',
    );
    expect(renamed.saved.ok).toBe(true);
    const afterRename = loadLibrary();
    const moved = afterRename.routines.find((r) => r.id === found!.id);
    expect(moved?.name).toBe('Alpe du Zwift Sim');
    expect(
      afterRename.folders.find((f) => f.id === moved?.folderId)?.name,
    ).toBe('Favorites');

    // Full in-place update (steps + name + folder) persists across reload
    const editedSteps = parseRoutinesText(`
name: Alpe du Zwift v2
steps:
  - 3m Warm-up 50%
  - 12m 100% @80RPM Seated
`).routines[0];
    const updatedInPlace = updateRoutineInLibrary(
      afterRename,
      found!.id,
      editedSteps,
      'Climbs',
    );
    expect(updatedInPlace.saved.ok).toBe(true);
    const afterUpdate = loadLibrary();
    const reloadedEdited = afterUpdate.routines.find((r) => r.id === found!.id);
    expect(reloadedEdited?.name).toBe('Alpe du Zwift v2');
    expect(reloadedEdited?.steps).toHaveLength(2);
    expect(
      afterUpdate.folders.find((f) => f.id === reloadedEdited?.folderId)?.name,
    ).toBe('Climbs');

    // Deleting persists across reload
    deleteRoutineFromLibrary(updatedInPlace.library, found!.id);
    expect(
      loadLibrary().routines.find((r) => r.name === 'Alpe du Zwift v2'),
    ).toBeUndefined();

    // Clearing persists as empty rather than re-seeding starters
    clearLibrary();
    expect(loadLibrary().routines).toHaveLength(0);
  });
});
