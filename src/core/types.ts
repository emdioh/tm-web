export type StepType = 'NORMAL' | 'NOTIFIER' | 'START' | 'END';

export type BehaviourType =
  | 'MUSIC'
  | 'VIBRATION'
  | 'SCREEN'
  | 'VOICE'
  | 'HALT'
  | 'SKIP'
  | 'BEEP'
  | 'HALF'
  | 'COUNT'
  | 'NOTIFICATION'
  | 'FLASHLIGHT'
  | 'IMAGE';

export interface Behaviour {
  type: BehaviourType;
  label?: string;
  content?: string;
  loop?: boolean;
}

export interface StepItem {
  kind: 'step';
  label: string;
  /** Duration in milliseconds */
  length: number;
  behaviour: Behaviour[];
  type: StepType;
}

export interface GroupItem {
  kind: 'group';
  name: string;
  loop: number;
  steps: StepNode[];
}

export type StepNode = StepItem | GroupItem;

export interface TimerMore {
  showNotif: boolean;
  notifCount: boolean;
  triggerTimerId: number;
}

export interface Folder {
  id: number;
  name: string;
}

export const FOLDER_DEFAULT = 0;
export const FOLDER_TRASH = 1;

export interface TimerRoutine {
  id: string;
  /** Original numeric id when imported from Timer Machine Android */
  legacyId?: number;
  name: string;
  loop: number;
  steps: StepNode[];
  startStep: StepItem | null;
  endStep: StepItem | null;
  more: TimerMore;
  folderId: number;
  source?: string;
  /** Epoch ms when the routine was added to the library */
  createdAt?: number;
}

export interface StepLabelInfo {
  intensityPercent: number | null;
  cadenceRpm: number | null;
  isStanding: boolean | null;
  gearDelta: number;
  isWarmUpOrCoolDown: boolean;
}

export type DifficultyLevel = 'EASY' | 'MODERATE' | 'HARD' | 'VERY_HARD';

export interface TimerSummary {
  id: string;
  name: string;
  folderId: number;
  totalDuration: number;
  activeDuration: number;
  hardness: number;
  difficultyFactor: number;
  difficultyLevel: DifficultyLevel;
  stepCount: number;
}

export interface ResolvedStepMetrics {
  intensityPercent: number | null;
  effectiveIntensity: number;
  /** Intensity used for visual effort profile graphs (maps unlabeled recovery/rest to 20%) */
  visualIntensity: number;
  cadenceRpm: number | null;
  isStanding: boolean | null;
  gearDelta: number;
  isWarmUpOrCoolDown: boolean;
  isRecovery: boolean;
}

export interface ActiveLoopFrame {
  name: string;
  /** 1-based current iteration */
  loop: number;
  totalLoops: number;
}

export interface FlattenedStep {
  index: number;
  /** Sequential index of the top-level block/group this step belongs to */
  blockIndex: number;
  label: string;
  length: number;
  type: StepType;
  behaviour: Behaviour[];
  /** Start offset in ms from beginning of the routine */
  startOffsetMs: number;
  /** End offset in ms from beginning of the routine */
  endOffsetMs: number;
  /** Top-level timer loop (1-based) */
  timerLoop: number;
  timerTotalLoops: number;
  /** Nearest enclosing group info, if any */
  groupName: string | null;
  groupLoop: number;
  groupTotalLoops: number;
  /** Full enclosing group stack with per-group iteration counts */
  groupFrames: ActiveLoopFrame[];
  /** Full group breadcrumb for nested groups */
  groupPath: string[];
  metrics: ResolvedStepMetrics;
  /** Parsed behaviour flags */
  halt: boolean;
  halfCue: boolean;
  countSeconds: number;
  beepOnStart: boolean;
  beepCount: number;
}

export type SortKey = 'name' | 'duration' | 'difficulty' | 'last_ran' | 'added';
export type SortDir = 'asc' | 'desc';

export interface HistoryEntry {
  id: string;
  routineId: string;
  routineName: string;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  totalDurationMs: number;
  completed: boolean;
  difficultyFactor: number;
  viaCast: boolean;
}

export interface ImportedTimerStamp {
  legacyTimerId: number;
  startedAt: number;
  finishedAt: number;
}

export interface AppSettings {
  castAppId: string;
  useDashCastFallback: boolean;
  defaultCountdownSeconds: number;
  defaultStepBeep: boolean;
  autoFullscreen: boolean;
  muted: boolean;
  volume: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  castAppId: '',
  useDashCastFallback: true,
  defaultCountdownSeconds: 3,
  defaultStepBeep: true,
  autoFullscreen: true,
  muted: false,
  volume: 0.75,
};
