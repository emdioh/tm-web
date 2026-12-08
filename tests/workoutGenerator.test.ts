import { describe, expect, it } from 'vitest';
import { flattenTimer } from '../src/core/flattenTimer';
import { exportToYaml, parseRoutinesText } from '../src/core/parsers';
import { calculateTimerSummary } from '../src/core/summaryCalculator';
import type { DifficultyLevel } from '../src/core/types';
import {
  ALLOWED_EFFORTS,
  generateWorkoutRoutine,
  WORKOUT_STYLES,
} from '../src/core/workoutGenerator';
import {
  effortZoneColor,
  normalizedEffortHeight,
  renderStepListProfileSvg,
  renderWorkoutProfileSvg,
} from '../src/ui/profileChart';

describe('generateWorkoutRoutine', () => {
  it('generates a valid workout for every single style and renders an SVG profile', () => {
    for (const style of WORKOUT_STYLES) {
      const routine = generateWorkoutRoutine({
        durationMinutes: 35,
        difficulty: 'HARD',
        styles: [style.id],
        standing: 'some',
        warmupMinutes: 5,
        cooldownMinutes: 5,
        seed: 12345,
      });

      const summary = calculateTimerSummary(routine);
      expect(summary.totalDuration).toBeGreaterThanOrEqual(25 * 60_000);
      expect(summary.totalDuration).toBeLessThanOrEqual(45 * 60_000);
      expect(summary.stepCount).toBeGreaterThan(2);

      // Round-trip through YAML export & re-import cleanly
      const yml = exportToYaml([routine], []);
      const reparsed = parseRoutinesText(yml);
      expect(calculateTimerSummary(reparsed.routines[0]).totalDuration).toBe(
        summary.totalDuration,
      );

      // Renders SVG chart with bars (both color and monochrome elapsed layer)
      const svg = renderWorkoutProfileSvg(routine, { compact: false });
      expect(svg).toContain('<svg');
      expect(svg).toContain('<rect');
      const mono = renderStepListProfileSvg(
        [
          {
            index: 0,
            label: '100% Standing',
            length: 60_000,
            groupTag: null,
            effectiveIntensity: 100,
            isStanding: true,
            isWarmUpOrCoolDown: false,
          },
        ],
        { compact: true, monochrome: true },
      );
      expect(mono).toContain('#748396');
      expect(mono).toContain('#cbd5e1');
    }
  });

  it('gives unlabeled recovery 20% visual intensity and distinct height+color for every effort tier', () => {
    const { routines } = parseRoutinesText(`
name: Android Imported Style
steps:
  - 5m Warm up
  - 4m 100% @85RPM Seated
  - 2m Recovery - 65-70 RPM
  - 2m 120% Standing
  - 2m Rest
`);
    const flat = flattenTimer(routines[0]);
    expect(flat[0].metrics.visualIntensity).toBe(50); // Warm up -> 50%
    expect(flat[1].metrics.visualIntensity).toBe(100);
    expect(flat[2].metrics.visualIntensity).toBe(20); // Unlabeled Recovery -> 20%
    expect(flat[3].metrics.visualIntensity).toBe(120);
    expect(flat[4].metrics.visualIntensity).toBe(20); // Unlabeled Rest -> 20%

    const tiers = [20, 50, 70, 90, 100, 120, 130];
    const colors = tiers.map((pct) => effortZoneColor(pct));
    expect(new Set(colors).size).toBe(tiers.length);

    const heights = tiers.map((pct) => normalizedEffortHeight(pct, 130));
    for (let i = 1; i < heights.length; i++) {
      expect(heights[i]).toBeGreaterThan(heights[i - 1] + 0.08);
    }
  });

  it('mixes multiple selected styles and calibrates to requested difficulty bands', () => {
    const levels: DifficultyLevel[] = ['EASY', 'MODERATE', 'HARD', 'VERY_HARD'];
    for (const level of levels) {
      const routine = generateWorkoutRoutine({
        durationMinutes: 45,
        difficulty: level,
        styles: ['sweet_spot', 'over_unders', 'rolling_hills', 'progressive_build'],
        standing: 'some',
        warmupMinutes: 5,
        cooldownMinutes: 5,
        seed: 4242,
      });

      const summary = calculateTimerSummary(routine);
      expect(summary.difficultyLevel).toBe(level);
      // Warmup + multiple distinct main blocks + cooldown
      expect(routine.steps.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('only emits percentages from the allowed effort set (50, 70, 90, 100, 120, 130)', () => {
    const allowed = new Set<number>(ALLOWED_EFFORTS);
    const levels: DifficultyLevel[] = ['EASY', 'MODERATE', 'HARD', 'VERY_HARD'];
    const pctRe = /(\d+(?:\.\d+)?)\s*%/g;

    for (const style of WORKOUT_STYLES) {
      for (const difficulty of levels) {
        const routine = generateWorkoutRoutine({
          durationMinutes: 40,
          difficulty,
          styles: [style.id],
          standing: 'some',
          warmupMinutes: 5,
          cooldownMinutes: 5,
          seed: 99,
        });
        for (const step of flattenTimer(routine)) {
          let match: RegExpExecArray | null;
          pctRe.lastIndex = 0;
          while ((match = pctRe.exec(step.label)) !== null) {
            const val = parseFloat(match[1]);
            expect(
              allowed.has(val),
              `Unexpected effort ${val}% in "${step.label}" (${style.id}/${difficulty})`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('respects standing=none by omitting standing steps', () => {
    const routine = generateWorkoutRoutine({
      durationMinutes: 40,
      difficulty: 'HARD',
      styles: WORKOUT_STYLES.map((s) => s.id),
      standing: 'none',
      warmupMinutes: 5,
      cooldownMinutes: 5,
      seed: 777,
    });
    const flat = flattenTimer(routine);
    expect(flat.every((s) => s.metrics.isStanding !== true)).toBe(true);
  });

  it('produces reproducible output for a given seed and varies with new seeds', () => {
    const a = generateWorkoutRoutine({
      durationMinutes: 45,
      difficulty: 'MODERATE',
      styles: ['sweet_spot', 'gear_ramp', 'pyramid', 'vo2_max'],
      standing: 'some',
      warmupMinutes: 5,
      cooldownMinutes: 5,
      seed: 101,
    });
    const b = generateWorkoutRoutine({
      durationMinutes: 45,
      difficulty: 'MODERATE',
      styles: ['sweet_spot', 'gear_ramp', 'pyramid', 'vo2_max'],
      standing: 'some',
      warmupMinutes: 5,
      cooldownMinutes: 5,
      seed: 101,
    });
    const c = generateWorkoutRoutine({
      durationMinutes: 45,
      difficulty: 'MODERATE',
      styles: ['sweet_spot', 'gear_ramp', 'pyramid', 'vo2_max'],
      standing: 'some',
      warmupMinutes: 5,
      cooldownMinutes: 5,
      seed: 202,
    });

    expect(a.name).toBe(b.name);
    expect(a.steps).toEqual(b.steps);
    expect(JSON.stringify(a.steps)).not.toBe(JSON.stringify(c.steps));
  });
});
