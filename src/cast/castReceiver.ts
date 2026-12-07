import { SoundEngine } from '../audio/soundEngine';
import { TimerEngine, type RunnerSnapshot } from '../core/timerEngine';
import {
  CUSTOM_CAST_NAMESPACE,
  type CastCommand,
  type CastReceiverStateMessage,
} from './castProtocol';

const CAF_RECEIVER_SCRIPT =
  'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';

interface ReceiverContextLike {
  addCustomMessageListener(
    namespace: string,
    listener: (event: { senderId: string; data: unknown }) => void,
  ): void;
  sendCustomMessage(
    namespace: string,
    senderId: string | undefined,
    message: unknown,
  ): void;
  start(options?: {
    disableIdleTimeout?: boolean;
    customNamespaces?: Record<string, string>;
  }): void;
}

interface GlobalReceiverCast {
  cast?: {
    framework?: {
      CastReceiverContext: { getInstance(): ReceiverContextLike };
      system?: { MessageType: { JSON: string } };
    };
  };
}

export interface ReceiverCallbacks {
  onSnapshot: (snapshot: RunnerSnapshot | null) => void;
  onStatusText: (text: string) => void;
}

/**
 * Boots the Google Cast Custom Web Receiver (`?receiver=1`).
 * Runs the TimerEngine + SoundEngine directly on the Chromecast so workouts
 * continue smoothly even when the phone screen locks.
 */
export function startCastReceiver(callbacks: ReceiverCallbacks): void {
  const sound = new SoundEngine();
  let lastBroadcastAt = 0;
  let lastStepIndex = -1;
  let lastStatus = '';
  let receiverCtx: ReceiverContextLike | null = null;

  const broadcastState = (snapshot: RunnerSnapshot, force = false) => {
    if (!receiverCtx) return;
    const now = Date.now();
    const majorChange =
      force || snapshot.stepIndex !== lastStepIndex || snapshot.status !== lastStatus;
    if (!majorChange && now - lastBroadcastAt < 250) return;

    lastBroadcastAt = now;
    lastStepIndex = snapshot.stepIndex;
    lastStatus = snapshot.status;

    const msg: CastReceiverStateMessage = {
      type: 'STATE',
      snapshot,
      muted: sound.isMuted(),
      volume: sound.getVolume(),
    };
    try {
      receiverCtx.sendCustomMessage(CUSTOM_CAST_NAMESPACE, undefined, msg);
    } catch {
      // Ignore if no senders connected
    }
  };

  const engine = new TimerEngine({
    defaultCountdownSeconds: 3,
    defaultStepBeep: true,
    onStateChange: (snapshot) => {
      callbacks.onSnapshot(snapshot);
      broadcastState(snapshot, false);
    },
    onSound: (event) => {
      sound.handleRunnerEvent(event);
    },
  });

  const handleCommand = (cmd: CastCommand) => {
    sound.unlock();
    switch (cmd.type) {
      case 'LOAD_ROUTINE':
        sound.setMuted(cmd.muted);
        sound.setVolume(cmd.volume);
        engine.updateDefaults({
          defaultCountdownSeconds: cmd.defaultCountdownSeconds,
          defaultStepBeep: cmd.defaultStepBeep,
        });
        if (cmd.stepIndex !== undefined || cmd.stepRemainingMs !== undefined) {
          engine.loadAtState(cmd.routine, {
            stepIndex: cmd.stepIndex,
            stepRemainingMs: cmd.stepRemainingMs,
            status: cmd.status ?? (cmd.autoStart ? 'running' : 'paused'),
          });
        } else {
          engine.load(cmd.routine, cmd.autoStart);
        }
        broadcastState(engine.getSnapshot(), true);
        break;
      case 'PLAY':
        engine.start();
        break;
      case 'PAUSE':
        engine.pause();
        break;
      case 'TOGGLE':
        engine.togglePlayPause();
        break;
      case 'CONTINUE':
        engine.continueFromHalt();
        break;
      case 'NEXT':
        engine.nextStep();
        break;
      case 'PREV':
        engine.prevStep();
        break;
      case 'NEXT_GROUP':
        engine.nextGroup();
        break;
      case 'PREV_GROUP':
        engine.prevGroup();
        break;
      case 'JUMP':
        engine.jumpToStep(cmd.stepIndex);
        break;
      case 'ADD_TIME':
        engine.addTime(cmd.deltaMs);
        break;
      case 'RESTART':
        engine.restart(cmd.autoStart);
        break;
      case 'SET_AUDIO':
        sound.setMuted(cmd.muted);
        sound.setVolume(cmd.volume);
        broadcastState(engine.getSnapshot(), true);
        break;
      case 'PING':
        if (engine.getRoutine()) {
          broadcastState(engine.getSnapshot(), true);
        }
        break;
    }
  };

  const initCaf = () => {
    const g = window as unknown as GlobalReceiverCast;
    const framework = g.cast?.framework;
    if (!framework) {
      callbacks.onStatusText('Waiting for Cast Receiver SDK...');
      return;
    }

    receiverCtx = framework.CastReceiverContext.getInstance();
    receiverCtx.addCustomMessageListener(CUSTOM_CAST_NAMESPACE, (event) => {
      try {
        const data =
          typeof event.data === 'string'
            ? (JSON.parse(event.data) as CastCommand)
            : (event.data as CastCommand);
        if (data && typeof data === 'object' && 'type' in data) {
          handleCommand(data);
        }
      } catch {
        // Ignore invalid command
      }
    });

    const jsonType = framework.system?.MessageType?.JSON ?? 'JSON';
    receiverCtx.start({
      disableIdleTimeout: true,
      customNamespaces: {
        [CUSTOM_CAST_NAMESPACE]: jsonType,
      },
    });
    callbacks.onStatusText('Ready to receive a routine from TM Web');
  };

  callbacks.onStatusText('Starting Timer Machine Cast Receiver...');
  const script = document.createElement('script');
  script.src = CAF_RECEIVER_SCRIPT;
  script.async = true;
  script.onload = () => initCaf();
  script.onerror = () => {
    callbacks.onStatusText('Cast Receiver SDK unavailable (open on Chromecast)');
  };
  document.head.appendChild(script);
}
