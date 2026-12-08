import { parseRoutinesText } from '../core/parsers';
import {
  DEFAULT_SETTINGS,
  FOLDER_DEFAULT,
  FOLDER_TRASH,
  type AppSettings,
  type Folder,
  type TimerRoutine,
} from '../core/types';

const LIBRARY_STORAGE_KEY = 'tm_web_library_v1';
const SETTINGS_STORAGE_KEY = 'tm_web_settings_v1';

export interface StoredLibrary {
  routines: TimerRoutine[];
  folders: Folder[];
  timerStamps?: import('../core/types').ImportedTimerStamp[];
}

export type ImportMode = 'merge' | 'replace_matching' | 'wipe';

export const STARTER_ROUTINES_YAML = `
routines:
  - name: Sweet Spot 3x8
    folder: Cycling
    defaults:
      countdown: 5
    steps:
      - 5m Warm-up 55% @85RPM Seated
      - repeat: 3
        name: Main Set @90RPM
        steps:
          - 6m 88-92% Seated | half
          - 2m 100% @75RPM Standing
          - 3m Recovery 50% @85RPM Seated | skip=last
      - 5m Cool-down 50% Seated

  - name: VO2 Max 4x3
    folder: Cycling
    defaults:
      countdown: 5
    start: 10s Get Ready | count=5
    steps:
      - 5m Warm-up 60% @90RPM Seated
      - repeat: 4
        name: VO2 Intervals
        steps:
          - 3m 115% @95RPM Seated | half
          - 3m Recovery 50% @85RPM Seated | skip=last
      - 5m Cool-down 45% Seated

  - name: Quick 10m Cadence Pyramid
    folder: Cycling
    defaults:
      countdown: 3
    steps:
      - 2m Warm-up 60% @85RPM Seated
      - repeat: 2
        name: Pyramid
        steps:
          - 1m 90% @90RPM Seated
          - 1m 100% @100RPM Seated
          - 30s Sprint 120% Standing
          - 30s Recovery 55% @80RPM Seated | skip=last
      - 2m Cool-down 50% Seated
`;

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function loadLibrary(): StoredLibrary {
  try {
    const raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredLibrary;
      if (Array.isArray(parsed.routines) && Array.isArray(parsed.folders)) {
        return parsed;
      }
    }
  } catch {
    // Fall through to starter routines
  }
  const starter = parseRoutinesText(STARTER_ROUTINES_YAML, 'starter');
  saveLibrary(starter);
  return starter;
}

export interface SaveResult {
  ok: boolean;
  error?: string;
}

export function saveLibrary(lib: StoredLibrary): SaveResult {
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(lib));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Could not persist routines to browser localStorage.',
    };
  }
}

export function isLocalStorageAvailable(): boolean {
  try {
    const probeKey = '__tm_web_probe__';
    localStorage.setItem(probeKey, '1');
    localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

export function clearLibrary(): { library: StoredLibrary; saved: SaveResult } {
  const empty: StoredLibrary = { routines: [], folders: [] };
  const saved = saveLibrary(empty);
  return { library: empty, saved };
}

export function mergeIntoLibrary(
  current: StoredLibrary,
  incoming: StoredLibrary,
  mode: ImportMode = 'replace_matching',
): {
  library: StoredLibrary;
  addedCount: number;
  updatedCount: number;
  saved: SaveResult;
} {
  const baseFolders: Folder[] =
    mode === 'wipe' ? [] : current.folders.map((f) => ({ ...f }));
  let baseRoutines: TimerRoutine[] =
    mode === 'wipe' ? [] : current.routines.map((r) => ({ ...r }));

  const folderIdMap = new Map<number, number>();
  folderIdMap.set(FOLDER_DEFAULT, FOLDER_DEFAULT);
  folderIdMap.set(FOLDER_TRASH, FOLDER_TRASH);

  let maxFolderId = baseFolders.reduce((m, f) => Math.max(m, f.id), 10);

  for (const inFolder of incoming.folders) {
    if (inFolder.id === FOLDER_DEFAULT || inFolder.id === FOLDER_TRASH) continue;
    const existing = baseFolders.find(
      (f) => f.name.toLowerCase() === inFolder.name.toLowerCase(),
    );
    if (existing) {
      folderIdMap.set(inFolder.id, existing.id);
    } else {
      maxFolderId += 1;
      const newFolder: Folder = { id: maxFolderId, name: inFolder.name };
      baseFolders.push(newFolder);
      folderIdMap.set(inFolder.id, newFolder.id);
    }
  }

  let addedCount = 0;
  let updatedCount = 0;
  const nowBase = Date.now();
  let stampOffset = 0;

  for (const r of incoming.routines) {
    const mappedFolderId = folderIdMap.get(r.folderId) ?? FOLDER_DEFAULT;
    const normalized: TimerRoutine = {
      ...r,
      folderId: mappedFolderId,
      createdAt: r.createdAt ?? nowBase + stampOffset++,
    };

    if (mode === 'replace_matching') {
      const idx = baseRoutines.findIndex(
        (existing) =>
          existing.name.toLowerCase() === normalized.name.toLowerCase() &&
          existing.folderId === normalized.folderId,
      );
      if (idx !== -1) {
        baseRoutines[idx] = {
          ...normalized,
          id: baseRoutines[idx].id,
          createdAt: baseRoutines[idx].createdAt ?? normalized.createdAt,
        };
        updatedCount += 1;
        continue;
      }
    }

    baseRoutines.push(normalized);
    addedCount += 1;
  }

  const nextLib: StoredLibrary = {
    routines: baseRoutines,
    folders: baseFolders,
  };
  const saved = saveLibrary(nextLib);
  return { library: nextLib, addedCount, updatedCount, saved };
}

export function deleteRoutineFromLibrary(
  current: StoredLibrary,
  routineId: string,
): StoredLibrary {
  const next: StoredLibrary = {
    routines: current.routines.filter((r) => r.id !== routineId),
    folders: current.folders,
  };
  saveLibrary(next);
  return next;
}

export function renameRoutineInLibrary(
  current: StoredLibrary,
  routineId: string,
  newName: string,
  folderName?: string,
): { library: StoredLibrary; saved: SaveResult } {
  const cleanName = newName.trim();
  if (!cleanName) {
    return { library: current, saved: { ok: false, error: 'Routine name cannot be empty.' } };
  }

  const folders = current.folders.map((f) => ({ ...f }));
  let targetFolderId: number | undefined;

  if (folderName !== undefined) {
    const cleanFolder = folderName.trim();
    if (!cleanFolder) {
      targetFolderId = FOLDER_DEFAULT;
    } else {
      const existing = folders.find(
        (f) => f.name.toLowerCase() === cleanFolder.toLowerCase(),
      );
      if (existing) {
        targetFolderId = existing.id;
      } else {
        const nextId = folders.reduce((m, f) => Math.max(m, f.id), 10) + 1;
        folders.push({ id: nextId, name: cleanFolder });
        targetFolderId = nextId;
      }
    }
  }

  const routines = current.routines.map((r) => {
    if (r.id !== routineId) return r;
    return {
      ...r,
      name: cleanName,
      folderId: targetFolderId !== undefined ? targetFolderId : r.folderId,
    };
  });

  const nextLib: StoredLibrary = { routines, folders };
  const saved = saveLibrary(nextLib);
  return { library: nextLib, saved };
}

export function updateRoutineInLibrary(
  current: StoredLibrary,
  routineId: string,
  updated: TimerRoutine,
  folderName?: string,
): { library: StoredLibrary; saved: SaveResult } {
  const cleanName = updated.name.trim();
  if (!cleanName) {
    return {
      library: current,
      saved: { ok: false, error: 'Routine name cannot be empty.' },
    };
  }

  const folders = current.folders.map((f) => ({ ...f }));
  let targetFolderId = updated.folderId;

  if (folderName !== undefined) {
    const cleanFolder = folderName.trim();
    if (!cleanFolder) {
      targetFolderId = FOLDER_DEFAULT;
    } else {
      const existing = folders.find(
        (f) => f.name.toLowerCase() === cleanFolder.toLowerCase(),
      );
      if (existing) {
        targetFolderId = existing.id;
      } else {
        const nextId = folders.reduce((m, f) => Math.max(m, f.id), 10) + 1;
        folders.push({ id: nextId, name: cleanFolder });
        targetFolderId = nextId;
      }
    }
  }

  let replaced = false;
  const routines = current.routines.map((r) => {
    if (r.id !== routineId) return r;
    replaced = true;
    return {
      ...updated,
      id: routineId,
      name: cleanName,
      folderId: targetFolderId,
    };
  });

  if (!replaced) {
    routines.push({
      ...updated,
      name: cleanName,
      folderId: targetFolderId,
    });
  }

  const nextLib: StoredLibrary = { routines, folders };
  const saved = saveLibrary(nextLib);
  return { library: nextLib, saved };
}

/**
 * Loads routines from a remote HTTP(S) URL.
 * Supports direct JSON/YAML routine files as well as a manifest `{ sources: ["..."] }`.
 */
export async function fetchRoutinesFromUrl(url: string): Promise<StoredLibrary> {
  const cleanUrl = url.trim();
  if (!cleanUrl) throw new Error('URL is empty.');

  const res = await fetch(cleanUrl);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${cleanUrl}`);
  }
  const text = await res.text();

  // Check if it's a JSON manifest listing multiple source URLs
  if (text.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(text) as { sources?: unknown };
      if (Array.isArray(obj.sources) && obj.sources.length > 0) {
        const urls = obj.sources.filter((u): u is string => typeof u === 'string');
        let combined: StoredLibrary = { routines: [], folders: [] };
        for (const subUrl of urls) {
          const resolved = new URL(subUrl, cleanUrl).toString();
          const part = await fetchRoutinesFromUrl(resolved);
          combined = mergeIntoLibrary(combined, part, 'merge').library;
        }
        return combined;
      }
    } catch {
      // Fall through to routine parser
    }
  }

  return parseRoutinesText(text, cleanUrl);
}
