import { TimerEngine, type RunnerStatus } from '../core/timerEngine';
import type { AppSettings, TimerRoutine } from '../core/types';
import {
  buildTvHashUrl,
  CUSTOM_CAST_NAMESPACE,
  DASHCAST_APP_ID,
  DASHCAST_NAMESPACE,
  type CastCommand,
  type CastReceiverStateMessage,
} from './castProtocol';

export type CastConnectionMode = 'none' | 'custom' | 'dashcast';

export type CastSenderStatus =
  | 'unsupported_protocol'
  | 'loading'
  | 'unavailable'
  | 'ready'
  | 'connecting'
  | 'connected';

export interface CastSenderState {
  status: CastSenderStatus;
  mode: CastConnectionMode;
  deviceName: string | null;
  activeRoutine: TimerRoutine | null;
  remoteState: CastReceiverStateMessage | null;
  error: string | null;
}

export interface CastStartPosition {
  stepIndex?: number;
  stepRemainingMs?: number;
  status?: RunnerStatus;
}

// Minimal ambient typings for Google Cast Web Sender SDK
interface CastSessionLike {
  getCastDevice(): { friendlyName?: string };
  sendMessage(namespace: string, message: unknown): Promise<void>;
  addMessageListener(
    namespace: string,
    listener: (ns: string, message: string) => void,
  ): void;
  endSession(stopCasting: boolean): void;
}

interface CastContextLike {
  setOptions(options: {
    receiverApplicationId: string;
    autoJoinPolicy: string;
  }): void;
  getCastState(): string;
  getCurrentSession(): CastSessionLike | null;
  requestSession(): Promise<void>;
  addEventListener(type: string, listener: (event: unknown) => void): void;
}

interface GlobalCast {
  cast?: {
    framework?: {
      CastContext: { getInstance(): CastContextLike };
      CastContextEventType: {
        CAST_STATE_CHANGED: string;
        SESSION_STATE_CHANGED: string;
      };
      CastState: {
        NO_DEVICES_AVAILABLE: string;
        NOT_CONNECTED: string;
        CONNECTING: string;
        CONNECTED: string;
      };
    };
  };
  chrome?: {
    cast?: {
      AutoJoinPolicy: {
        ORIGIN_SCOPED: string;
        TAB_AND_ORIGIN_SCOPED: string;
      };
    };
  };
  __onGCastApiAvailable?: (isAvailable: boolean) => void;
}

const CAST_SENDER_SCRIPT =
  'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';

export class CastSenderController {
  private state: CastSenderState = {
    status: 'loading',
    mode: 'none',
    deviceName: null,
    activeRoutine: null,
    remoteState: null,
    error: null,
  };
  private listeners = new Set<(state: CastSenderState) => void>();
  private settings: AppSettings;
  private sdkLoaded = false;
  private initializedAppId: string | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private attachedSession: CastSessionLike | null = null;

  // DashCast local mirrored timer so phone shows the full live timer & controls TV via #tv=...
  private dashEngine: TimerEngine | null = null;
  private dashSessionTag = '';
  private dashSeq = 0;
  private dashMuted = false;

  constructor(settings: AppSettings) {
    this.settings = settings;
    this.dashMuted = settings.muted;
  }

  subscribe(listener: (state: CastSenderState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  getState(): CastSenderState {
    return this.state;
  }

  getActiveMode(): CastConnectionMode {
    if (this.settings.castAppId.trim()) return 'custom';
    if (this.settings.useDashCastFallback) return 'dashcast';
    return 'none';
  }

  getTargetAppId(): string | null {
    const custom = this.settings.castAppId.trim();
    if (custom) return custom;
    if (this.settings.useDashCastFallback) return DASHCAST_APP_ID;
    return null;
  }

  updateSettings(settings: AppSettings): void {
    const prevAppId = this.getTargetAppId();
    this.settings = settings;
    const nextAppId = this.getTargetAppId();
    if (prevAppId !== nextAppId && this.sdkLoaded) {
      this.configureContext();
    }
    this.updateState({ mode: this.getActiveMode() });
  }

  init(): void {
    const proto = window.location.protocol;
    const host = window.location.hostname;
    const isSecureOrigin =
      proto === 'https:' || host === 'localhost' || host === '127.0.0.1';

    if (!isSecureOrigin) {
      this.updateState({
        status: 'unsupported_protocol',
        mode: this.getActiveMode(),
        error:
          'Google Cast requires HTTPS (or localhost). You can still use TV Mode locally or host this file on GitHub Pages / Cloudflare Pages.',
      });
      return;
    }

    const g = window as unknown as GlobalCast;
    if (g.cast?.framework) {
      this.sdkLoaded = true;
      this.configureContext();
      return;
    }

    this.updateState({ status: 'loading', mode: this.getActiveMode(), error: null });

    g.__onGCastApiAvailable = (isAvailable: boolean) => {
      if (isAvailable) {
        this.sdkLoaded = true;
        this.configureContext();
      } else {
        this.updateState({
          status: 'unavailable',
          mode: this.getActiveMode(),
          error:
            'Google Cast SDK is not available in this browser (use Chrome on Android or Desktop).',
        });
      }
    };

    if (!document.querySelector(`script[src="${CAST_SENDER_SCRIPT}"]`)) {
      const script = document.createElement('script');
      script.src = CAST_SENDER_SCRIPT;
      script.async = true;
      script.onerror = () => {
        this.updateState({
          status: 'unavailable',
          mode: this.getActiveMode(),
          error: 'Could not load Google Cast SDK (offline or blocked).',
        });
      };
      document.head.appendChild(script);
    }

    setTimeout(() => {
      if (!this.sdkLoaded && this.state.status === 'loading') {
        this.updateState({
          status: 'unavailable',
          mode: this.getActiveMode(),
          error:
            'Google Cast requires Chrome (Android or Desktop). Use TV Mode for Tab/Screen Cast.',
        });
      }
    }, 5000);
  }

  async connect(): Promise<boolean> {
    const g = window as unknown as GlobalCast;
    const ctx = g.cast?.framework?.CastContext.getInstance();
    if (!ctx) {
      this.updateState({
        error: 'Cast SDK is not ready in this browser.',
      });
      return false;
    }
    this.configureContext();
    try {
      this.updateState({ error: null, status: 'connecting' });
      await ctx.requestSession();
      this.syncFromContext();
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'string'
            ? err
            : 'Cast connection cancelled';
      this.syncFromContext();
      if (msg !== 'cancel') {
        this.updateState({ error: msg });
      }
      return false;
    }
  }

  disconnect(): void {
    const g = window as unknown as GlobalCast;
    const session = g.cast?.framework?.CastContext.getInstance().getCurrentSession();
    if (session) {
      try {
        session.endSession(true);
      } catch {
        // Ignore if session already closed
      }
    }
    this.stopKeepAlive();
    this.stopDashEngine();
    this.attachedSession = null;
    this.updateState({
      status: this.sdkLoaded ? 'ready' : this.state.status,
      deviceName: null,
      activeRoutine: null,
      remoteState: null,
      error: null,
    });
  }

  async castRoutine(
    routine: TimerRoutine,
    autoStart = true,
    startPos?: CastStartPosition,
  ): Promise<boolean> {
    const mode = this.getActiveMode();
    if (mode === 'none') {
      this.updateState({
        error: 'Configure a Cast Receiver App ID or enable DashCast in Settings.',
      });
      return false;
    }

    const g = window as unknown as GlobalCast;
    let session = g.cast?.framework?.CastContext.getInstance().getCurrentSession();
    if (!session) {
      const ok = await this.connect();
      if (!ok) return false;
      session = g.cast?.framework?.CastContext.getInstance().getCurrentSession();
    }
    if (!session) return false;

    if (mode === 'dashcast') {
      if (!this.dashSessionTag) {
        this.dashSessionTag = Date.now().toString(36);
      }
      this.dashMuted = this.settings.muted;
      this.startDashEngine(routine, autoStart, startPos);
      const sent = await this.pushDashCastState(session);
      if (!sent) {
        this.stopDashEngine();
        return false;
      }
      this.updateState({
        activeRoutine: routine,
        error: null,
      });
      return true;
    }

    // Custom Web Receiver mode (full two-way control)
    this.attachSessionListeners(session);
    const ok = await this.sendCommand({
      type: 'LOAD_ROUTINE',
      routine,
      autoStart,
      defaultCountdownSeconds: this.settings.defaultCountdownSeconds,
      defaultStepBeep: this.settings.defaultStepBeep,
      muted: this.settings.muted,
      volume: this.settings.volume,
      stepIndex: startPos?.stepIndex,
      stepRemainingMs: startPos?.stepRemainingMs,
      status: startPos?.status,
    });
    if (ok) {
      this.updateState({ activeRoutine: routine });
    }
    return ok;
  }

  async sendCommand(command: CastCommand): Promise<boolean> {
    const mode = this.getActiveMode();
    const g = window as unknown as GlobalCast;
    const session = g.cast?.framework?.CastContext.getInstance().getCurrentSession();
    if (!session) return false;

    if (mode === 'dashcast') {
      if (!this.dashEngine) return false;
      switch (command.type) {
        case 'PLAY':
          this.dashEngine.start();
          break;
        case 'PAUSE':
          this.dashEngine.pause();
          break;
        case 'TOGGLE':
          this.dashEngine.togglePlayPause();
          break;
        case 'CONTINUE':
          this.dashEngine.continueFromHalt();
          break;
        case 'NEXT':
          this.dashEngine.nextStep();
          break;
        case 'PREV':
          this.dashEngine.prevStep();
          break;
        case 'NEXT_GROUP':
          this.dashEngine.nextGroup();
          break;
        case 'PREV_GROUP':
          this.dashEngine.prevGroup();
          break;
        case 'JUMP':
          this.dashEngine.jumpToStep(command.stepIndex);
          break;
        case 'ADD_TIME':
          this.dashEngine.addTime(command.deltaMs);
          break;
        case 'RESTART':
          this.dashEngine.restart(command.autoStart);
          break;
        case 'SET_AUDIO':
          this.dashMuted = command.muted;
          break;
        case 'PING':
        case 'LOAD_ROUTINE':
          return true;
      }
      this.emitDashRemoteState();
      return this.pushDashCastState(session);
    }

    if (mode !== 'custom') return false;
    try {
      await session.sendMessage(CUSTOM_CAST_NAMESPACE, command);
      return true;
    } catch (err) {
      this.updateState({
        error: `Cast command failed: ${err instanceof Error ? err.message : String(err)}`,
      });
      return false;
    }
  }

  private startDashEngine(
    routine: TimerRoutine,
    autoStart: boolean,
    startPos?: CastStartPosition,
  ): void {
    this.stopDashEngine();
    this.dashEngine = new TimerEngine({
      defaultCountdownSeconds: this.settings.defaultCountdownSeconds,
      defaultStepBeep: this.settings.defaultStepBeep,
      onStateChange: () => {
        this.emitDashRemoteState();
      },
    });
    if (
      startPos &&
      (startPos.stepIndex !== undefined || startPos.stepRemainingMs !== undefined)
    ) {
      this.dashEngine.loadAtState(routine, {
        stepIndex: startPos.stepIndex,
        stepRemainingMs: startPos.stepRemainingMs,
        status: startPos.status ?? (autoStart ? 'running' : 'paused'),
      });
    } else {
      this.dashEngine.load(routine, autoStart);
    }
  }

  private stopDashEngine(): void {
    this.dashEngine?.destroy();
    this.dashEngine = null;
    this.dashSessionTag = '';
  }

  private emitDashRemoteState(): void {
    if (!this.dashEngine) return;
    const remoteState: CastReceiverStateMessage = {
      type: 'STATE',
      snapshot: this.dashEngine.getSnapshot(),
      muted: this.dashMuted,
      volume: this.settings.volume,
    };
    this.updateState({ remoteState });
  }

  private async pushDashCastState(session: CastSessionLike): Promise<boolean> {
    const routine = this.dashEngine?.getRoutine();
    if (!routine || !this.dashEngine) return false;
    const snap = this.dashEngine.getSnapshot();
    this.dashSeq += 1;

    const sendWithSession = async (targetSession: CastSessionLike) => {
      const tvUrl = buildTvHashUrl(
        {
          routine,
          autoStart: snap.status === 'running',
          defaultCountdownSeconds: this.settings.defaultCountdownSeconds,
          defaultStepBeep: this.settings.defaultStepBeep,
          stepIndex: snap.stepIndex,
          stepRemainingMs: Math.round(snap.stepRemainingMs),
          status: snap.status,
          muted: this.dashMuted,
          seq: this.dashSeq,
        },
        this.dashSessionTag || Date.now().toString(36),
      );
      await targetSession.sendMessage(DASHCAST_NAMESPACE, {
        url: tvUrl,
        force: false,
        reload: false,
      });
    };

    try {
      await sendWithSession(session);
      return true;
    } catch {
      // Session went stale; reconnect once cleanly
      const g = window as unknown as GlobalCast;
      try {
        session.endSession(true);
      } catch {
        // Ignore
      }
      const reconnected = await this.connect();
      if (!reconnected) return false;
      const freshSession = g.cast?.framework?.CastContext.getInstance().getCurrentSession();
      if (!freshSession) return false;
      this.dashSessionTag = Date.now().toString(36);
      try {
        await sendWithSession(freshSession);
        return true;
      } catch (err) {
        this.updateState({
          error: `DashCast send failed: ${err instanceof Error ? err.message : String(err)}`,
        });
        return false;
      }
    }
  }

  private configureContext(): void {
    const g = window as unknown as GlobalCast;
    const framework = g.cast?.framework;
    const appId = this.getTargetAppId();
    if (!framework || !appId) {
      this.updateState({
        status: 'ready',
        mode: 'none',
        error: null,
      });
      return;
    }

    const ctx = framework.CastContext.getInstance();
    if (this.initializedAppId !== appId) {
      ctx.setOptions({
        receiverApplicationId: appId,
        autoJoinPolicy:
          g.chrome?.cast?.AutoJoinPolicy.ORIGIN_SCOPED ?? 'origin_scoped',
      });
      this.initializedAppId = appId;
      ctx.addEventListener(framework.CastContextEventType.CAST_STATE_CHANGED, () =>
        this.syncFromContext(),
      );
      ctx.addEventListener(
        framework.CastContextEventType.SESSION_STATE_CHANGED,
        () => this.syncFromContext(),
      );
    }
    this.syncFromContext();
  }

  private syncFromContext(): void {
    const g = window as unknown as GlobalCast;
    const framework = g.cast?.framework;
    if (!framework) return;
    const ctx = framework.CastContext.getInstance();
    const castState = ctx.getCastState();
    const session = ctx.getCurrentSession();

    if (castState === framework.CastState.CONNECTED && session) {
      const deviceName = session.getCastDevice()?.friendlyName ?? 'Chromecast';
      if (this.getActiveMode() === 'custom') {
        this.attachSessionListeners(session);
        this.startKeepAlive();
      }
      this.updateState({
        status: 'connected',
        mode: this.getActiveMode(),
        deviceName,
        error: null,
      });
    } else if (castState === framework.CastState.CONNECTING) {
      this.updateState({
        status: 'connecting',
        mode: this.getActiveMode(),
      });
    } else {
      this.stopKeepAlive();
      this.stopDashEngine();
      this.attachedSession = null;
      this.updateState({
        status: 'ready',
        mode: this.getActiveMode(),
        deviceName: null,
        activeRoutine: null,
        remoteState: null,
      });
    }
  }

  private attachSessionListeners(session: CastSessionLike): void {
    if (this.attachedSession === session) return;
    this.attachedSession = session;
    session.addMessageListener(CUSTOM_CAST_NAMESPACE, (_ns, raw) => {
      try {
        const parsed = (
          typeof raw === 'string' ? JSON.parse(raw) : raw
        ) as CastReceiverStateMessage;
        if (parsed && parsed.type === 'STATE') {
          this.updateState({ remoteState: parsed });
        }
      } catch {
        // Ignore malformed receiver message
      }
    });
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      this.sendCommand({ type: 'PING' }).catch(() => {});
    }, 30_000);
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private updateState(patch: Partial<CastSenderState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) {
      fn(this.state);
    }
  }
}
