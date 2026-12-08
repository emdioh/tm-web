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
  visualIntensity: number;
  isStanding: boolean;
  isWarmUpOrCoolDown: boolean;
  isRecovery: boolean;
}

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Distinct 7-tier color palette so every effort band (Recovery/20%, 50%, 70%, 90%, 100%, 120%, 130%)
 * is immediately distinguishable at a glance.
 */
export function effortZoneColor(
  pct: number,
  opts: { isWarmUpOrCoolDown?: boolean; isRecovery?: boolean; monochrome?: boolean } = {},
): string {
  const { isWarmUpOrCoolDown = false, isRecovery = false, monochrome = false } = opts;

  if (monochrome) {
    if (isWarmUpOrCoolDown || pct < 45) return '#374151';
    if (pct < 65) return '#475569';
    if (pct < 82) return '#526071';
    if (pct < 96) return '#64748b';
    if (pct < 110) return '#748396';
    if (pct < 125) return '#8593a6';
    return '#94a3b8';
  }

  // Warm-up / cool-down & very-low recovery (<45%, e.g. unlabeled Recovery = 20%)
  if (isWarmUpOrCoolDown) return '#64748b';
  if (pct < 45 || (isRecovery && pct <= 45)) return '#475569';
  // ~50% Easy / Recovery
  if (pct < 65) return '#22c55e';
  // ~70% Endurance
  if (pct < 82) return '#38bdf8';
  // ~90% Tempo / Sweet Spot
  if (pct < 96) return '#eab308';
  // ~100% Threshold
  if (pct < 110) return '#f97316';
  // ~120% VO2 Max
  if (pct < 125) return '#ef4444';
  // >=125% (130%+) Sprint / Max
  return '#d946ef';
}

/**
 * Maps effort intensity (20%..130%+) to a normalized bar height [0.10 .. 1.00]
 * with clear visual separation across every tier (20%, 50%, 70%, 90%, 100%, 120%, 130%).
 */
export function normalizedEffortHeight(pct: number, maxIntensity: number): number {
  const minVal = 15;
  const clamped = Math.max(minVal, Math.min(maxIntensity, pct));
  const linear = (clamped - minVal) / (maxIntensity - minVal);
  // Slight convex curve so high zones (90 / 100 / 120 / 130%) separate clearly
  // while low recovery (20%) stays visibly low (~12% height)
  const curved = 0.1 + 0.9 * Math.pow(linear, 1.15);
  return Math.max(0.1, Math.min(1, curved));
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
    (max, s) => Math.max(max, s.visualIntensity),
    130,
  );
  const maxIntensity = Math.max(130, Math.min(150, Math.ceil(maxObserved / 10) * 10));

  const yForIntensity = (pct: number): number => {
    const norm = normalizedEffortHeight(pct, maxIntensity);
    return padTop + usableH * (1 - norm);
  };

  const gap = barInputs.length > 60 ? 0.4 : compact ? 0.8 : 1.4;
  const bars: string[] = [];

  for (const step of barInputs) {
    const x = (step.startOffsetMs / totalMs) * width;
    const rawW = (step.length / totalMs) * width;
    const w = Math.max(0.8, rawW - gap);
    const y = yForIntensity(step.visualIntensity);
    const barH = Math.max(3, height - padBottom - y);
    const fill = effortZoneColor(step.visualIntensity, {
      isWarmUpOrCoolDown: step.isWarmUpOrCoolDown,
      isRecovery: step.isRecovery,
      monochrome,
    });
    const title = `${formatDurationMs(step.length)} • ${step.label}`;
    const opacity = monochrome
      ? '0.8'
      : step.isWarmUpOrCoolDown || step.visualIntensity < 45
        ? '0.78'
        : '0.94';

    bars.push(
      `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${barH.toFixed(2)}" rx="${compact ? 1 : 2}" fill="${fill}" opacity="${opacity}"><title>${escapeAttr(title)}</title></rect>`,
    );

    if (step.isStanding) {
      const capH = compact ? 2 : 3.5;
      const capFill = monochrome ? '#cbd5e1' : '#fef08a';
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
    visualIntensity: s.metrics.visualIntensity,
    isStanding: s.metrics.isStanding === true,
    isWarmUpOrCoolDown: s.metrics.isWarmUpOrCoolDown,
    isRecovery: s.metrics.isRecovery,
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
      visualIntensity: item.effectiveIntensity ?? 100,
      isStanding: item.isStanding === true,
      isWarmUpOrCoolDown: item.isWarmUpOrCoolDown === true,
      isRecovery: item.isRecovery === true,
    };
  });
  return renderBarsSvg(inputs, options);
}
