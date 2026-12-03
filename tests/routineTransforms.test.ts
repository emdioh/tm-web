import { describe, expect, it } from 'vitest';
import { flattenTimer } from '../src/core/flattenTimer';
import { parseRoutinesText } from '../src/core/parsers';
import {
  makeRoutineSeatedOnly,
  scaleRoutineDuration,
  shiftRoutineIntensity,
} from '../src/core/routineTransforms';
import { calculateTimerSummary } from '../src/core/summaryCalculator';

describe('routineTransforms', () => {
  const sample = () =>
    parseRoutinesText(`
name: Sample Climb
steps:
  - 5m Warm-up 50% @85RPM Seated
  - repeat: 2
    name: Climb Block
    steps:
      - 4m Climb 90% @75RPM Seated
      - 1m Summit 100% @70RPM Standing
      - 2m Recovery 50% @85RPM Seated | skip=last
  - 5m Cool-down 50% Seated
`).routines[0];

  it('shifts active step intensities along the discrete effort ladder without touching warmup/recovery', () => {
    const harder = shiftRoutineIntensity(sample(), 1);
    const flatHarder = flattenTimer(harder);
    expect(flatHarder[0].label).toContain('50%'); // Warm-up untouched
    expect(flatHarder[1].label).toContain('100%'); // 90% -> 100%
    expect(flatHarder[2].label).toContain('120%'); // 100% -> 120%
    expect(flatHarder[3].label).toContain('50%'); // Recovery untouched

    const easier = shiftRoutineIntensity(sample(), -1);
    const flatEasier = flattenTimer(easier);
    expect(flatEasier[1].label).toContain('70%'); // 90% -> 70%
    expect(flatEasier[2].label).toContain('90%'); // 100% -> 90%
  });

  it('scales routine durations cleanly', () => {
    const base = sample();
    const baseDur = calculateTimerSummary(base).totalDuration;

    const shorter = scaleRoutineDuration(base, 0.8);
    expect(calculateTimerSummary(shorter).totalDuration).toBeLessThan(baseDur);

    const longer = scaleRoutineDuration(base, 1.25);
    expect(calculateTimerSummary(longer).totalDuration).toBeGreaterThan(baseDur);
  });

  it('strips standing cues cleanly', () => {
    const seated = makeRoutineSeatedOnly(sample());
    const flat = flattenTimer(seated);
    expect(flat.every((s) => s.metrics.isStanding !== true)).toBe(true);
  });
});
