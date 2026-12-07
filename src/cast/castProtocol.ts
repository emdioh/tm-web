import type { RunnerSnapshot, RunnerStatus } from '../core/timerEngine';
import type { TimerRoutine } from '../core/types';

export const CUSTOM_CAST_NAMESPACE = 'urn:x-cast:dev.tmweb.timer';
export const DASHCAST_APP_ID = '84912283';
export const DASHCAST_NAMESPACE = 'urn:x-cast:com.madmod.dashcast';

export type CastCommand =
  | {
      type: 'LOAD_ROUTINE';
      routine: TimerRoutine;
      autoStart: boolean;
      defaultCountdownSeconds: number;
      defaultStepBeep: boolean;
      muted: boolean;
      volume: number;
      stepIndex?: number;
      stepRemainingMs?: number;
      status?: RunnerStatus;
    }
  | { type: 'PLAY' }
  | { type: 'PAUSE' }
  | { type: 'TOGGLE' }
  | { type: 'CONTINUE' }
  | { type: 'NEXT' }
  | { type: 'PREV' }
  | { type: 'NEXT_GROUP' }
  | { type: 'PREV_GROUP' }
  | { type: 'JUMP'; stepIndex: number }
  | { type: 'ADD_TIME'; deltaMs: number }
  | { type: 'RESTART'; autoStart: boolean }
  | { type: 'SET_AUDIO'; muted: boolean; volume: number }
  | { type: 'PING' };

export interface CastReceiverStateMessage {
  type: 'STATE';
  snapshot: RunnerSnapshot;
  muted: boolean;
  volume: number;
}

export interface TvHashPayload {
  routine: TimerRoutine;
  autoStart?: boolean;
  defaultCountdownSeconds?: number;
  defaultStepBeep?: boolean;
  stepIndex?: number;
  stepRemainingMs?: number;
  status?: RunnerStatus;
  muted?: boolean;
  seq?: number;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Encodes a routine payload into a URL-safe hash string for DashCast / shareable TV links.
 */
export function encodeTvPayload(payload: TvHashPayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

export function decodeTvPayload(encoded: string): TvHashPayload | null {
  try {
    const bytes = base64UrlToBytes(encoded.trim());
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as TvHashPayload;
    if (!parsed || !parsed.routine || !Array.isArray(parsed.routine.steps)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildTvHashUrl(
  payload: TvHashPayload,
  sessionTag?: string | boolean,
): string {
  const encoded = encodeTvPayload(payload);
  const base = `${window.location.origin}${window.location.pathname}`;
  const qs =
    typeof sessionTag === 'string' && sessionTag
      ? `?cast=${encodeURIComponent(sessionTag)}`
      : sessionTag === true
        ? `?cast=${Date.now()}`
        : '';
  return `${base}${qs}#tv=${encoded}`;
}
