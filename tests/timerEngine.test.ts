import { describe, expect, it } from 'vitest';
import { parseRoutinesText } from '../src/core/parsers';
import { TimerEngine, type RunnerSoundEvent } from '../src/core/timerEngine';

describe('TimerEngine', () => {
  it('advances across steps, emits countdown, halfway, halt, and finished cues', () => {
    const { routines } = parseRoutinesText(`
name: Test Workout
steps:
  - 10s Hard 110% | half, count: 3
  - 4s Hold | halt
  - 5s Final Sprint
`);
    const sounds: RunnerSoundEvent[] = [];
    const engine = new TimerEngine({
      defaultCountdownSeconds: 0,
      defaultStepBeep: true,
      onSound: (ev) => sounds.push(ev),
    });

    engine.load(routines[0], false);
    expect(engine.getSnapshot().status).toBe('paused');
    expect(engine.getSnapshot().currentStep?.label).toBe('Hard 110%');
    expect(engine.getSnapshot().stepList.map((s) => s.label)).toEqual([
      'Hard 110%',
      'Hold',
      'Final Sprint',
    ]);

    engine.start();
    expect(sounds[0]?.type).toBe('step_start');

    // Advance 5s -> triggers halfway
    engine.tick(5000);
    expect(sounds.some((s) => s.type === 'halfway')).toBe(true);

    // Advance 2.5s -> 2.5s left -> triggers countdown 3
    engine.tick(2500);
    // Advance 1s -> 1.5s left -> triggers countdown 2
    engine.tick(1000);
    // Advance 1s -> 0.5s left -> triggers countdown 1
    engine.tick(1000);
    const countdowns = sounds
      .filter((s): s is Extract<RunnerSoundEvent, { type: 'countdown' }> => s.type === 'countdown')
      .map((s) => s.secondsLeft);
    expect(countdowns).toEqual([3, 2, 1]);

    // Advance 0.5s -> moves to step 2 (Hold | halt)
    engine.tick(500);
    expect(engine.getSnapshot().stepIndex).toBe(1);
    expect(engine.getSnapshot().status).toBe('running');

    // Advance 4s -> halts at end of step 2
    engine.tick(4000);
    expect(engine.getSnapshot().status).toBe('halted');
    expect(sounds.some((s) => s.type === 'halted')).toBe(true);

    // Resume from halt -> enters step 3
    engine.continueFromHalt();
    expect(engine.getSnapshot().stepIndex).toBe(2);
    expect(engine.getSnapshot().status).toBe('running');

    // Add 5s and finish
    engine.addTime(5000);
    expect(engine.getSnapshot().stepRemainingMs).toBe(10000);
    engine.tick(10000);
    expect(engine.getSnapshot().status).toBe('finished');
    expect(sounds.some((s) => s.type === 'finished')).toBe(true);

    engine.destroy();
  });

  it('skips forward and backward across top-level groups and restores state via loadAtState', () => {
    const { routines } = parseRoutinesText(`
name: Grouped Workout
steps:
  - name: Warm-up
    repeat: 1
    steps:
      - 60s Easy 50%
      - 60s Spin 70%
  - name: Main Set
    repeat: 2
    steps:
      - 120s Work 100%
      - 60s Rest 50%
  - 60s Cool-down 50%
`);
    const engine = new TimerEngine({ defaultCountdownSeconds: 0 });
    engine.load(routines[0], true);

    // Block 0 (Warm-up: indices 0, 1) -> nextGroup jumps straight to Block 1 (Main Set: index 2)
    expect(engine.getSnapshot().stepIndex).toBe(0);
    engine.nextGroup();
    expect(engine.getSnapshot().stepIndex).toBe(2);
    expect(engine.getSnapshot().currentStep?.groupName).toBe('Main Set');

    // Step inside Main Set (index 3) -> nextGroup jumps straight past all repeats to Cool-down (index 6)
    engine.nextStep();
    expect(engine.getSnapshot().stepIndex).toBe(3);
    engine.nextGroup();
    expect(engine.getSnapshot().stepIndex).toBe(6);
    expect(engine.getSnapshot().currentStep?.label).toBe('Cool-down 50%');

    // prevGroup from start of Cool-down goes back to start of Main Set (index 2)
    engine.prevGroup();
    expect(engine.getSnapshot().stepIndex).toBe(2);

    // loadAtState restores exact step, remaining ms, and paused/running status
    const restored = engine.loadAtState(routines[0], {
      stepIndex: 4,
      stepRemainingMs: 45_000,
      status: 'paused',
    });
    expect(restored.stepIndex).toBe(4);
    expect(restored.stepRemainingMs).toBe(45_000);
    expect(restored.status).toBe('paused');

    engine.destroy();
  });
});
