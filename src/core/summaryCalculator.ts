import { parseStepLabel } from './stepLabelParser';
import type {
  Behaviour,
  DifficultyLevel,
  StepItem,
  StepNode,
  TimerRoutine,
  TimerSummary,
} from './types';

export const DEFAULT_INTENSITY = 100.0;
export const DEFAULT_CADENCE_RPM = 85.0;
export const GEAR_INTENSITY_STEP = 10.0;
export const MIN_INTENSITY = 0.0;
export const STANDING_MULTIPLIER = 1.12;
export const CADENCE_BASELINE_RPM = 85.0;
export const CADENCE_COEFFICIENT = 0.0001;
export const SHORT_NOTIFIER_MS = 15_000;

export const EASY_MAX = 0.9;
export const MODERATE_MAX = 1.0;
export const HARD_MAX = 1.1;

export function difficultyLevelOf(factor: number): DifficultyLevel {
  if (factor < EASY_MAX) return 'EASY';
  if (factor < MODERATE_MAX) return 'MODERATE';
  if (factor < HARD_MAX) return 'HARD';
  return 'VERY_HARD';
}

export function shouldSkipStep(
  behaviour: Behaviour[],
  loopIndex: number,
  maxLoop: number,
): boolean {
  const skip = behaviour.find((b) => b.type === 'SKIP');
  if (!skip) return false;
  const raw = (skip.label ?? '').trim();
  if (raw === '-1' || raw.toLowerCase() === 'first') {
    return loopIndex === 0;
  }
  if (raw === '-2' || raw === '' || raw.toLowerCase() === 'last') {
    return loopIndex === maxLoop - 1;
  }
  const indices = raw
    .split(',')
    .map((part) => parseInt(part.trim(), 10))
    .filter((n) => !Number.isNaN(n));
  return indices.includes(loopIndex);
}

interface GroupContext {
  cadenceRpm: number | null;
  isStanding: boolean | null;
  isWarmUpOrCoolDown: boolean;
}

interface Accumulator {
  totalDuration: number;
  activeDuration: number;
  hardness: number;
  stepCount: number;
}

interface IntensityState {
  intensity: number;
}

function resolveIntensity(
  intensityPercent: number | null,
  gearDelta: number,
  state: IntensityState,
): number {
  if (intensityPercent !== null) {
    state.intensity = intensityPercent;
    return intensityPercent;
  }
  if (gearDelta !== 0) {
    state.intensity = Math.max(
      MIN_INTENSITY,
      state.intensity + gearDelta * GEAR_INTENSITY_STEP,
    );
    return state.intensity;
  }
  return DEFAULT_INTENSITY;
}

/**
 * Exact port of Timer Machine Android's TimerSummaryCalculator.
 */
export function calculateTimerSummary(timer: TimerRoutine): TimerSummary {
  const acc: Accumulator = {
    totalDuration: 0,
    activeDuration: 0,
    hardness: 0,
    stepCount: 0,
  };
  const intensityState: IntensityState = { intensity: DEFAULT_INTENSITY };
  const safeLoop = Math.max(1, timer.loop || 1);

  const visitStep = (
    step: StepItem,
    context: GroupContext | null,
    loopIndex: number,
    maxLoop: number,
  ) => {
    if (shouldSkipStep(step.behaviour, loopIndex, maxLoop)) return;

    const length = Math.max(0, step.length);
    acc.totalDuration += length;
    acc.stepCount += 1;

    const info = parseStepLabel(step.label);
    if (info.isWarmUpOrCoolDown || context?.isWarmUpOrCoolDown === true) return;
    if (step.type === 'NOTIFIER' && length < SHORT_NOTIFIER_MS) return;

    const intensity = resolveIntensity(
      info.intensityPercent,
      info.gearDelta,
      intensityState,
    );
    const cadence = info.cadenceRpm ?? context?.cadenceRpm ?? DEFAULT_CADENCE_RPM;
    const isStanding = info.isStanding ?? context?.isStanding ?? false;

    const factor =
      Math.pow(intensity / 100.0, 2) *
      (isStanding ? STANDING_MULTIPLIER : 1.0) *
      (1.0 + CADENCE_COEFFICIENT * Math.pow(cadence - CADENCE_BASELINE_RPM, 2));

    acc.activeDuration += length;
    acc.hardness += (length / 1000.0) * factor;
  };

  const visit = (
    node: StepNode,
    context: GroupContext | null,
    loopIndex: number,
    maxLoop: number,
  ) => {
    if (node.kind === 'step') {
      visitStep(node, context, loopIndex, maxLoop);
      return;
    }

    const info = parseStepLabel(node.name);
    const childContext: GroupContext = {
      cadenceRpm: info.cadenceRpm ?? context?.cadenceRpm ?? null,
      isStanding: info.isStanding ?? context?.isStanding ?? null,
      isWarmUpOrCoolDown:
        info.isWarmUpOrCoolDown || context?.isWarmUpOrCoolDown === true,
    };
    const groupLoops = Math.max(1, node.loop || 1);
    for (let groupLoopIndex = 0; groupLoopIndex < groupLoops; groupLoopIndex++) {
      for (const child of node.steps) {
        visit(child, childContext, groupLoopIndex, groupLoops);
      }
    }
  };

  if (timer.startStep) {
    visitStep(timer.startStep, null, 0, safeLoop);
  }
  for (let loopIndex = 0; loopIndex < safeLoop; loopIndex++) {
    for (const node of timer.steps) {
      visit(node, null, loopIndex, safeLoop);
    }
  }
  if (timer.endStep) {
    visitStep(timer.endStep, null, safeLoop - 1, safeLoop);
  }

  const difficultyFactor =
    acc.activeDuration <= 0 ? 0 : acc.hardness / (acc.activeDuration / 1000.0);

  return {
    id: timer.id,
    name: timer.name,
    folderId: timer.folderId,
    totalDuration: acc.totalDuration,
    activeDuration: acc.activeDuration,
    hardness: acc.hardness,
    difficultyFactor,
    difficultyLevel: difficultyLevelOf(difficultyFactor),
    stepCount: acc.stepCount,
  };
}
