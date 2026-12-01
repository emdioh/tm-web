import { flattenTimer } from '../core/flattenTimer';
import { formatDurationMs } from '../core/formatters';
import type { FlattenedStep, TimerRoutine } from '../core/types';

export interface ProfileChartOptions {
  /** Compact sparkline for routine cards vs full preview chart */
  compact?: boolean;
  /** Optional width in SVG viewBox units */
  width?: number;
  /** Optional height in SVG viewBox units */
  height?: number;
}

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stepZoneColor(step: FlattenedStep): string {
  if (step.metrics.isWarmUpOrCoolDown) return '#64748b';
  const pct = step.metrics.effectiveIntensity;
  if (pct < 75) return '#22c55e';
  if (pct < 95) return '#38bdf8';
  if (pct <= 106) return '#f59e0b';
  return '#ef4444';
}

/**
 * Renders a crisp inline SVG workout effort profile chart (height = intensity, color = zone,
 * bright top highlight on Standing steps).
 */
export function renderWorkoutProfileSvg(
  routine: TimerRoutine,
  options: ProfileChartOptions = {},
): string {
  const compact = options.compact ?? false;
  const width = options.width ?? (compact ? 320 : 640);
  const height = options.height ?? (compact ? 42 : 124);
  const padTop = compact ? 3 : 10;
  const padBottom = compact ? 2 : 6;
  const usableH = height - padTop - padBottom;

  const steps = flattenTimer(routine);
  const totalMs = steps.reduce((sum, s) => sum + s.length, 0);
  if (steps.length === 0 || totalMs <= 0) {
    return `<svg class="profile-svg${compact ? ' compact' : ''}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"></svg>`;
  }

  const maxObserved = steps.reduce(
    (max, s) => Math.max(max, s.metrics.effectiveIntensity),
    120,
  );
  const maxIntensity = Math.max(125, Math.min(150, Math.ceil(maxObserved / 10) * 10));
  const minIntensity = 25;

  const yForIntensity = (pct: number): number => {
    const clamped = Math.max(minIntensity, Math.min(maxIntensity, pct));
    const norm = (clamped - minIntensity) / (maxIntensity - minIntensity);
    return padTop + usableH * (1 - norm);
  };

  const gap = steps.length > 60 ? 0.4 : compact ? 0.8 : 1.4;
  const bars: string[] = [];

  for (const step of steps) {
    const x = (step.startOffsetMs / totalMs) * width;
    const rawW = (step.length / totalMs) * width;
    const w = Math.max(0.8, rawW - gap);
    const pct = step.metrics.isWarmUpOrCoolDown
      ? (step.metrics.intensityPercent ?? 55)
      : step.metrics.effectiveIntensity;
    const y = yForIntensity(pct);
    const barH = Math.max(3, height - padBottom - y);
    const fill = stepZoneColor(step);
    const title = `${formatDurationMs(step.length)} • ${step.label}`;

    bars.push(
      `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${barH.toFixed(2)}" rx="${compact ? 1 : 2}" fill="${fill}" opacity="${step.metrics.isWarmUpOrCoolDown ? '0.68' : '0.92'}"><title>${escapeAttr(title)}</title></rect>`,
    );

    // Golden cap on Standing segments so climbers/attacks pop visually
    if (step.metrics.isStanding === true) {
      const capH = compact ? 2 : 3.5;
      bars.push(
        `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${capH}" rx="1" fill="#fef08a"></rect>`,
      );
    }
  }

  const thresholdY = yForIntensity(100);
  const refLine = compact
    ? ''
    : `<line x1="0" y1="${thresholdY.toFixed(2)}" x2="${width}" y2="${thresholdY.toFixed(2)}" stroke="rgba(248,250,252,0.28)" stroke-dasharray="4 4" stroke-width="1" />
       <text x="${width - 4}" y="${(thresholdY - 4).toFixed(2)}" text-anchor="end" font-size="10" fill="rgba(248,250,252,0.5)" font-family="ui-monospace, monospace">100%</text>`;

  return `
    <svg class="profile-svg${compact ? ' compact' : ''}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Workout effort profile">
      ${bars.join('')}
      ${refLine}
    </svg>
  `;
}
