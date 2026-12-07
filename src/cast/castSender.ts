import {
  buildTvHashUrl,
  CUSTOM_CAST_NAMESPACE,
  DASHCAST_APP_ID,
  DASHCAST_NAMESPACE,
  type CastCommand,
  type CastReceiverStateMessage,
} from './castProtocol';
import type { AppSettings, TimerRoutine } from '../core/types';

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

  constructor(settings: AppSettings) {
    this.settings = settings;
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
          error: 'Google Cast SDK is not available in this browser (use Chrome on Android or Desktop).',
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

    // Fallback timeout in case browser silently ignores cast_sender.js (e.g. Firefox/Safari)
    setTimeout(() => {
      if (!this.sdkLoaded && this.state.status === 'loading') {
        this.updateState({
          status: 'unavailable',
          mode: this.getActiveMode(),
          error: 'Google Cast requires Chrome (Android or Desktop). Use TV Mode for Tab/Screen Cast.',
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
    this.attachedSession = null;
    this.updateState({
      status: this.sdkLoaded ? 'ready' : this.state.status,
      deviceName: null,
      activeRoutine: null,
      remoteState: null,
      error: null,
    });
  }

  async castRoutine(routine: TimerRoutine, autoStart = true): Promise<boolean> {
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
      const sendToDashCast = async (targetSession: CastSessionLike) => {
        const tvUrl = buildTvHashUrl(
          {
            routine,
            autoStart,
            defaultCountdownSeconds: this.settings.defaultCountdownSeconds,
            defaultStepBeep: this.settings.defaultStepBeep,
          },
          true,
        );
        // Use force: false so DashCast stays alive around our iframe and can
        // accept new routines, restarts, and clean Stop Casting commands.
        await targetSession.sendMessage(DASHCAST_NAMESPACE, {
          url: tvUrl,
          force: false,
          reload: false,
        });
      };

      try {
        await sendToDashCast(session);
        this.updateState({ activeRoutine: routine, error: null });
        return true;
      } catch {
        // Session may have gone stale; cleanly reset and reconnect once
        try {
          session.endSession(true);
        } catch {
          // Ignore
        }
        const reconnected = await this.connect();
        if (!reconnected) return false;
        const freshSession = g.cast?.framework?.CastContext.getInstance().getCurrentSession();
        if (!freshSession) return false;
        try {
          await sendToDashCast(freshSession);
          this.updateState({ activeRoutine: routine, error: null });
          return true;
        } catch (err) {
          this.updateState({
            error: `DashCast send failed: ${err instanceof Error ? err.message : String(err)}`,
          });
          return false;
        }
      }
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
    });
    if (ok) {
      this.updateState({ activeRoutine: routine });
    }
    return ok;
  }

  async sendCommand(command: CastCommand): Promise<boolean> {
    if (this.getActiveMode() !== 'custom') return false;
    const g = window as unknown as GlobalCast;
    const session = g.cast?.framework?.CastContext.getInstance().getCurrentSession();
    if (!session) return false;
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
        const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as CastReceiverStateMessage;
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
