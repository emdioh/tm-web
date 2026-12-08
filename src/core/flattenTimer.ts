import { isRecoveryLabel, parseStepLabel } from './stepLabelParser';
import {
  DEFAULT_INTENSITY,
  GEAR_INTENSITY_STEP,
  MIN_INTENSITY,
  SHORT_NOTIFIER_MS,
  shouldSkipStep,
} from './summaryCalculator';
import type {
  Behaviour,
  FlattenedStep,
  StepItem,
  StepNode,
  TimerRoutine,
} from './types';

interface GroupFrame {
  name: string;
  loopIndex: number;
  maxLoop: number;
  cadenceRpm: number | null;
  isStanding: boolean | null;
  isWarmUpOrCoolDown: boolean;
}

function parseCountSeconds(behaviour: Behaviour[]): number {
  const b = behaviour.find((item) => item.type === 'COUNT');
  if (!b) return 0;
  const raw = (b.label ?? '').trim();
  if (raw === '') return 5; // Timer Machine CountAction.DEFAULT_TIMES
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed < 0 ? 5 : parsed;
}

function parseBeepConfig(behaviour: Behaviour[]): { enabled: boolean; count: number } {
  const b = behaviour.find((item) => item.type === 'BEEP');
  if (!b) return { enabled: false, count: 0 };
  const parts = (b.content ?? '').split(',');
  const count = parseInt(parts[0] ?? '0', 10);
  return {
    enabled: true,
    count: Number.isNaN(count) || count <= 0 ? 1 : count,
  };
}

/**
 * Expands a TimerRoutine into a flat, ordered list of steps ready for execution.
 * Honors startStep, endStep, nested Group loops, SKIP rules, and inherited cycling cues.
 */
export function flattenTimer(timer: TimerRoutine): FlattenedStep[] {
  const result: FlattenedStep[] = [];
  const safeLoop = Math.max(1, timer.loop || 1);
  let cursorMs = 0;
  let runningIntensity = DEFAULT_INTENSITY;
  let currentBlockIndex = 0;

  const pushStep = (
    step: StepItem,
    frames: GroupFrame[],
    timerLoop: number,
    loopIndex: number,
    maxLoop: number,
    blockIndex: number,
  ) => {
    if (shouldSkipStep(step.behaviour, loopIndex, maxLoop)) return;

    const length = Math.max(0, step.length);
    const info = parseStepLabel(step.label);

    let inheritedCadence: number | null = null;
    let inheritedStanding: boolean | null = null;
    let inheritedWarmup = false;
    for (const frame of frames) {
      if (frame.cadenceRpm !== null) inheritedCadence = frame.cadenceRpm;
      if (frame.isStanding !== null) inheritedStanding = frame.isStanding;
      if (frame.isWarmUpOrCoolDown) inheritedWarmup = true;
    }

    const isWarmUpOrCoolDown = info.isWarmUpOrCoolDown || inheritedWarmup;
    const isRecovery = isRecoveryLabel(step.label);
    let effectiveIntensity = DEFAULT_INTENSITY;
    if (info.intensityPercent !== null) {
      runningIntensity = info.intensityPercent;
      effectiveIntensity = info.intensityPercent;
    } else if (info.gearDelta !== 0) {
      runningIntensity = Math.max(
        MIN_INTENSITY,
        runningIntensity + info.gearDelta * GEAR_INTENSITY_STEP,
      );
      effectiveIntensity = runningIntensity;
    }

    // Visual effort for profile charts:
    // - Short notifiers / start / end cues -> 20%
    // - Explicit % or gear ramp -> use exact resolved intensity
    // - Unlabeled Recovery / Rest / Easy -> 20% (lowest bar)
    // - Unlabeled Warm-up -> 50%; Cool-down -> 30%
    let visualIntensity = effectiveIntensity;
    if (
      (step.type === 'NOTIFIER' && length < SHORT_NOTIFIER_MS) ||
      step.type === 'START' ||
      step.type === 'END'
    ) {
      visualIntensity = info.intensityPercent ?? 20;
    } else if (info.intensityPercent === null && info.gearDelta === 0) {
      if (isRecovery) {
        visualIntensity = 20;
      } else if (isWarmUpOrCoolDown) {
        const isCoolDown = /cool\s*-?\s*down|cooldown/i.test(step.label) ||
          frames.some((f) => /cool\s*-?\s*down|cooldown/i.test(f.name));
        visualIntensity = isCoolDown ? 30 : 50;
      }
    }

    const beep = parseBeepConfig(step.behaviour);
    const nearestGroup = frames.length > 0 ? frames[frames.length - 1] : null;

    result.push({
      index: result.length,
      blockIndex,
      label: step.label || (step.type === 'START' ? 'Start' : step.type === 'END' ? 'Finish' : `Step ${result.length + 1}`),
      length,
      type: step.type,
      behaviour: step.behaviour,
      startOffsetMs: cursorMs,
      endOffsetMs: cursorMs + length,
      timerLoop,
      timerTotalLoops: safeLoop,
      groupName: nearestGroup ? nearestGroup.name : null,
      groupLoop: nearestGroup ? nearestGroup.loopIndex + 1 : 0,
      groupTotalLoops: nearestGroup ? nearestGroup.maxLoop : 0,
      groupFrames: frames.map((f) => ({
        name: f.name,
        loop: f.loopIndex + 1,
        totalLoops: f.maxLoop,
      })),
      groupPath: frames.map((f) => f.name).filter(Boolean),
      metrics: {
        intensityPercent: info.intensityPercent,
        effectiveIntensity,
        visualIntensity,
        cadenceRpm: info.cadenceRpm ?? inheritedCadence,
        isStanding: info.isStanding ?? inheritedStanding,
        gearDelta: info.gearDelta,
        isWarmUpOrCoolDown,
        isRecovery,
      },
      halt: step.behaviour.some((b) => b.type === 'HALT'),
      halfCue: step.behaviour.some((b) => b.type === 'HALF'),
      countSeconds: parseCountSeconds(step.behaviour),
      beepOnStart: beep.enabled,
      beepCount: beep.count,
    });

    cursorMs += length;
  };

  const visit = (
    node: StepNode,
    frames: GroupFrame[],
    timerLoop: number,
    loopIndex: number,
    maxLoop: number,
    blockIndex: number,
  ) => {
    if (node.kind === 'step') {
      pushStep(node, frames, timerLoop, loopIndex, maxLoop, blockIndex);
      return;
    }

    const info = parseStepLabel(node.name);
    const groupLoops = Math.max(1, node.loop || 1);
    for (let g = 0; g < groupLoops; g++) {
      const frame: GroupFrame = {
        name: node.name,
        loopIndex: g,
        maxLoop: groupLoops,
        cadenceRpm: info.cadenceRpm,
        isStanding: info.isStanding,
        isWarmUpOrCoolDown: info.isWarmUpOrCoolDown,
      };
      const nextFrames = [...frames, frame];
      for (const child of node.steps) {
        visit(child, nextFrames, timerLoop, g, groupLoops, blockIndex);
      }
    }
  };

  if (timer.startStep) {
    pushStep(timer.startStep, [], 1, 0, safeLoop, currentBlockIndex++);
  }
  for (let i = 0; i < safeLoop; i++) {
    for (const node of timer.steps) {
      visit(node, [], i + 1, i, safeLoop, currentBlockIndex++);
    }
  }
  if (timer.endStep) {
    pushStep(timer.endStep, [], safeLoop, safeLoop - 1, safeLoop, currentBlockIndex++);
  }

  return result;
}
