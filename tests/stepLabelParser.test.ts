import { describe, expect, it } from 'vitest';
import { parseStepLabel } from '../src/core/stepLabelParser';

describe('parseStepLabel (port of StepLabelParserTest)', () => {
  it('parses intensity', () => {
    expect(parseStepLabel('100%').intensityPercent).toBe(100);
    expect(parseStepLabel('90% effort').intensityPercent).toBe(90);
    expect(parseStepLabel('5m @ 90% (100 RPM)').intensityPercent).toBe(90);
    expect(parseStepLabel('130% Same gear (RPM🆙)').intensityPercent).toBe(130);
  });

  it('uses average for intensity range', () => {
    expect(parseStepLabel('30-50% effort').intensityPercent).toBe(40);
    expect(parseStepLabel('20 - 50 %').intensityPercent).toBe(35);
  });

  it('returns null when intensity is unspecified', () => {
    expect(parseStepLabel('recovery').intensityPercent).toBeNull();
    expect(parseStepLabel('Seated').intensityPercent).toBeNull();
  });

  it('parses cadence', () => {
    expect(parseStepLabel('85 RPM').cadenceRpm).toBe(85);
    expect(parseStepLabel('120% 110rpm').cadenceRpm).toBe(110);
    expect(parseStepLabel('120% @ 110+ rpm').cadenceRpm).toBe(110);
    expect(parseStepLabel('+1 Gear >=85 RPM').cadenceRpm).toBe(85);
    expect(parseStepLabel('5m @ 90% (100 RPM)').cadenceRpm).toBe(100);
    expect(parseStepLabel('Sprint').cadenceRpm).toBe(110);
  });

  it('uses average for cadence range', () => {
    expect(parseStepLabel('(90-100 RPM)').cadenceRpm).toBe(95);
    expect(parseStepLabel('Warmup 90-95 RPM').cadenceRpm).toBe(92.5);
    expect(parseStepLabel('2m Recovery - 65-70 RPM').cadenceRpm).toBe(67.5);
  });

  it('returns null when cadence is unspecified', () => {
    expect(parseStepLabel('recovery').cadenceRpm).toBeNull();
  });

  it('parses position', () => {
    expect(parseStepLabel('Stand').isStanding).toBe(true);
    expect(parseStepLabel('Standing 100% @70RPM').isStanding).toBe(true);
    expect(parseStepLabel('Stand (+2 gear)').isStanding).toBe(true);
    expect(parseStepLabel('Sit').isStanding).toBe(false);
    expect(parseStepLabel('Seated 90%').isStanding).toBe(false);
    expect(parseStepLabel('recovery').isStanding).toBeNull();
  });

  it('parses gear ramps', () => {
    expect(parseStepLabel('+1 Gear').gearDelta).toBe(1);
    expect(parseStepLabel('add one gear').gearDelta).toBe(1);
    expect(parseStepLabel('Add 1 gear').gearDelta).toBe(1);
    expect(parseStepLabel('Start at 10, +1 gear').gearDelta).toBe(1);
    expect(parseStepLabel('+1 gear 90 RPM').gearDelta).toBe(1);
    expect(parseStepLabel('Drop 3 gears 85RPM').gearDelta).toBe(-3);
    expect(parseStepLabel('Gear 10').gearDelta).toBe(0);
  });

  it('treats gear count as annotation when intensity or standing is present', () => {
    expect(parseStepLabel('90% - 2 gears').gearDelta).toBe(0);
    expect(parseStepLabel('90% -1 gear 90 RPM').gearDelta).toBe(0);
    expect(parseStepLabel('Stand 100% (+3 gears)').gearDelta).toBe(0);
    expect(parseStepLabel('standing +2G').gearDelta).toBe(0);
    expect(parseStepLabel('Stand (+2 gear)').gearDelta).toBe(0);
  });

  it('detects warm up and cool down', () => {
    expect(parseStepLabel('Warm up').isWarmUpOrCoolDown).toBe(true);
    expect(parseStepLabel('warmup').isWarmUpOrCoolDown).toBe(true);
    expect(parseStepLabel('5m Warmup').isWarmUpOrCoolDown).toBe(true);
    expect(parseStepLabel('Cool down').isWarmUpOrCoolDown).toBe(true);
    expect(parseStepLabel('Cooldown').isWarmUpOrCoolDown).toBe(true);
    expect(parseStepLabel('3m Cool Down').isWarmUpOrCoolDown).toBe(true);
    expect(parseStepLabel('Cool down/Stretch').isWarmUpOrCoolDown).toBe(true);
    expect(parseStepLabel('Recovery').isWarmUpOrCoolDown).toBe(false);
  });
});
