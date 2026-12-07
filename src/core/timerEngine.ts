import { flattenTimer } from './flattenTimer';
import type { FlattenedStep, TimerRoutine } from './types';

export type RunnerStatus = 'idle' | 'running' | 'paused' | 'halted' | 'finished';

export type RunnerSoundEvent =
  | { type: 'step_start'; step: FlattenedStep; beepCount: number }
  | { type: 'countdown'; secondsLeft: number; step: FlattenedStep }
  | { type: 'halfway'; step: FlattenedStep }
  | { type: 'halted'; step: FlattenedStep }
  | { type: 'finished' };

export interface StepListItem {
  index: number;
  label: string;
  length: number;
  groupTag: string | null;
  effectiveIntensity: number;
  isStanding: boolean;
  isWarmUpOrCoolDown: boolean;
}

export interface RunnerSnapshot {
  routineId: string;
  routineName: string;
  status: RunnerStatus;
  stepIndex: number;
  totalSteps: number;
  currentStep: FlattenedStep | null;
  nextStep: FlattenedStep | null;
  upcomingSteps: FlattenedStep[];
  /** Lightweight full flattened step list for the landscape scrolling step rail */
  stepList: StepListItem[];
  /** Remaining ms in current step */
  stepRemainingMs: number;
  /** Elapsed ms in current step */
  stepElapsedMs: number;
  /** Total duration of current step (may grow if user taps +15s) */
  stepDurationMs: number;
  /** Total routine duration in ms */
  totalDurationMs: number;
  /** Elapsed ms across whole routine */
  totalElapsedMs: number;
  /** Remaining ms across whole routine */
  totalRemainingMs: number;
  /** Progress 0..1 */
  stepProgress: number;
  totalProgress: number;
}

export interface TimerEngineOptions {
  defaultCountdownSeconds?: number;
  defaultStepBeep?: boolean;
  onStateChange?: (snapshot: RunnerSnapshot) => void;
  onSound?: (event: RunnerSoundEvent) => void;
}

/**
 * Drift-free workout timer state machine.
 * Advances using wall-clock deltas (or explicit deltaMs for deterministic tests).
 */
export class TimerEngine {
  private routine: TimerRoutine | null = null;
  private steps: FlattenedStep[] = [];
  private stepList: StepListItem[] = [];
  private status: RunnerStatus = 'idle';
  private stepIndex = 0;
  private stepDurationMs = 0;
  private stepRemainingMs = 0;
  private totalDurationMs = 0;
  private lastTickAt = 0;
  private rafHandle: number | null = null;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  private lastCountdownSecond: number | null = null;
  private halfwayFired = false;

  private defaultCountdownSeconds: number;
  private defaultStepBeep: boolean;
  private onStateChange?: (snapshot: RunnerSnapshot) => void;
  private onSound?: (event: RunnerSoundEvent) => void;

  constructor(options: TimerEngineOptions = {}) {
    this.defaultCountdownSeconds = options.defaultCountdownSeconds ?? 3;
    this.defaultStepBeep = options.defaultStepBeep ?? true;
    this.onStateChange = options.onStateChange;
    this.onSound = options.onSound;
  }

  updateDefaults(opts: { defaultCountdownSeconds?: number; defaultStepBeep?: boolean }) {
    if (opts.defaultCountdownSeconds !== undefined) {
      this.defaultCountdownSeconds = opts.defaultCountdownSeconds;
    }
    if (opts.defaultStepBeep !== undefined) {
      this.defaultStepBeep = opts.defaultStepBeep;
    }
  }

  load(routine: TimerRoutine, autoStart = false): RunnerSnapshot {
    this.stopLoop();
    this.routine = routine;
    this.steps = flattenTimer(routine);
    this.stepList = this.steps.map((s) => {
      const tagParts: string[] = [];
      if (s.groupName) tagParts.push(s.groupName);
      if (s.groupTotalLoops > 1) tagParts.push(`${s.groupLoop}/${s.groupTotalLoops}`);
      else if (s.timerTotalLoops > 1) tagParts.push(`${s.timerLoop}/${s.timerTotalLoops}`);
      return {
        index: s.index,
        label: s.label,
        length: s.length,
        groupTag: tagParts.length > 0 ? tagParts.join(' · ') : null,
        effectiveIntensity: s.metrics.isWarmUpOrCoolDown
          ? (s.metrics.intensityPercent ?? 55)
          : s.metrics.effectiveIntensity,
        isStanding: s.metrics.isStanding === true,
        isWarmUpOrCoolDown: s.metrics.isWarmUpOrCoolDown,
      };
    });
    this.totalDurationMs = this.steps.reduce((acc, s) => acc + s.length, 0);
    this.stepIndex = 0;
    this.resetStepState(0);
    this.status = this.steps.length === 0 ? 'finished' : 'paused';
    this.emitState();
    if (autoStart && this.steps.length > 0) {
      this.start();
    }
    return this.getSnapshot();
  }

  getRoutine(): TimerRoutine | null {
    return this.routine;
  }

  renameRoutine(name: string): void {
    if (!this.routine) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    this.routine = { ...this.routine, name: trimmed };
    this.emitState();
  }

  getSteps(): FlattenedStep[] {
    return this.steps;
  }

  start(): void {
    if (!this.routine || this.steps.length === 0) return;
    if (this.status === 'running') return;
    if (this.status === 'finished') {
      this.restart(true);
      return;
    }

    const startingFreshStep =
      this.status === 'idle' ||
      (this.status === 'paused' &&
        this.stepIndex === 0 &&
        this.stepRemainingMs === this.stepDurationMs);

    this.status = 'running';
    this.lastTickAt = Date.now();

    if (startingFreshStep) {
      const step = this.steps[this.stepIndex];
      if (step && (step.beepOnStart || this.defaultStepBeep)) {
        this.onSound?.({
          type: 'step_start',
          step,
          beepCount: step.beepOnStart ? step.beepCount : 1,
        });
      }
    }

    this.startLoop();
    this.emitState();
  }

  pause(): void {
    if (this.status !== 'running') return;
    this.tick(Date.now() - this.lastTickAt);
    this.status = 'paused';
    this.stopLoop();
    this.emitState();
  }

  togglePlayPause(): void {
    if (this.status === 'running') {
      this.pause();
    } else if (this.status === 'halted') {
      this.continueFromHalt();
    } else {
      this.start();
    }
  }

  continueFromHalt(): void {
    if (this.status !== 'halted') return;
    this.advanceToStep(this.stepIndex + 1, true);
  }

  restart(autoStart = true): void {
    if (!this.routine) return;
    this.stopLoop();
    this.stepIndex = 0;
    this.resetStepState(0);
    this.status = this.steps.length === 0 ? 'finished' : 'paused';
    this.emitState();
    if (autoStart && this.steps.length > 0) {
      this.start();
    }
  }

  nextStep(): void {
    if (!this.routine || this.steps.length === 0) return;
    const wasRunning = this.status === 'running' || this.status === 'halted';
    this.advanceToStep(this.stepIndex + 1, wasRunning);
  }

  prevStep(): void {
    if (!this.routine || this.steps.length === 0) return;
    const wasRunning = this.status === 'running';
    // If more than 3s into the current step, restart the current step; otherwise go back
    const elapsed = this.stepDurationMs - this.stepRemainingMs;
    const target = elapsed > 3000 ? this.stepIndex : Math.max(0, this.stepIndex - 1);
    this.advanceToStep(target, wasRunning);
  }

  /**
   * Jumps to the first step of the next top-level block/group.
   */
  nextGroup(): void {
    if (!this.routine || this.steps.length === 0) return;
    const wasRunning = this.status === 'running' || this.status === 'halted';
    const currentBlock = this.steps[this.stepIndex]?.blockIndex;
    const nextIdx = this.steps.findIndex(
      (s, idx) => idx > this.stepIndex && s.blockIndex !== currentBlock,
    );
    if (nextIdx === -1) {
      this.finish();
    } else {
      this.advanceToStep(nextIdx, wasRunning);
    }
  }

  /**
   * Jumps to the start of the current block/group, or to the previous block/group
   * if already within the first 3s of the current block.
   */
  prevGroup(): void {
    if (!this.routine || this.steps.length === 0) return;
    const wasRunning = this.status === 'running';
    const currentBlock = this.steps[this.stepIndex]?.blockIndex;
    const currentBlockStart = this.steps.findIndex(
      (s) => s.blockIndex === currentBlock,
    );
    const elapsed = this.stepDurationMs - this.stepRemainingMs;
    if (
      currentBlockStart !== -1 &&
      (this.stepIndex > currentBlockStart || elapsed > 3000)
    ) {
      this.advanceToStep(currentBlockStart, wasRunning);
      return;
    }
    if (currentBlockStart > 0) {
      const prevBlock = this.steps[currentBlockStart - 1].blockIndex;
      const prevBlockStart = this.steps.findIndex(
        (s) => s.blockIndex === prevBlock,
      );
      this.advanceToStep(Math.max(0, prevBlockStart), wasRunning);
    } else {
      this.advanceToStep(0, wasRunning);
    }
  }

  /**
   * Loads a routine directly into a specific playback state (used by DashCast URL state sync).
   */
  loadAtState(
    routine: TimerRoutine,
    state: {
      stepIndex?: number;
      stepRemainingMs?: number;
      status?: RunnerStatus;
    },
  ): RunnerSnapshot {
    const sameRoutine =
      this.routine !== null &&
      this.routine.id === routine.id &&
      this.routine.name === routine.name;

    if (!sameRoutine) {
      this.load(routine, false);
    } else {
      this.stopLoop();
    }

    if (this.steps.length === 0) {
      this.status = 'finished';
      this.emitState();
      return this.getSnapshot();
    }

    const targetStatus = state.status ?? 'running';
    if (targetStatus === 'finished') {
      this.stepIndex = this.steps.length - 1;
      this.resetStepState(this.stepIndex);
      this.stepRemainingMs = 0;
      this.status = 'finished';
      this.emitState();
      return this.getSnapshot();
    }

    const clampedIndex = Math.max(
      0,
      Math.min(this.steps.length - 1, state.stepIndex ?? 0),
    );
    const stepChanged = !sameRoutine || clampedIndex !== this.stepIndex;
    this.stepIndex = clampedIndex;
    this.resetStepState(clampedIndex);

    if (
      state.stepRemainingMs !== undefined &&
      Number.isFinite(state.stepRemainingMs)
    ) {
      this.stepRemainingMs = Math.max(0, state.stepRemainingMs);
      if (this.stepRemainingMs > this.stepDurationMs) {
        this.stepDurationMs = this.stepRemainingMs;
      }
    }

    if (targetStatus === 'running') {
      this.status = 'running';
      this.lastTickAt = Date.now();
      if (stepChanged) {
        const step = this.steps[this.stepIndex];
        if (step && (step.beepOnStart || this.defaultStepBeep)) {
          this.onSound?.({
            type: 'step_start',
            step,
            beepCount: step.beepOnStart ? step.beepCount : 1,
          });
        }
      }
      this.startLoop();
    } else {
      this.status = targetStatus;
      this.stopLoop();
    }

    this.emitState();
    return this.getSnapshot();
  }

  jumpToStep(index: number): void {
    if (!this.routine || this.steps.length === 0) return;
    const clamped = Math.max(0, Math.min(this.steps.length - 1, index));
    const wasRunning = this.status === 'running';
    this.advanceToStep(clamped, wasRunning);
  }

  addTime(deltaMs: number): void {
    if (!this.routine || this.steps.length === 0 || this.status === 'finished') return;
    const nextRemaining = Math.max(1000, this.stepRemainingMs + deltaMs);
    const diff = nextRemaining - this.stepRemainingMs;
    this.stepRemainingMs = nextRemaining;
    if (nextRemaining > this.stepDurationMs) {
      this.stepDurationMs = nextRemaining;
    }
    this.totalDurationMs = Math.max(0, this.totalDurationMs + diff);
    this.lastCountdownSecond = null;
    this.emitState();
  }

  /**
   * Apply a remote snapshot directly (used when sender displays receiver state or restores state).
   */
  syncFromRemote(stepIndex: number, stepRemainingMs: number, status: RunnerStatus): void {
    if (!this.routine || this.steps.length === 0) return;
    this.stopLoop();
    const clamped = Math.max(0, Math.min(this.steps.length - 1, stepIndex));
    this.stepIndex = clamped;
    this.resetStepState(clamped);
    this.stepRemainingMs = Math.max(0, stepRemainingMs);
    if (this.stepRemainingMs > this.stepDurationMs) {
      this.stepDurationMs = this.stepRemainingMs;
    }
    this.status = status;
    this.emitState();
  }

  /**
   * Deterministic tick advancement (public so unit tests can drive time without real timers).
   */
  tick(deltaMs: number): void {
    if (this.status !== 'running') return;
    if (deltaMs <= 0) return;

    let remainingDelta = deltaMs;

    while (remainingDelta > 0 && this.status === 'running') {
      const step = this.steps[this.stepIndex];
      if (!step) {
        this.finish();
        break;
      }

      if (remainingDelta >= this.stepRemainingMs) {
        remainingDelta -= this.stepRemainingMs;
        this.stepRemainingMs = 0;

        if (step.halt && this.stepIndex < this.steps.length - 1) {
          this.status = 'halted';
          this.stopLoop();
          this.onSound?.({ type: 'halted', step });
          this.emitState();
          break;
        }

        if (this.stepIndex + 1 >= this.steps.length) {
          this.finish();
          break;
        }

        this.stepIndex += 1;
        this.resetStepState(this.stepIndex);
        const next = this.steps[this.stepIndex];
        if (next && (next.beepOnStart || this.defaultStepBeep)) {
          this.onSound?.({
            type: 'step_start',
            step: next,
            beepCount: next.beepOnStart ? next.beepCount : 1,
          });
        }
      } else {
        this.stepRemainingMs -= remainingDelta;
        remainingDelta = 0;
        this.checkStepCues(step);
      }
    }

    this.emitState();
  }

  destroy(): void {
    this.stopLoop();
  }

  getSnapshot(): RunnerSnapshot {
    const currentStep =
      this.status === 'finished' ? null : (this.steps[this.stepIndex] ?? null);
    const nextStep =
      this.status === 'finished' ? null : (this.steps[this.stepIndex + 1] ?? null);
    const upcomingSteps =
      this.status === 'finished'
        ? []
        : this.steps.slice(this.stepIndex + 1, this.stepIndex + 6);

    const stepElapsedMs = Math.max(0, this.stepDurationMs - this.stepRemainingMs);

    let priorDurationMs = 0;
    if (this.status === 'finished') {
      priorDurationMs = this.totalDurationMs;
    } else if (currentStep) {
      priorDurationMs = currentStep.startOffsetMs;
    }

    const totalElapsedMs =
      this.status === 'finished'
        ? this.totalDurationMs
        : Math.min(this.totalDurationMs, priorDurationMs + stepElapsedMs);
    const totalRemainingMs = Math.max(0, this.totalDurationMs - totalElapsedMs);

    return {
      routineId: this.routine?.id ?? '',
      routineName: this.routine?.name ?? '',
      status: this.status,
      stepIndex: this.stepIndex,
      totalSteps: this.steps.length,
      currentStep,
      nextStep,
      upcomingSteps,
      stepList: this.stepList,
      stepRemainingMs: this.stepRemainingMs,
      stepElapsedMs,
      stepDurationMs: this.stepDurationMs,
      totalDurationMs: this.totalDurationMs,
      totalElapsedMs,
      totalRemainingMs,
      stepProgress:
        this.stepDurationMs > 0
          ? Math.min(1, Math.max(0, stepElapsedMs / this.stepDurationMs))
          : 0,
      totalProgress:
        this.totalDurationMs > 0
          ? Math.min(1, Math.max(0, totalElapsedMs / this.totalDurationMs))
          : 0,
    };
  }

  private resetStepState(index: number) {
    const step = this.steps[index];
    this.stepDurationMs = step ? step.length : 0;
    this.stepRemainingMs = this.stepDurationMs;
    this.lastCountdownSecond = null;
    this.halfwayFired = false;
  }

  private advanceToStep(index: number, keepRunning: boolean) {
    if (index >= this.steps.length) {
      this.finish();
      return;
    }
    this.stepIndex = Math.max(0, index);
    this.resetStepState(this.stepIndex);
    if (keepRunning) {
      this.status = 'running';
      this.lastTickAt = Date.now();
      const step = this.steps[this.stepIndex];
      if (step && (step.beepOnStart || this.defaultStepBeep)) {
        this.onSound?.({
          type: 'step_start',
          step,
          beepCount: step.beepOnStart ? step.beepCount : 1,
        });
      }
      this.startLoop();
    } else {
      this.status = 'paused';
      this.stopLoop();
    }
    this.emitState();
  }

  private checkStepCues(step: FlattenedStep) {
    // Halfway cue
    if (
      step.halfCue &&
      !this.halfwayFired &&
      this.stepDurationMs >= 4000 &&
      this.stepRemainingMs <= this.stepDurationMs / 2
    ) {
      this.halfwayFired = true;
      this.onSound?.({ type: 'halfway', step });
    }

    // Countdown ticks (step-specific COUNT or global default)
    const countWindow =
      step.countSeconds > 0 ? step.countSeconds : this.defaultCountdownSeconds;
    if (countWindow > 0 && this.stepDurationMs >= (countWindow + 1) * 1000) {
      const secsLeft = Math.ceil(this.stepRemainingMs / 1000);
      if (
        secsLeft >= 1 &&
        secsLeft <= countWindow &&
        secsLeft !== this.lastCountdownSecond
      ) {
        this.lastCountdownSecond = secsLeft;
        this.onSound?.({ type: 'countdown', secondsLeft: secsLeft, step });
      }
    }
  }

  private finish() {
    this.status = 'finished';
    this.stepRemainingMs = 0;
    this.stopLoop();
    this.onSound?.({ type: 'finished' });
    this.emitState();
  }

  private startLoop() {
    this.stopLoop();
    this.lastTickAt = Date.now();
    // Use 100ms interval so background tabs / Chromecast still tick reliably
    this.intervalHandle = setInterval(() => {
      const now = Date.now();
      const delta = now - this.lastTickAt;
      this.lastTickAt = now;
      this.tick(delta);
    }, 100);
  }

  private stopLoop() {
    if (this.intervalHandle !== null) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    if (this.rafHandle !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = null;
    }
  }

  private emitState() {
    this.onStateChange?.(this.getSnapshot());
  }
}
