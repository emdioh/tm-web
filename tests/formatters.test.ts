import { describe, expect, it } from 'vitest';
import { formatFinishTime } from '../src/core/formatters';

describe('formatFinishTime', () => {
  it('computes projected local finish time from remaining ms', () => {
    const base = new Date(2026, 0, 1, 8, 15, 0).getTime();
    const expected = new Date(2026, 0, 1, 9, 0, 0).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(formatFinishTime(45 * 60_000, base)).toBe(expected);
  });

  it('clamps negative remaining time to now', () => {
    const base = new Date(2026, 0, 1, 8, 15, 0).getTime();
    const expected = new Date(base).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(formatFinishTime(-5000, base)).toBe(expected);
  });
});
