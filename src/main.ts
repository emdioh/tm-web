import './ui/styles.css';
import { SoundEngine } from './audio/soundEngine';
import { decodeTvPayload } from './cast/castProtocol';
import { startCastReceiver } from './cast/castReceiver';
import { TimerEngine } from './core/timerEngine';
import { AppController } from './ui/appView';
import { RunnerView } from './ui/runnerView';

function boot(): void {
  const root = document.getElementById('app');
  if (!root) return;

  const params = new URLSearchParams(window.location.search);

  // Mode 1: Google Cast Custom Web Receiver (?receiver=1)
  if (params.get('receiver') === '1' || params.get('mode') === 'receiver') {
    const runnerView = new RunnerView(root, { tvDisplayOnly: true });
    runnerView.showIdleMessage('TM Web Cast Receiver', 'Connecting...');
    startCastReceiver({
      onSnapshot: (snapshot) => {
        if (snapshot) runnerView.render(snapshot);
      },
      onStatusText: (text) => {
        runnerView.showIdleMessage('TM Web', text);
      },
    });
    return;
  }

  // Mode 2: Direct TV Display via URL hash (#tv=<base64url-payload>) — DashCast & standalone TV links
  if (window.location.hash.startsWith('#tv=')) {
    const encoded = window.location.hash.slice(4);
    const payload = decodeTvPayload(encoded);
    if (payload) {
      const sound = new SoundEngine();
      const isCastDevice = /CrKey/i.test(navigator.userAgent);
      let view: RunnerView | null = null;

      const engine = new TimerEngine({
        defaultCountdownSeconds: payload.defaultCountdownSeconds ?? 3,
        defaultStepBeep: payload.defaultStepBeep ?? true,
        onStateChange: (snapshot) => view?.render(snapshot),
        onSound: (ev) => sound.handleRunnerEvent(ev),
      });

      view = new RunnerView(root, {
        tvDisplayOnly: isCastDevice,
        showCastButton: false,
        muted: false,
        callbacks: isCastDevice
          ? undefined
          : {
              onTogglePlayPause: () => {
                sound.unlock();
                engine.togglePlayPause();
              },
              onPrev: () => {
                sound.unlock();
                engine.prevStep();
              },
              onNext: () => {
                sound.unlock();
                engine.nextStep();
              },
              onPrevGroup: () => {
                sound.unlock();
                engine.prevGroup();
              },
              onNextGroup: () => {
                sound.unlock();
                engine.nextGroup();
              },
              onJumpToStep: (idx) => {
                sound.unlock();
                engine.jumpToStep(idx);
              },
              onAddTime: (delta) => engine.addTime(delta),
              onRestart: () => {
                sound.unlock();
                engine.restart(true);
              },
              onToggleMute: () => {
                sound.setMuted(!sound.isMuted());
                view?.setMuted(sound.isMuted());
              },
              onExit: () => {
                window.removeEventListener('hashchange', onHashChange);
                engine.destroy();
                view?.destroy();
                window.history.replaceState(null, '', window.location.pathname);
                new AppController(root);
              },
            },
      });

      const applyPayload = (p: typeof payload) => {
        if (!p) return;
        if (typeof p.muted === 'boolean') {
          sound.setMuted(p.muted);
          view?.setMuted(p.muted);
        }
        engine.updateDefaults({
          defaultCountdownSeconds: p.defaultCountdownSeconds ?? 3,
          defaultStepBeep: p.defaultStepBeep ?? true,
        });
        sound.unlock();
        if (
          p.stepIndex !== undefined ||
          p.stepRemainingMs !== undefined ||
          p.status !== undefined
        ) {
          engine.loadAtState(p.routine, {
            stepIndex: p.stepIndex,
            stepRemainingMs: p.stepRemainingMs,
            status: p.status ?? (p.autoStart === false ? 'paused' : 'running'),
          });
        } else {
          engine.load(p.routine, p.autoStart ?? true);
        }
      };

      const onHashChange = () => {
        if (!window.location.hash.startsWith('#tv=')) return;
        const nextPayload = decodeTvPayload(window.location.hash.slice(4));
        if (nextPayload) applyPayload(nextPayload);
      };
      window.addEventListener('hashchange', onHashChange);

      applyPayload(payload);
      return;
    }
  }

  // Mode 3: Standard Library + Sender Web App
  new AppController(root);
}

boot();
