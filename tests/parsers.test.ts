import { describe, expect, it } from 'vitest';
import { flattenTimer } from '../src/core/flattenTimer';
import {
  exportToTimerMachineJson,
  exportToYaml,
  parseDurationToMs,
  parseRoutinesText,
} from '../src/core/parsers';
import { calculateTimerSummary } from '../src/core/summaryCalculator';

describe('parseDurationToMs', () => {
  it('parses unit strings, colons, and numeric seconds', () => {
    expect(parseDurationToMs('5m')).toBe(300_000);
    expect(parseDurationToMs('1m30s')).toBe(90_000);
    expect(parseDurationToMs('1m 30s')).toBe(90_000);
    expect(parseDurationToMs('45s')).toBe(45_000);
    expect(parseDurationToMs('1h 5m 10s')).toBe(3_910_000);
    expect(parseDurationToMs('1:30')).toBe(90_000);
    expect(parseDurationToMs('1:05:30')).toBe(3_930_000);
    expect(parseDurationToMs(30)).toBe(30_000);
  });
});

describe('YAML & Timer Machine JSON parsing', () => {
  it('parses concise YAML with groups, defaults, and inline modifiers', () => {
    const yamlText = `
name: Sweet Spot Intervals
folder: Cycling
defaults:
  countdown: 5
steps:
  - 5m Warm-up 55% @85RPM Seated
  - repeat: 3
    name: Main Set @90RPM
    steps:
      - 8m 88-92% Seated | half
      - 2m 105% @75RPM Standing
      - 3m Recovery 50% @85RPM Seated (skip: last)
  - 5m Cool-down 50% Seated
`;
    const { routines, folders } = parseRoutinesText(yamlText);
    expect(routines).toHaveLength(1);
    expect(folders).toHaveLength(1);
    expect(folders[0].name).toBe('Cycling');

    const routine = routines[0];
    expect(routine.folderId).toBe(folders[0].id);

    const flat = flattenTimer(routine);
    // 1 warmup + (3 * 3 - 1 skipped recovery) + 1 cooldown = 10 steps
    expect(flat).toHaveLength(10);
    // Warmup 5m + 3*(8+2)m + 2*3m + Cooldown 5m = 46m
    const summary = calculateTimerSummary(routine);
    expect(summary.totalDuration).toBe(46 * 60_000);
    expect(flat[1].halfCue).toBe(true);
    expect(flat[1].countSeconds).toBe(5);
    expect(flat[1].metrics.cadenceRpm).toBe(90); // inherited from group
    expect(flat[1].groupFrames).toEqual([
      { name: 'Main Set @90RPM', loop: 1, totalLoops: 3 },
    ]);
    // 2nd iteration of Main Set starts at index 4 (0=warmup, 1..3=round 1, 4=round 2)
    expect(flat[4].groupFrames).toEqual([
      { name: 'Main Set @90RPM', loop: 2, totalLoops: 3 },
    ]);
  });

  it('tracks nested loop iteration frames accurately', () => {
    const { routines } = parseRoutinesText(`
name: Nested Blocks
repeat: 2
steps:
  - name: Outer Block
    repeat: 2
    steps:
      - name: Sprint Set
        repeat: 3
        steps:
          - 30s Sprint 120% Standing
`);
    const flat = flattenTimer(routines[0]);
    expect(flat).toHaveLength(12);
    // Step index 8: timerLoop 2/2, Outer Block 1/2, Sprint Set 3/3
    expect(flat[8].timerLoop).toBe(2);
    expect(flat[8].timerTotalLoops).toBe(2);
    expect(flat[8].groupFrames).toEqual([
      { name: 'Outer Block', loop: 1, totalLoops: 2 },
      { name: 'Sprint Set', loop: 3, totalLoops: 3 },
    ]);
  });

  it('imports Timer Machine Android JSON backup and round-trips cleanly', () => {
    const androidBackup = JSON.stringify({
      folders: [{ id: 42, name: 'Indoor Bike' }],
      timers: [
        {
          id: 7,
          name: 'VO2 Max 4x4',
          loop: 1,
          folderId: 42,
          startStep: {
            step_type: 'step',
            label: 'Get Ready',
            length: 10000,
            type: 'START',
            behaviour: [{ type: 'COUNT', label: '3', content: '1' }],
          },
          steps: [
            {
              step_type: 'group',
              name: '4x4 Set',
              loop: 4,
              steps: [
                {
                  step_type: 'step',
                  label: '115% @95RPM Seated',
                  length: 240000,
                  type: 'NORMAL',
                  behaviour: [{ type: 'BEEP', content: '2,0', loop: true }],
                },
                {
                  step_type: 'step',
                  label: '50% Recovery',
                  length: 180000,
                  type: 'NORMAL',
                  behaviour: [{ type: 'SKIP', label: '-2' }],
                },
              ],
            },
          ],
        },
      ],
    });

    const parsed = parseRoutinesText(androidBackup);
    expect(parsed.folders).toEqual([{ id: 42, name: 'Indoor Bike' }]);
    expect(parsed.routines).toHaveLength(1);
    const flat = flattenTimer(parsed.routines[0]);
    // 1 start + 4 work + 3 recovery = 8 steps
    expect(flat).toHaveLength(8);
    expect(flat[1].beepOnStart).toBe(true);
    expect(flat[1].beepCount).toBe(2);

    // Round-trip back to Timer Machine JSON
    const jsonOut = exportToTimerMachineJson(parsed.routines, parsed.folders);
    const reparsed = parseRoutinesText(jsonOut);
    expect(calculateTimerSummary(reparsed.routines[0]).totalDuration).toBe(
      calculateTimerSummary(parsed.routines[0]).totalDuration,
    );

    // Round-trip via YAML
    const yamlOut = exportToYaml(parsed.routines, parsed.folders);
    const fromYaml = parseRoutinesText(yamlOut);
    expect(calculateTimerSummary(fromYaml.routines[0]).totalDuration).toBe(
      calculateTimerSummary(parsed.routines[0]).totalDuration,
    );
  });
});
