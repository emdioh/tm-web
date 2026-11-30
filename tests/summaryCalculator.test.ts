import { describe, expect, it } from 'vitest';
import { calculateTimerSummary } from '../src/core/summaryCalculator';
import type {
  Behaviour,
  GroupItem,
  StepItem,
  StepNode,
  StepType,
  TimerRoutine,
} from '../src/core/types';

function step(
  label: string,
  length: number,
  type: StepType = 'NORMAL',
  behaviour: Behaviour[] = [],
): StepItem {
  return { kind: 'step', label, length, behaviour, type };
}

function group(name: string, loop: number, steps: StepNode[]): GroupItem {
  return { kind: 'group', name, loop, steps };
}

function timer(opts: {
  loop?: number;
  steps: StepNode[];
  start?: StepItem | null;
  end?: StepItem | null;
}): TimerRoutine {
  return {
    id: '1',
    name: 'Timer',
    loop: opts.loop ?? 1,
    steps: opts.steps,
    startStep: opts.start ?? null,
    endStep: opts.end ?? null,
    more: { showNotif: true, notifCount: true, triggerTimerId: 0 },
    folderId: 0,
  };
}

describe('calculateTimerSummary (port of TimerSummaryCalculatorTest)', () => {
  it('flat effort is one to one', () => {
    const summary = calculateTimerSummary(timer({ steps: [step('', 60_000)] }));
    expect(summary.totalDuration).toBe(60_000);
    expect(summary.activeDuration).toBe(60_000);
    expect(summary.hardness).toBeCloseTo(60.0, 3);
    expect(summary.difficultyFactor).toBeCloseTo(1.0, 3);
  });

  it('intensity is squared', () => {
    const half = calculateTimerSummary(timer({ steps: [step('50%', 60_000)] }));
    expect(half.hardness).toBeCloseTo(15.0, 3);

    const high = calculateTimerSummary(timer({ steps: [step('120%', 60_000)] }));
    expect(high.hardness).toBeCloseTo(86.4, 3);
  });

  it('intensity range uses average', () => {
    const summary = calculateTimerSummary(timer({ steps: [step('30-50%', 60_000)] }));
    expect(summary.hardness).toBeCloseTo(9.6, 3);
  });

  it('cadence parabola', () => {
    const low = calculateTimerSummary(timer({ steps: [step('55 RPM', 60_000)] }));
    expect(low.hardness).toBeCloseTo(65.4, 3);

    const high = calculateTimerSummary(timer({ steps: [step('115 RPM', 60_000)] }));
    expect(high.hardness).toBeCloseTo(65.4, 3);
  });

  it('standing multiplies by 1.12', () => {
    const summary = calculateTimerSummary(timer({ steps: [step('Stand', 60_000)] }));
    expect(summary.hardness).toBeCloseTo(67.2, 3);
  });

  it('warm up and cool down excluded from hardness but not duration', () => {
    const summary = calculateTimerSummary(
      timer({ steps: [step('Warm up', 60_000), step('100%', 60_000)] }),
    );
    expect(summary.totalDuration).toBe(120_000);
    expect(summary.activeDuration).toBe(60_000);
    expect(summary.hardness).toBeCloseTo(60.0, 3);
  });

  it('group name warm up applies to children', () => {
    const g = group('Warmup 90-95 RPM', 1, [step('90%', 60_000)]);
    const summary = calculateTimerSummary(timer({ steps: [g] }));
    expect(summary.totalDuration).toBe(60_000);
    expect(summary.activeDuration).toBe(0);
    expect(summary.hardness).toBeCloseTo(0.0, 3);
  });

  it('short notifier is excluded from hardness but not duration', () => {
    const summary = calculateTimerSummary(
      timer({ steps: [step('End of Run', 10_000, 'NOTIFIER')] }),
    );
    expect(summary.totalDuration).toBe(10_000);
    expect(summary.activeDuration).toBe(0);
    expect(summary.hardness).toBeCloseTo(0.0, 3);
  });

  it('long notifier counts', () => {
    const summary = calculateTimerSummary(
      timer({ steps: [step('End of Run', 20_000, 'NOTIFIER')] }),
    );
    expect(summary.totalDuration).toBe(20_000);
    expect(summary.activeDuration).toBe(20_000);
    expect(summary.hardness).toBeCloseTo(20.0, 3);
  });

  it('timer loop multiplies', () => {
    const summary = calculateTimerSummary(
      timer({ loop: 3, steps: [step('100%', 10_000)] }),
    );
    expect(summary.totalDuration).toBe(30_000);
    expect(summary.hardness).toBeCloseTo(30.0, 3);
  });

  it('group loop multiplies', () => {
    const g = group('Set', 4, [step('100%', 10_000), step('50%', 10_000)]);
    const summary = calculateTimerSummary(timer({ steps: [g] }));
    expect(summary.totalDuration).toBe(80_000);
    expect(summary.hardness).toBeCloseTo(50.0, 3);
  });

  it('step inherits group cadence and can override it', () => {
    const g = group('70 rpm set', 1, [
      step('90%', 60_000),
      step('90% 100 RPM', 60_000),
    ]);
    const summary = calculateTimerSummary(timer({ steps: [g] }));
    const inherited = 60.0 * 0.81 * (1 + 0.0001 * (70 - 85) * (70 - 85));
    const overridden = 60.0 * 0.81 * (1 + 0.0001 * (100 - 85) * (100 - 85));
    expect(summary.hardness).toBeCloseTo(inherited + overridden, 3);
  });

  it('gear ramp is cumulative', () => {
    const g = group('10 Increases', 3, [step('+1 gear', 10_000)]);
    const summary = calculateTimerSummary(timer({ steps: [g] }));
    const expected = 10.0 * (1.21 + 1.44 + 1.69);
    expect(summary.hardness).toBeCloseTo(expected, 3);
  });

  it('explicit intensity resets the gear ramp', () => {
    const g = group('Set', 2, [
      step('50%', 10_000),
      step('+1 gear', 10_000),
      step('+1 gear', 10_000),
    ]);
    const summary = calculateTimerSummary(timer({ steps: [g] }));
    const expected = 2 * 10.0 * (0.25 + 0.36 + 0.49);
    expect(summary.hardness).toBeCloseTo(expected, 3);
  });

  it('start and end steps are included', () => {
    const summary = calculateTimerSummary(
      timer({
        steps: [step('100%', 60_000)],
        start: step('Timer Start', 5_000),
        end: step('Timer End', 5_000),
      }),
    );
    expect(summary.totalDuration).toBe(70_000);
    expect(summary.activeDuration).toBe(70_000);
    expect(summary.hardness).toBeCloseTo(70.0, 3);
  });

  it('skip behaviour excludes iterations', () => {
    const skipLast = step('100%', 10_000, 'NORMAL', [
      { type: 'SKIP', label: '-2' },
    ]);
    const summary = calculateTimerSummary(
      timer({ loop: 3, steps: [skipLast] }),
    );
    expect(summary.totalDuration).toBe(20_000);
    expect(summary.hardness).toBeCloseTo(20.0, 3);
  });

  it('difficulty level bands', () => {
    expect(
      calculateTimerSummary(timer({ steps: [step('80%', 60_000)] })).difficultyLevel,
    ).toBe('EASY');
    expect(
      calculateTimerSummary(timer({ steps: [step('95%', 60_000)] })).difficultyLevel,
    ).toBe('MODERATE');
    expect(
      calculateTimerSummary(timer({ steps: [step('102%', 60_000)] })).difficultyLevel,
    ).toBe('HARD');
    expect(
      calculateTimerSummary(timer({ steps: [step('120%', 60_000)] })).difficultyLevel,
    ).toBe('VERY_HARD');
  });
});
