import yaml from 'js-yaml';
import {
  FOLDER_DEFAULT,
  FOLDER_TRASH,
  type Behaviour,
  type BehaviourType,
  type Folder,
  type GroupItem,
  type ImportedTimerStamp,
  type StepItem,
  type StepNode,
  type StepType,
  type TimerRoutine,
} from './types';

export interface ParsedLibrary {
  routines: TimerRoutine[];
  folders: Folder[];
  timerStamps?: ImportedTimerStamp[];
}

export interface RoutineDefaults {
  countdown?: number;
  beep?: boolean | number;
  half?: boolean;
}

const VALID_BEHAVIOURS = new Set<BehaviourType>([
  'MUSIC',
  'VIBRATION',
  'SCREEN',
  'VOICE',
  'HALT',
  'SKIP',
  'BEEP',
  'HALF',
  'COUNT',
  'NOTIFICATION',
  'FLASHLIGHT',
  'IMAGE',
]);

let idCounter = 1;
export function generateId(prefix = 'tm'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

/**
 * Parses human-friendly durations to milliseconds:
 * - "5m" -> 300000
 * - "1m30s" / "1m 30s" -> 90000
 * - "45s" -> 45000
 * - "1h 5m 10s" -> 3910000
 * - "1:30" (mm:ss) -> 90000
 * - "1:05:30" (hh:mm:ss) -> 3930000
 * - number -> treated as seconds
 */
export function parseDurationToMs(input: unknown): number {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return Math.max(0, Math.round(input * 1000));
  }
  if (typeof input !== 'string') {
    throw new Error(`Invalid duration: ${String(input)}`);
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Empty duration');
  }

  // Pure numeric string -> seconds
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.round(parseFloat(trimmed) * 1000);
  }

  // Colon format hh:mm:ss or mm:ss
  if (/^\d+:\d{1,2}(?::\d{1,2})?$/.test(trimmed)) {
    const parts = trimmed.split(':').map((p) => parseInt(p, 10));
    if (parts.length === 2) {
      return (parts[0] * 60 + parts[1]) * 1000;
    }
    if (parts.length === 3) {
      return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    }
  }

  // Unit tokens: 1h 2m 30s, 1m30s, 1.5m, 500ms
  const tokenRe = /(\d+(?:\.\d+)?)\s*(ms|hours|hour|hrs|hr|h|minutes|minute|mins|min|m|seconds|second|secs|sec|s)(?![a-z])/gi;
  let totalMs = 0;
  let matched = false;
  let consumed = '';
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(trimmed)) !== null) {
    matched = true;
    consumed += m[0];
    const value = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === 'ms') totalMs += value;
    else if (unit.startsWith('h')) totalMs += value * 3_600_000;
    else if (unit.startsWith('m')) totalMs += value * 60_000;
    else if (unit.startsWith('s')) totalMs += value * 1_000;
  }

  const leftover = trimmed.replace(tokenRe, '').trim();
  if (!matched || leftover.length > 0 || consumed.length === 0) {
    throw new Error(`Cannot parse duration "${trimmed}"`);
  }
  return Math.round(totalMs);
}

function normalizeStepType(raw: unknown): StepType {
  if (typeof raw !== 'string') return 'NORMAL';
  const upper = raw.trim().toUpperCase();
  if (upper === 'NOTIFIER' || upper === 'START' || upper === 'END') return upper;
  return 'NORMAL';
}

function normalizeSkipToBehaviour(raw: unknown): Behaviour | null {
  if (raw === undefined || raw === null || raw === false) return null;
  if (typeof raw === 'string') {
    const v = raw.trim().toLowerCase();
    if (v === 'first' || v === '-1') return { type: 'SKIP', label: '-1' };
    if (v === 'last' || v === '-2') return { type: 'SKIP', label: '-2' };
    // Allow "1,3" (1-based loop numbers in YAML -> 0-based indices internally)
    const nums = v
      .split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => !Number.isNaN(n) && n >= 1)
      .map((n) => n - 1);
    if (nums.length > 0) return { type: 'SKIP', label: nums.join(',') };
    return null;
  }
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) {
    return { type: 'SKIP', label: String(raw - 1) };
  }
  if (Array.isArray(raw)) {
    const indices = raw
      .map((n) => (typeof n === 'number' ? n : parseInt(String(n), 10)))
      .filter((n) => Number.isInteger(n) && n >= 1)
      .map((n) => n - 1);
    if (indices.length > 0) return { type: 'SKIP', label: indices.join(',') };
  }
  return null;
}

function applyDefaults(behaviours: Behaviour[], defaults?: RoutineDefaults): Behaviour[] {
  if (!defaults) return behaviours;
  const out = [...behaviours];
  if (
    defaults.countdown !== undefined &&
    defaults.countdown > 0 &&
    !out.some((b) => b.type === 'COUNT')
  ) {
    out.push({
      type: 'COUNT',
      label: String(defaults.countdown),
      content: '1',
    });
  }
  if (defaults.beep && !out.some((b) => b.type === 'BEEP')) {
    const count = typeof defaults.beep === 'number' ? defaults.beep : 1;
    out.push({
      type: 'BEEP',
      content: `${count},0`,
      loop: true,
    });
  }
  if (defaults.half && !out.some((b) => b.type === 'HALF')) {
    out.push({ type: 'HALF' });
  }
  return out;
}

function parseBehavioursArray(raw: unknown): Behaviour[] {
  if (!Array.isArray(raw)) return [];
  const list: Behaviour[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawType = typeof obj.type === 'string' ? obj.type.toUpperCase() : '';
    if (!VALID_BEHAVIOURS.has(rawType as BehaviourType)) continue;
    const b: Behaviour = { type: rawType as BehaviourType };
    if (typeof obj.label === 'string' && obj.label !== '') b.label = obj.label;
    if (typeof obj.content === 'string' && obj.content !== '') b.content = obj.content;
    if (typeof obj.loop === 'boolean') b.loop = obj.loop;
    list.push(b);
  }
  return list;
}

function parseInlineModifiers(modText: string): Behaviour[] {
  const behaviours: Behaviour[] = [];
  const parts = modText
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'halt' || lower === 'pause') {
      behaviours.push({ type: 'HALT' });
      continue;
    }
    if (lower === 'half' || lower === 'halfway') {
      behaviours.push({ type: 'HALF' });
      continue;
    }
    if (lower === 'beep') {
      behaviours.push({ type: 'BEEP', content: '1,0', loop: true });
      continue;
    }
    const kv = part.match(/^([a-z_]+)\s*[:=]\s*(.+)$/i);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim();
    if (key === 'skip') {
      const b = normalizeSkipToBehaviour(val);
      if (b) behaviours.push(b);
    } else if (key === 'count' || key === 'countdown') {
      const n = parseInt(val, 10);
      if (!Number.isNaN(n) && n >= 0) {
        behaviours.push({ type: 'COUNT', label: String(n), content: '1' });
      }
    } else if (key === 'beep') {
      const n = parseInt(val, 10);
      behaviours.push({
        type: 'BEEP',
        content: `${Number.isNaN(n) ? 1 : n},0`,
        loop: true,
      });
    }
  }
  return behaviours;
}

/**
 * Parses a shorthand step string, e.g.:
 *   "5m Warm-up 55% @85RPM Seated"
 *   "1m30s 105% Standing"
 *   "0:45 Sprint 120%"
 *   "3m Recovery 50% (skip: last)"
 *   "3m Recovery 50% | skip: last, half, count: 5"
 */
export function parseShorthandStep(
  raw: string,
  defaults?: RoutineDefaults,
): StepItem {
  let working = raw.trim();
  const behaviours: Behaviour[] = [];

  // Optional trailing pipe modifiers: "... | skip: last, count: 5"
  const pipeIdx = working.indexOf('|');
  if (pipeIdx !== -1) {
    const modStr = working.slice(pipeIdx + 1);
    working = working.slice(0, pipeIdx).trim();
    behaviours.push(...parseInlineModifiers(modStr));
  }

  // Optional trailing parenthetical modifier: "... (skip: last)"
  const parenMod = working.match(
    /\(\s*((?:skip|count|countdown|beep|half|halt)(?:\s*[:=][^)]*)?(?:\s*,\s*(?:skip|count|countdown|beep|half|halt)(?:\s*[:=][^)]*)?)*)\s*\)$/i,
  );
  if (parenMod) {
    behaviours.push(...parseInlineModifiers(parenMod[1]));
    working = working.slice(0, parenMod.index).trim();
  }

  // Leading duration token(s): either "hh:mm:ss"/"mm:ss" or one or more "<num><unit>" tokens
  const leadingColon = working.match(/^(\d+:\d{1,2}(?::\d{1,2})?)\s*(.*)$/);
  const leadingUnits = working.match(
    /^((?:\d+(?:\.\d+)?\s*(?:ms|hours|hour|hrs|hr|h|minutes|minute|mins|min|m|seconds|second|secs|sec|s)(?![a-z])\s*)+)(.*)$/i,
  );

  let length = 0;
  let label = working;

  if (leadingColon) {
    length = parseDurationToMs(leadingColon[1]);
    label = leadingColon[2].trim();
  } else if (leadingUnits) {
    length = parseDurationToMs(leadingUnits[1]);
    label = leadingUnits[2].trim();
  } else {
    throw new Error(
      `Step "${raw}" must start with a duration (e.g. "5m Warm-up" or "1:30 Sprint")`,
    );
  }

  // Strip leading dash/colon separator if present: "5m - Warm up"
  label = label.replace(/^[-–—:]\s*/, '').trim();

  return {
    kind: 'step',
    label,
    length,
    behaviour: applyDefaults(behaviours, defaults),
    type: 'NORMAL',
  };
}

function parseStepNode(raw: unknown, defaults?: RoutineDefaults): StepNode {
  if (typeof raw === 'string') {
    return parseShorthandStep(raw, defaults);
  }
  if (!raw || typeof raw !== 'object') {
    throw new Error(`Invalid step entry: ${String(raw)}`);
  }

  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);

  // Recover unquoted YAML shorthand steps that accidentally contained ": ", e.g.:
  // "- 3m Recovery (skip: last)" -> { "3m Recovery (skip": "last)" }
  const STRUCTURED_KEYS = new Set([
    'step_type',
    'steps',
    'repeat',
    'loop',
    'duration',
    'length',
    'label',
    'name',
    'type',
    'behaviour',
    'behaviours',
  ]);
  if (keys.length === 1 && !STRUCTURED_KEYS.has(keys[0])) {
    const reconstructed = `${keys[0]}: ${String(obj[keys[0]] ?? '')}`;
    return parseShorthandStep(reconstructed, defaults);
  }

  const isGroup =
    obj.step_type === 'group' ||
    Array.isArray(obj.steps) ||
    obj.repeat !== undefined;

  if (isGroup) {
    const rawSteps = Array.isArray(obj.steps) ? obj.steps : [];
    const loop = Math.max(
      1,
      Number(obj.repeat ?? obj.loop ?? 1) || 1,
    );
    const group: GroupItem = {
      kind: 'group',
      name: String(obj.name ?? obj.label ?? '').trim(),
      loop,
      steps: rawSteps.map((s) => parseStepNode(s, defaults)),
    };
    return group;
  }

  // Step object (either Timer Machine JSON or structured YAML)
  let length: number;
  if (obj.duration !== undefined) {
    length = parseDurationToMs(obj.duration);
  } else if (obj.length !== undefined) {
    length =
      typeof obj.length === 'number'
        ? Math.max(0, Math.round(obj.length))
        : parseDurationToMs(obj.length);
  } else {
    throw new Error(`Step "${String(obj.label ?? obj.name ?? '')}" is missing duration/length`);
  }

  const behaviours = parseBehavioursArray(obj.behaviour ?? obj.behaviours);

  const skipB = normalizeSkipToBehaviour(obj.skip);
  if (skipB && !behaviours.some((b) => b.type === 'SKIP')) {
    behaviours.push(skipB);
  }
  if (obj.halt === true && !behaviours.some((b) => b.type === 'HALT')) {
    behaviours.push({ type: 'HALT' });
  }
  if (obj.half === true && !behaviours.some((b) => b.type === 'HALF')) {
    behaviours.push({ type: 'HALF' });
  }
  if (obj.count !== undefined || obj.countdown !== undefined) {
    const c = Number(obj.count ?? obj.countdown);
    if (!Number.isNaN(c) && c >= 0 && !behaviours.some((b) => b.type === 'COUNT')) {
      behaviours.push({ type: 'COUNT', label: String(c), content: '1' });
    }
  }
  if (obj.beep !== undefined && obj.beep !== false && !behaviours.some((b) => b.type === 'BEEP')) {
    const count = typeof obj.beep === 'number' ? obj.beep : 1;
    behaviours.push({ type: 'BEEP', content: `${count},0`, loop: true });
  }

  // Only apply YAML defaults when this looks like a YAML step (no explicit Timer Machine `length`)
  const isYamlStyle = obj.duration !== undefined || obj.step_type === undefined;
  return {
    kind: 'step',
    label: String(obj.label ?? obj.name ?? '').trim(),
    length,
    behaviour: isYamlStyle ? applyDefaults(behaviours, defaults) : behaviours,
    type: normalizeStepType(obj.type),
  };
}

function parseSingleStepOrNull(
  raw: unknown,
  defaultType: StepType,
  defaults?: RoutineDefaults,
): StepItem | null {
  if (!raw) return null;
  const node = parseStepNode(raw, defaults);
  if (node.kind !== 'step') {
    throw new Error('start/end step cannot be a group');
  }
  return {
    ...node,
    type: node.type === 'NORMAL' ? defaultType : node.type,
  };
}

function parseRoutineObject(
  raw: Record<string, unknown>,
  folderNameToId: Map<string, number>,
  folders: Folder[],
  source?: string,
): TimerRoutine {
  const name = String(raw.name ?? 'Untitled Routine').trim() || 'Untitled Routine';
  const loop = Math.max(1, Number(raw.repeat ?? raw.loop ?? 1) || 1);

  let defaults: RoutineDefaults | undefined;
  if (raw.defaults && typeof raw.defaults === 'object') {
    const d = raw.defaults as Record<string, unknown>;
    defaults = {
      countdown:
        d.countdown !== undefined
          ? Number(d.countdown)
          : d.count !== undefined
            ? Number(d.count)
            : undefined,
      beep:
        typeof d.beep === 'boolean' || typeof d.beep === 'number'
          ? d.beep
          : undefined,
      half: typeof d.half === 'boolean' ? d.half : undefined,
    };
  }

  const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
  const steps = rawSteps.map((s) => parseStepNode(s, defaults));

  const startStep = parseSingleStepOrNull(
    raw.startStep ?? raw.start,
    'START',
    defaults,
  );
  const endStep = parseSingleStepOrNull(
    raw.endStep ?? raw.end,
    'END',
    defaults,
  );

  // Resolve folder: numeric folderId OR string folder name
  let folderId = FOLDER_DEFAULT;
  if (typeof raw.folderId === 'number' && Number.isFinite(raw.folderId)) {
    folderId = raw.folderId;
  } else if (typeof raw.folder === 'string' && raw.folder.trim() !== '') {
    const folderName = raw.folder.trim();
    const key = folderName.toLowerCase();
    const existing = folderNameToId.get(key);
    if (existing !== undefined) {
      folderId = existing;
    } else {
      const nextId =
        folders.reduce((max, f) => Math.max(max, f.id), 10) + 1;
      folders.push({ id: nextId, name: folderName });
      folderNameToId.set(key, nextId);
      folderId = nextId;
    }
  }

  const rawMore =
    raw.more && typeof raw.more === 'object'
      ? (raw.more as Record<string, unknown>)
      : {};

  return {
    id: generateId('tm'),
    legacyId: typeof raw.id === 'number' ? raw.id : undefined,
    name,
    loop,
    steps,
    startStep,
    endStep,
    more: {
      showNotif: typeof rawMore.showNotif === 'boolean' ? rawMore.showNotif : true,
      notifCount: typeof rawMore.notifCount === 'boolean' ? rawMore.notifCount : true,
      triggerTimerId:
        typeof rawMore.triggerTimerId === 'number' ? rawMore.triggerTimerId : 0,
    },
    folderId,
    source,
  };
}

function collectDocuments(docs: unknown[], source?: string): ParsedLibrary {
  const folders: Folder[] = [];
  const folderNameToId = new Map<string, number>();
  const routines: TimerRoutine[] = [];
  const timerStamps: ImportedTimerStamp[] = [];

  for (const doc of docs) {
    if (!doc) continue;

    if (Array.isArray(doc)) {
      for (const entry of doc) {
        if (entry && typeof entry === 'object') {
          routines.push(
            parseRoutineObject(
              entry as Record<string, unknown>,
              folderNameToId,
              folders,
              source,
            ),
          );
        }
      }
      continue;
    }

    if (typeof doc !== 'object') continue;
    const obj = doc as Record<string, unknown>;

    // Register any explicit folders first (Timer Machine JSON format)
    if (Array.isArray(obj.folders)) {
      for (const f of obj.folders) {
        if (!f || typeof f !== 'object') continue;
        const fo = f as Record<string, unknown>;
        const id = Number(fo.id);
        const name = String(fo.name ?? '').trim();
        if (!Number.isNaN(id) && id !== FOLDER_DEFAULT && id !== FOLDER_TRASH && name) {
          if (!folders.some((existing) => existing.id === id)) {
            folders.push({ id, name });
            folderNameToId.set(name.toLowerCase(), id);
          }
        }
      }
    }

    const list = obj.timers ?? obj.routines;
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item && typeof item === 'object') {
          routines.push(
            parseRoutineObject(
              item as Record<string, unknown>,
              folderNameToId,
              folders,
              source,
            ),
          );
        }
      }
    } else if (Array.isArray(obj.steps)) {
      routines.push(parseRoutineObject(obj, folderNameToId, folders, source));
    }

    // Optional Timer Machine Android workout history (TimerStampData)
    if (Array.isArray(obj.timerStamps)) {
      for (const rawStamp of obj.timerStamps) {
        if (!rawStamp || typeof rawStamp !== 'object') continue;
        const s = rawStamp as Record<string, unknown>;
        const legacyTimerId = Number(s.timerId);
        const end = Number(s.date ?? s.end);
        const start = Number(s.start ?? 0);
        if (!Number.isNaN(legacyTimerId) && Number.isFinite(end) && end > 0) {
          timerStamps.push({
            legacyTimerId,
            startedAt: Number.isFinite(start) && start > 0 ? start : end,
            finishedAt: end,
          });
        }
      }
    }
  }

  if (routines.length === 0) {
    throw new Error('No timer routines found in the input.');
  }

  return timerStamps.length > 0
    ? { routines, folders, timerStamps }
    : { routines, folders };
}

/**
 * Parses either Timer Machine JSON or concise YAML (single doc, list, or multi-doc).
 */
export function parseRoutinesText(text: string, source?: string): ParsedLibrary {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Input is empty.');
  }

  // Try JSON first when it looks like JSON
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return collectDocuments([parsed], source);
    } catch {
      // Fall through to YAML (YAML is a superset of JSON and gives helpful messages)
    }
  }

  const docs: unknown[] = [];
  yaml.loadAll(trimmed, (doc) => {
    if (doc !== null && doc !== undefined) docs.push(doc);
  });
  return collectDocuments(docs, source);
}

// ---------- Exporters ----------

function stepNodeToTimerMachineJson(node: StepNode): Record<string, unknown> {
  if (node.kind === 'group') {
    return {
      step_type: 'group',
      name: node.name,
      loop: node.loop,
      steps: node.steps.map(stepNodeToTimerMachineJson),
    };
  }
  const out: Record<string, unknown> = {
    step_type: 'step',
    label: node.label,
    length: node.length,
    behaviour: node.behaviour.map((b) => {
      const obj: Record<string, unknown> = { type: b.type };
      if (b.label) obj.label = b.label;
      if (b.content) obj.content = b.content;
      if (b.type === 'MUSIC' || b.type === 'BEEP') {
        obj.loop = b.loop ?? true;
      }
      return obj;
    }),
    type: node.type,
  };
  return out;
}

/**
 * Exports routines in exact Timer Machine Android AppDataData JSON format.
 */
export function exportToTimerMachineJson(
  routines: TimerRoutine[],
  folders: Folder[],
): string {
  const payload = {
    folders: folders
      .filter((f) => f.id !== FOLDER_DEFAULT && f.id !== FOLDER_TRASH)
      .map((f) => ({ id: f.id, name: f.name })),
    timers: routines.map((r, idx) => {
      const obj: Record<string, unknown> = {
        id: r.legacyId ?? idx + 1,
        name: r.name,
        loop: r.loop,
        steps: r.steps.map(stepNodeToTimerMachineJson),
        more: r.more,
        folderId: r.folderId,
      };
      if (r.startStep) obj.startStep = stepNodeToTimerMachineJson(r.startStep);
      if (r.endStep) obj.endStep = stepNodeToTimerMachineJson(r.endStep);
      return obj;
    }),
  };
  return JSON.stringify(payload, null, 2);
}

function formatMsAsYamlDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  if (s > 0 || parts.length === 0) parts.push(`${s}s`);
  return parts.join('');
}

function stepNodeToYaml(node: StepNode): unknown {
  if (node.kind === 'group') {
    const g: Record<string, unknown> = {};
    if (node.name) g.name = node.name;
    g.repeat = node.loop;
    g.steps = node.steps.map(stepNodeToYaml);
    return g;
  }

  const dur = formatMsAsYamlDuration(node.length);
  const mods: string[] = [];
  let hasComplexBehaviour = node.type !== 'NORMAL';

  for (const b of node.behaviour) {
    if (b.type === 'SKIP') {
      const raw = (b.label ?? '').trim();
      if (raw === '-1') mods.push('skip=first');
      else if (raw === '-2' || raw === '') mods.push('skip=last');
      else {
        const oneBased = raw
          .split(',')
          .map((n) => parseInt(n.trim(), 10) + 1)
          .filter((n) => !Number.isNaN(n));
        if (oneBased.length > 0) mods.push(`skip=${oneBased.join(',')}`);
      }
    } else if (b.type === 'HALT') {
      mods.push('halt');
    } else if (b.type === 'HALF') {
      mods.push('half');
    } else if (b.type === 'COUNT') {
      const n = b.label?.trim() || '5';
      mods.push(`count=${n}`);
    } else if (b.type === 'BEEP') {
      const count = (b.content ?? '1').split(',')[0] || '1';
      mods.push(count === '1' || count === '0' ? 'beep' : `beep=${count}`);
    } else {
      hasComplexBehaviour = true;
    }
  }

  if (!hasComplexBehaviour) {
    const base = node.label ? `${dur} ${node.label}` : dur;
    return mods.length > 0 ? `${base} | ${mods.join(', ')}` : base;
  }

  const out: Record<string, unknown> = {
    label: node.label,
    duration: dur,
  };
  if (node.type !== 'NORMAL') out.type = node.type.toLowerCase();
  if (node.behaviour.length > 0) out.behaviour = node.behaviour;
  return out;
}

export function exportToYaml(
  routines: TimerRoutine[],
  folders: Folder[],
): string {
  const folderById = new Map(folders.map((f) => [f.id, f.name]));
  const items = routines.map((r) => {
    const obj: Record<string, unknown> = { name: r.name };
    const folderName = folderById.get(r.folderId);
    if (folderName) obj.folder = folderName;
    if (r.loop > 1) obj.repeat = r.loop;
    if (r.startStep) obj.start = stepNodeToYaml(r.startStep);
    obj.steps = r.steps.map(stepNodeToYaml);
    if (r.endStep) obj.end = stepNodeToYaml(r.endStep);
    return obj;
  });

  if (items.length === 1) {
    return yaml.dump(items[0], { lineWidth: 100, noRefs: true });
  }
  return yaml.dump({ routines: items }, { lineWidth: 100, noRefs: true });
}
