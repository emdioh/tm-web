import type { StepLabelInfo } from './types';

const INTENSITY_RANGE_RE = /(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*%/i;
const INTENSITY_RE = /(\d+(?:\.\d+)?)\s*%/i;
const CADENCE_RANGE_RE = /(\d+)\s*(?:-|–|to)\s*(\d+)\s*rpm/i;
const CADENCE_RE = /(\d+)\s*\+?\s*rpm/i;
const STANDING_RE = /\bstand(?:ing)?\b/i;
const SEATED_RE = /\b(?:sit|seated|seat)\b/i;
const SPRINT_RE = /\bsprint/i;
const GEAR_ADD_RE = /add\s+(?:one|1)\s+gear/i;
const GEAR_PLUS_RE = /\+\s*(\d+)\s*gear/i;
const GEAR_DROP_RE = /drop\s+(\d+)\s+gears?/i;
const WARM_UP_OR_COOL_DOWN_RE = /warm\s*-?\s*up|warmup|cool\s*-?\s*down|cooldown/i;
const RECOVERY_LABEL_RE =
  /\b(?:recovery|recover|rest|easy|float|spin\s*out|break|stretch|get\s*ready)\b/i;

export const SPRINT_RPM = 110.0;

export function isRecoveryLabel(label: string): boolean {
  return RECOVERY_LABEL_RE.test(label);
}

export function parseIntensity(label: string): number | null {
  const range = INTENSITY_RANGE_RE.exec(label);
  if (range) {
    return (parseFloat(range[1]) + parseFloat(range[2])) / 2.0;
  }
  const single = INTENSITY_RE.exec(label);
  if (single) {
    const val = parseFloat(single[1]);
    return Number.isNaN(val) ? null : val;
  }
  return null;
}

export function parseCadence(label: string): number | null {
  const range = CADENCE_RANGE_RE.exec(label);
  if (range) {
    return (parseFloat(range[1]) + parseFloat(range[2])) / 2.0;
  }
  const single = CADENCE_RE.exec(label);
  if (single) {
    const val = parseFloat(single[1]);
    return Number.isNaN(val) ? null : val;
  }
  return SPRINT_RE.test(label) ? SPRINT_RPM : null;
}

function parseStanding(label: string): boolean | null {
  if (STANDING_RE.test(label)) return true;
  if (SEATED_RE.test(label)) return false;
  return null;
}

function parseGearDelta(label: string): number {
  if (GEAR_ADD_RE.test(label)) return 1;
  const plus = GEAR_PLUS_RE.exec(label);
  if (plus) return parseInt(plus[1], 10);
  const drop = GEAR_DROP_RE.exec(label);
  if (drop) return -parseInt(drop[1], 10);
  return 0;
}

/**
 * Exact port of Timer Machine Android's StepLabelParser.
 */
export function parseStepLabel(label: string): StepLabelInfo {
  const intensityPercent = parseIntensity(label);
  const isStanding = parseStanding(label);
  return {
    intensityPercent,
    cadenceRpm: parseCadence(label),
    isStanding,
    gearDelta: intensityPercent !== null || isStanding === true ? 0 : parseGearDelta(label),
    isWarmUpOrCoolDown: WARM_UP_OR_COOL_DOWN_RE.test(label),
  };
}
