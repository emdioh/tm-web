import type { DifficultyLevel } from './types';

export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatDurationShort(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);
  return parts.join(' ');
}

export function formatFinishTime(remainingMs: number, nowMs = Date.now()): string {
  const finishDate = new Date(nowMs + Math.max(0, remainingMs));
  return finishDate.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDifficultyLabel(level: DifficultyLevel): string {
  switch (level) {
    case 'EASY':
      return 'Easy';
    case 'MODERATE':
      return 'Moderate';
    case 'HARD':
      return 'Hard';
    case 'VERY_HARD':
      return 'Very Hard';
  }
}

export function difficultyClass(level: DifficultyLevel): string {
  switch (level) {
    case 'EASY':
      return 'diff-easy';
    case 'MODERATE':
      return 'diff-moderate';
    case 'HARD':
      return 'diff-hard';
    case 'VERY_HARD':
      return 'diff-very-hard';
  }
}
