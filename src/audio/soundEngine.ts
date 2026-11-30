import type { RunnerSoundEvent } from '../core/timerEngine';

/**
 * Pure Web Audio API sound synthesizer — zero external audio files required.
 * Works offline, in single-file HTML, on mobile browsers, and on Chromecast receivers.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private volume = 0.75;

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1, volume));
  }

  getVolume(): number {
    return this.volume;
  }

  /**
   * Call on user gesture (or Cast message) to unlock AudioContext on mobile/TV browsers.
   */
  unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  handleRunnerEvent(event: RunnerSoundEvent): void {
    switch (event.type) {
      case 'step_start':
        this.playStepStart(event.beepCount);
        break;
      case 'countdown':
        this.playCountdown(event.secondsLeft);
        break;
      case 'halfway':
        this.playHalfway();
        break;
      case 'halted':
        this.playHalted();
        break;
      case 'finished':
        this.playFinished();
        break;
    }
  }

  playTestBeep(): void {
    this.unlock();
    this.playStepStart(1);
  }

  private playCountdown(secondsLeft: number): void {
    const freq = secondsLeft <= 1 ? 820 : 620;
    this.tone(freq, 0.09, 'sine', 0, 0.75);
  }

  private playStepStart(beepCount: number): void {
    const count = Math.max(1, Math.min(5, beepCount));
    if (count === 1) {
      // Crisp two-tone transition chime
      this.tone(880, 0.11, 'triangle', 0, 0.9);
      this.tone(1174.66, 0.18, 'triangle', 0.1, 1.0);
      return;
    }
    for (let i = 0; i < count; i++) {
      this.tone(987.77, 0.12, 'triangle', i * 0.18, 0.95);
    }
  }

  private playHalfway(): void {
    this.tone(740, 0.09, 'sine', 0, 0.75);
    this.tone(740, 0.09, 'sine', 0.14, 0.75);
  }

  private playHalted(): void {
    this.tone(523.25, 0.15, 'sine', 0, 0.85);
    this.tone(659.25, 0.22, 'sine', 0.18, 0.85);
  }

  private playFinished(): void {
    // Celebratory C5 - E5 - G5 - C6 chime
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const dur = i === notes.length - 1 ? 0.42 : 0.14;
      this.tone(freq, dur, 'triangle', i * 0.13, 0.95);
    });
  }

  private tone(
    frequency: number,
    durationSec: number,
    type: OscillatorType,
    delaySec: number,
    gainScale: number,
  ): void {
    if (this.muted || this.volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const startTime = ctx.currentTime + delaySec;
    const stopTime = startTime + durationSec;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, startTime);

    const peak = Math.max(0.001, this.volume * gainScale * 0.45);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(peak, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(stopTime + 0.02);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    return this.ctx;
  }
}
