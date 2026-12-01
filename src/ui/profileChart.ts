import { flattenTimer } from '../core/flattenTimer';
import { formatDurationMs } from '../core/formatters';
import type { StepListItem } from '../core/timerEngine';
import type { TimerRoutine } from '../core/types';

export interface ProfileChartOptions {
  /** Compact sparkline for routine cards vs full preview chart */
  compact?: boolean;
  /** Render monochrome greyscale bars (used for elapsed portion of live effort progress) */
  monochrome?: boolean;
  /** Optional width in SVG viewBox units */
  width?: number;
  /** Optional height in SVG viewBox units */
  height?: number;
}

interface ChartBarInput {
  label: string;
  length: number;
  startOffsetMs: number;
  effectiveIntensity: number;
  isStanding: boolean;
  isWarmUpOrCoolDown: boolean;
}

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function zoneColor(bar: ChartBarInput, monochrome: boolean): string {
  if (monochrome) {
    if (bar.isWarmUpOrCoolDown) return '#3b4252';
    const pct = bar.effectiveIntensity;
    if (pct < 75) return '#4b5563';
    if (pct < 95) return '#5c6675';
    if (pct <= 106) return '#6b7280';
    return '#7c8594';
  }
  if (bar.isWarmUpOrCoolDown) return '#64748b';
  const pct = bar.effectiveIntensity;
  if (pct < 75) return '#22c55e';
  if (pct < 95) return '#38bdf8';
  if (pct <= 106) return '#f59e0b';
  return '#ef4444';
}

function renderBarsSvg(
  barInputs: ChartBarInput[],
  options: ProfileChartOptions = {},
): string {
  const compact = options.compact ?? false;
  const monochrome = options.monochrome ?? false;
  const width = options.width ?? (compact ? 320 : 640);
  const height = options.height ?? (compact ? 42 : 124);
  const padTop = compact ? 3 : 10;
  const padBottom = compact ? 2 : 6;
  const usableH = height - padTop - padBottom;

  const totalMs = barInputs.reduce((sum, s) => sum + s.length, 0);
  if (barInputs.length === 0 || totalMs <= 0) {
    return `<svg class="profile-svg${compact ? ' compact' : ''}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"></svg>`;
  }

  const maxObserved = barInputs.reduce(
    (max, s) => Math.max(max, s.effectiveIntensity),
    120,
  );
  const maxIntensity = Math.max(125, Math.min(150, Math.ceil(maxObserved / 10) * 10));
  const minIntensity = 25;

  const yForIntensity = (pct: number): number => {
    const clamped = Math.max(minIntensity, Math.min(maxIntensity, pct));
    const norm = (clamped - minIntensity) / (maxIntensity - minIntensity);
    return padTop + usableH * (1 - norm);
  };

  const gap = barInputs.length > 60 ? 0.4 : compact ? 0.8 : 1.4;
  const bars: string[] = [];

  for (const step of barInputs) {
    const x = (step.startOffsetMs / totalMs) * width;
    const rawW = (step.length / totalMs) * width;
    const w = Math.max(0.8, rawW - gap);
    const y = yForIntensity(step.effectiveIntensity);
    const barH = Math.max(3, height - padBottom - y);
    const fill = zoneColor(step, monochrome);
    const title = `${formatDurationMs(step.length)} • ${step.label}`;
    const opacity = monochrome ? '0.78' : step.isWarmUpOrCoolDown ? '0.68' : '0.92';

    bars.push(
      `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${barH.toFixed(2)}" rx="${compact ? 1 : 2}" fill="${fill}" opacity="${opacity}"><title>${escapeAttr(title)}</title></rect>`,
    );

    if (step.isStanding) {
      const capH = compact ? 2 : 3.5;
      const capFill = monochrome ? '#9ca3af' : '#fef08a';
      bars.push(
        `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${capH}" rx="1" fill="${capFill}"></rect>`,
      );
    }
  }

  const thresholdY = yForIntensity(100);
  const refLine =
    compact || monochrome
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

/**
 * Renders a crisp inline SVG workout effort profile chart from a TimerRoutine.
 */
export function renderWorkoutProfileSvg(
  routine: TimerRoutine,
  options: ProfileChartOptions = {},
): string {
  const steps = flattenTimer(routine);
  const inputs: ChartBarInput[] = steps.map((s) => ({
    label: s.label,
    length: s.length,
    startOffsetMs: s.startOffsetMs,
    effectiveIntensity: s.metrics.isWarmUpOrCoolDown
      ? (s.metrics.intensityPercent ?? 55)
      : s.metrics.effectiveIntensity,
    isStanding: s.metrics.isStanding === true,
    isWarmUpOrCoolDown: s.metrics.isWarmUpOrCoolDown,
  }));
  return renderBarsSvg(inputs, options);
}

/**
 * Renders a crisp inline SVG effort profile from a RunnerSnapshot's lightweight stepList.
 */
export function renderStepListProfileSvg(
  items: StepListItem[],
  options: ProfileChartOptions = {},
): string {
  let cursor = 0;
  const inputs: ChartBarInput[] = items.map((item) => {
    const startOffsetMs = cursor;
    cursor += item.length;
    return {
      label: item.label,
      length: item.length,
      startOffsetMs,
      effectiveIntensity: item.effectiveIntensity ?? 100,
      isStanding: item.isStanding === true,
      isWarmUpOrCoolDown: item.isWarmUpOrCoolDown === true,
    };
  });
  return renderBarsSvg(inputs, options);
}
