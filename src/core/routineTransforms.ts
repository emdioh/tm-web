import type { StepItem, StepNode, TimerRoutine } from './types';
import { ALLOWED_EFFORTS, type AllowedEffort } from './workoutGenerator';

const PCT_RE = /(\d+(?:\.\d+)?)\s*%/;
const RECOVERY_RE = /recovery|easy|float|spin out|reset|descent|warm|cool/i;
const STANDING_RE = /\bstand(?:ing)?\b/gi;

function snapAllowed(val: number): AllowedEffort {
  let closest: AllowedEffort = ALLOWED_EFFORTS[0];
  let best = Math.abs(val - closest);
  for (const e of ALLOWED_EFFORTS) {
    const d = Math.abs(val - e);
    if (d < best) {
      best = d;
      closest = e;
    }
  }
  return closest;
}

function stepAllowed(current: number, direction: 1 | -1): AllowedEffort {
  const snapped = snapAllowed(current);
  const idx = ALLOWED_EFFORTS.indexOf(snapped);
  const nextIdx = Math.max(0, Math.min(ALLOWED_EFFORTS.length - 1, idx + direction));
  return ALLOWED_EFFORTS[nextIdx];
}

function mapStepNodes(
  nodes: StepNode[],
  fn: (step: StepItem, inWarmCool: boolean) => StepItem,
  inWarmCool = false,
): StepNode[] {
  return nodes.map((node) => {
    if (node.kind === 'group') {
      const groupWarmCool = inWarmCool || /warm\s*-?\s*up|cool\s*-?\s*down|warmup|cooldown/i.test(node.name);
      return {
        ...node,
        steps: mapStepNodes(node.steps, fn, groupWarmCool),
      };
    }
    return fn(node, inWarmCool);
  });
}

/**
 * Shifts active (non-warm-up/cool-down, non-recovery) step effort percentages
 * up (+1) or down (-1) one rung along ALLOWED_EFFORTS (50/70/90/100/120/130%).
 */
export function shiftRoutineIntensity(
  routine: TimerRoutine,
  direction: 1 | -1,
): TimerRoutine {
  const transformStep = (step: StepItem, inWarmCool: boolean): StepItem => {
    if (inWarmCool || RECOVERY_RE.test(step.label)) return step;
    const match = PCT_RE.exec(step.label);
    if (!match) return step;
    const current = parseFloat(match[1]);
    const next = stepAllowed(current, direction);
    return {
      ...step,
      label: step.label.replace(PCT_RE, `${next}%`),
    };
  };

  return {
    ...routine,
    steps: mapStepNodes(routine.steps, transformStep),
  };
}

function roundCleanSeconds(seconds: number): number {
  if (seconds <= 15) return 15;
  if (seconds < 60) return Math.max(15, Math.round(seconds / 5) * 5);
  if (seconds < 180) return Math.round(seconds / 15) * 15;
  return Math.round(seconds / 30) * 30;
}

/**
 * Scales step durations by `factor` (e.g. 0.8 shorter, 1.25 longer), rounding to clean intervals.
 * Leaves very short notifier/start/end cues (<=15s) unchanged.
 */
export function scaleRoutineDuration(
  routine: TimerRoutine,
  factor: number,
): TimerRoutine {
  const safeFactor = Math.max(0.5, Math.min(2.0, factor));
  const transformStep = (step: StepItem): StepItem => {
    const sec = step.length / 1000;
    if (sec <= 15 || step.type === 'START' || step.type === 'END') return step;
    const scaled = roundCleanSeconds(sec * safeFactor);
    return {
      ...step,
      length: scaled * 1000,
    };
  };

  return {
    ...routine,
    steps: mapStepNodes(routine.steps, transformStep),
  };
}

/**
 * Replaces Standing cues with Seated across all steps and group names.
 */
export function makeRoutineSeatedOnly(routine: TimerRoutine): TimerRoutine {
  const cleanNodes = (nodes: StepNode[]): StepNode[] =>
    nodes.map((node) => {
      if (node.kind === 'group') {
        return {
          ...node,
          name: node.name.replace(STANDING_RE, 'Seated'),
          steps: cleanNodes(node.steps),
        };
      }
      return {
        ...node,
        label: node.label.replace(STANDING_RE, 'Seated'),
      };
    });

  return {
    ...routine,
    steps: cleanNodes(routine.steps),
    startStep: routine.startStep
      ? {
          ...routine.startStep,
          label: routine.startStep.label.replace(STANDING_RE, 'Seated'),
        }
      : null,
    endStep: routine.endStep
      ? {
          ...routine.endStep,
          label: routine.endStep.label.replace(STANDING_RE, 'Seated'),
        }
      : null,
  };
}
