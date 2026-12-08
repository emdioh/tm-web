import { formatDurationMs, formatFinishTime } from '../core/formatters';
import type { FlattenedStep } from '../core/types';
import type { RunnerSnapshot } from '../core/timerEngine';
import { renderStepListProfileSvg } from './profileChart';

export interface RunnerViewCallbacks {
  onTogglePlayPause?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onPrevGroup?: () => void;
  onNextGroup?: () => void;
  onJumpToStep?: (index: number) => void;
  onAddTime?: (deltaMs: number) => void;
  onRestart?: () => void;
  onToggleMute?: () => void;
  onExit?: () => void;
  onCastCurrent?: () => void;
  onStopCast?: () => void;
  onSaveRoutine?: () => Promise<boolean> | boolean | void;
}

export interface RunnerViewOptions {
  /** True when running inside Chromecast Custom Receiver or DashCast TV display (hides interactive controls) */
  tvDisplayOnly: boolean;
  showCastButton?: boolean;
  /** When set, shows a live Casting badge + Stop Cast control on the runner */
  castDeviceName?: string | null;
  showSaveButton?: boolean;
  muted?: boolean;
  callbacks?: RunnerViewCallbacks;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBadgesHtml(step: FlattenedStep): string {
  const badges: string[] = [];
  const { metrics } = step;

  if (metrics.isWarmUpOrCoolDown) {
    badges.push(`<span class="metric-badge metric-warmup">Warm-up / Cool-down</span>`);
  }

  if (metrics.intensityPercent !== null) {
    const pct = metrics.intensityPercent;
    const cls =
      pct < 65
        ? 'metric-intensity-easy'
        : pct < 82
          ? 'metric-intensity-endurance'
          : pct < 96
            ? 'metric-intensity-tempo'
            : pct < 110
              ? 'metric-intensity-threshold'
              : pct < 125
                ? 'metric-intensity-vo2'
                : 'metric-intensity-sprint';
    badges.push(`<span class="metric-badge ${cls}">${pct}%</span>`);
  }

  if (metrics.cadenceRpm !== null) {
    badges.push(
      `<span class="metric-badge metric-cadence">${metrics.cadenceRpm} RPM</span>`,
    );
  }

  if (metrics.isStanding === true) {
    badges.push(`<span class="metric-badge metric-standing">STANDING</span>`);
  } else if (metrics.isStanding === false) {
    badges.push(`<span class="metric-badge metric-seated">Seated</span>`);
  }

  if (metrics.gearDelta !== 0) {
    const sign = metrics.gearDelta > 0 ? '+' : '';
    const unit = Math.abs(metrics.gearDelta) === 1 ? 'Gear' : 'Gears';
    badges.push(
      `<span class="metric-badge metric-gear">${sign}${metrics.gearDelta} ${unit}</span>`,
    );
  }

  return badges.join('');
}

function renderLoopLineHtml(step: FlattenedStep): string {
  const segments: string[] = [];

  if (step.timerTotalLoops > 1) {
    segments.push(
      `<span class="loop-pill">Loop ${step.timerLoop} / ${step.timerTotalLoops}</span>`,
    );
  }

  const frames = step.groupFrames ?? [];
  if (frames.length > 0) {
    for (const f of frames) {
      const namePart = f.name ? `<span>${escapeHtml(f.name)}</span>` : '';
      const countPart =
        f.totalLoops > 1
          ? `<span class="loop-pill">Round ${f.loop} / ${f.totalLoops}</span>`
          : '';
      if (namePart && countPart) {
        segments.push(`${namePart} ${countPart}`);
      } else if (namePart) {
        segments.push(namePart);
      } else if (countPart) {
        segments.push(countPart);
      }
    }
  } else if (step.groupName || step.groupTotalLoops > 1) {
    // Fallback for snapshots from older payloads without groupFrames
    const namePart = step.groupName ? `<span>${escapeHtml(step.groupName)}</span>` : '';
    const countPart =
      step.groupTotalLoops > 1
        ? `<span class="loop-pill">Round ${step.groupLoop} / ${step.groupTotalLoops}</span>`
        : '';
    segments.push([namePart, countPart].filter(Boolean).join(' '));
  }

  return segments.join(`<span class="loop-sep">›</span>`);
}

function renderUpNextHtml(next: FlattenedStep): string {
  return `
    <span class="up-next-tag">Up Next</span>
    <div class="up-next-main">
      <div class="up-next-label">${escapeHtml(next.label)}</div>
    </div>
    <span class="up-next-dur">${formatDurationMs(next.length)}</span>
  `;
}

export class RunnerView {
  private container: HTMLElement;
  private options: RunnerViewOptions;
  private rootEl: HTMLElement;
  private routineNameEl!: HTMLElement;
  private totalPillEl!: HTMLElement;
  private finishPillEl!: HTMLElement;
  private stepRailEl!: HTMLElement;
  private stepRailListEl!: HTMLElement;
  private groupLineEl!: HTMLElement;
  private clockEl!: HTMLElement;
  private stepLabelEl!: HTMLElement;
  private badgesEl!: HTMLElement;
  private statusPillEl!: HTMLElement;
  private stepProgressEl!: HTMLElement;
  private effortFutureEl!: HTMLElement;
  private effortPastEl!: HTMLElement;
  private effortPlayheadEl!: HTMLElement;
  private upNextCardEl!: HTMLElement;
  private playBtnEl: HTMLButtonElement | null = null;
  private muteBtnEl: HTMLButtonElement | null = null;
  private fullscreenBtnEl: HTMLButtonElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private fullscreenHandler: (() => void) | null = null;
  private pointerMoveHandler: ((e: PointerEvent) => void) | null = null;
  private resizeHandler: (() => void) | null = null;
  private wakeLock: { release(): Promise<void> } | null = null;
  private lastSnapshot: RunnerSnapshot | null = null;
  private finishedAtMs: number | null = null;
  private clockRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private hideControlsTimer: ReturnType<typeof setTimeout> | null = null;
  private controlsHidden = false;
  private renderedRailKey = '';
  private renderedRailStepIndex = -1;
  private renderedRailFinished = false;

  constructor(container: HTMLElement, options: RunnerViewOptions) {
    this.container = container;
    this.options = options;
    this.rootEl = document.createElement('div');
    this.rootEl.className = `runner-screen${options.tvDisplayOnly ? ' receiver-mode' : ''}`;
    this.buildDom();
    this.container.replaceChildren(this.rootEl);

    if (!options.tvDisplayOnly) {
      this.bindKeyboard();
      this.bindFullscreenAndChrome();
    }
    this.resizeHandler = () => this.scrollActiveRailItem(true);
    window.addEventListener('resize', this.resizeHandler);
    this.requestWakeLock();
    this.clockRefreshTimer = setInterval(() => {
      if (this.lastSnapshot && this.lastSnapshot.status !== 'finished') {
        this.updateFinishPill(this.lastSnapshot);
      }
    }, 10_000);
  }

  setMuted(muted: boolean): void {
    this.options.muted = muted;
    if (this.muteBtnEl) {
      this.muteBtnEl.textContent = muted ? '🔇 Muted' : '🔊 Sound';
    }
  }

  showIdleMessage(title: string, subtitle: string): void {
    this.lastSnapshot = null;
    this.finishedAtMs = null;
    this.renderedRailKey = '';
    this.renderedRailStepIndex = -1;
    this.renderedRailFinished = false;
    this.stepRailListEl.innerHTML = '';
    this.effortFutureEl.innerHTML = '';
    this.effortPastEl.innerHTML = '';
    this.setEffortProgress(0);
    this.routineNameEl.textContent = 'TM Web';
    this.totalPillEl.textContent = 'CAST READY';
    this.finishPillEl.style.display = 'none';
    this.finishPillEl.textContent = '';
    this.groupLineEl.textContent = '';
    this.clockEl.textContent = '--:--';
    this.clockEl.className = 'runner-clock';
    this.stepLabelEl.textContent = title;
    this.badgesEl.innerHTML = '';
    this.statusPillEl.textContent = subtitle;
    this.statusPillEl.style.display = subtitle ? 'inline-block' : 'none';
    this.stepProgressEl.style.width = '0%';
    this.setEffortProgress(0);
    this.upNextCardEl.innerHTML = `<span class="up-next-tag">Ready</span><span class="up-next-label">Pick a routine on your phone and tap Cast</span>`;
  }

  render(snapshot: RunnerSnapshot): void {
    this.lastSnapshot = snapshot;
    if (snapshot.status === 'finished') {
      if (this.finishedAtMs === null) this.finishedAtMs = Date.now();
    } else {
      this.finishedAtMs = null;
    }

    this.routineNameEl.textContent = snapshot.routineName || 'Workout';
    const stepPos =
      snapshot.totalSteps > 0
        ? `Step ${Math.min(snapshot.stepIndex + 1, snapshot.totalSteps)}/${snapshot.totalSteps}`
        : '';
    this.totalPillEl.textContent = `${stepPos}  •  -${formatDurationMs(snapshot.totalRemainingMs)}`;
    this.updateFinishPill(snapshot);
    this.updateStepRail(snapshot);

    if (snapshot.status === 'finished') {
      this.groupLineEl.textContent = 'Workout Complete';
      this.clockEl.textContent = '00:00';
      this.clockEl.className = 'runner-clock';
      this.stepLabelEl.textContent = 'Great job!';
      this.badgesEl.innerHTML = `<span class="metric-badge metric-intensity-easy">Total ${formatDurationMs(snapshot.totalDurationMs)}</span>`;
      this.statusPillEl.textContent = 'Finished';
      this.statusPillEl.style.display = 'inline-block';
      this.stepProgressEl.style.width = '100%';
      this.setEffortProgress(1);
      this.upNextCardEl.innerHTML = `<span class="up-next-tag">Done</span><span class="up-next-label">${escapeHtml(snapshot.routineName)} completed</span>`;
    } else if (snapshot.currentStep) {
      const step = snapshot.currentStep;

      this.groupLineEl.innerHTML = renderLoopLineHtml(step);

      this.clockEl.textContent = formatDurationMs(snapshot.stepRemainingMs);
      const secsLeft = Math.ceil(snapshot.stepRemainingMs / 1000);
      const isUrgent =
        snapshot.status === 'running' &&
        snapshot.stepDurationMs > 5000 &&
        secsLeft <= 3 &&
        secsLeft > 0;
      const isWarn =
        snapshot.status === 'running' &&
        snapshot.stepDurationMs > 8000 &&
        secsLeft <= 5 &&
        secsLeft > 3;

      this.clockEl.className = `runner-clock${
        isUrgent ? ' countdown-urgent' : isWarn ? ' countdown-warn' : ''
      }`;

      this.stepLabelEl.textContent = step.label;
      this.badgesEl.innerHTML = renderBadgesHtml(step);

      if (snapshot.status === 'paused') {
        this.statusPillEl.textContent = 'Paused';
        this.statusPillEl.style.display = 'inline-block';
      } else if (snapshot.status === 'halted') {
        this.statusPillEl.textContent = 'Waiting — Tap Continue';
        this.statusPillEl.style.display = 'inline-block';
      } else {
        this.statusPillEl.style.display = 'none';
      }

      this.stepProgressEl.style.width = `${(snapshot.stepProgress * 100).toFixed(2)}%`;
      this.setEffortProgress(snapshot.totalProgress);

      if (snapshot.nextStep) {
        this.upNextCardEl.innerHTML = renderUpNextHtml(snapshot.nextStep);
      } else {
        this.upNextCardEl.innerHTML = `
          <span class="up-next-tag">Final Step</span>
          <div class="up-next-main">
            <div class="up-next-label">Finish strong!</div>
          </div>
        `;
      }
    }

    if (this.playBtnEl) {
      if (snapshot.status === 'running') {
        this.playBtnEl.textContent = '⏸ Pause';
      } else if (snapshot.status === 'halted') {
        this.playBtnEl.textContent = '▶ Continue';
      } else if (snapshot.status === 'finished') {
        this.playBtnEl.textContent = '↻ Restart';
      } else {
        this.playBtnEl.textContent = '▶ Start';
      }
    }

    if (!this.options.tvDisplayOnly) {
      if (snapshot.status !== 'running') {
        this.setControlsHidden(false);
        this.clearAutoHideTimer();
      } else if (!this.controlsHidden && this.hideControlsTimer === null) {
        this.scheduleAutoHide();
      }
    }
  }

  enterFullscreen(): void {
    if (document.fullscreenElement) return;
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (typeof el.requestFullscreen === 'function') {
      try {
        const res = el.requestFullscreen({ navigationUI: 'hide' });
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Fallback for browsers rejecting options object
        el.requestFullscreen().catch(() => {});
      }
    } else if (typeof el.webkitRequestFullscreen === 'function') {
      try {
        el.webkitRequestFullscreen();
      } catch {
        // Ignore
      }
    }
  }

  destroy(): void {
    this.clearAutoHideTimer();
    if (this.clockRefreshTimer !== null) {
      clearInterval(this.clockRefreshTimer);
      this.clockRefreshTimer = null;
    }
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    if (this.fullscreenHandler) {
      document.removeEventListener('fullscreenchange', this.fullscreenHandler);
      this.fullscreenHandler = null;
    }
    if (this.pointerMoveHandler) {
      this.rootEl.removeEventListener('pointermove', this.pointerMoveHandler);
      this.pointerMoveHandler = null;
    }
    if (this.resizeHandler) {
      window.removeEventListener('resize', this.resizeHandler);
      this.resizeHandler = null;
    }
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    this.releaseWakeLock();
  }

  private updateFinishPill(snapshot: RunnerSnapshot): void {
    if (snapshot.status === 'finished') {
      const doneAt = this.finishedAtMs ?? Date.now();
      this.finishPillEl.textContent = `Finished ${formatFinishTime(0, doneAt)}`;
      this.finishPillEl.style.display = 'inline-block';
    } else if (snapshot.totalSteps > 0) {
      this.finishPillEl.textContent = `Ends ${formatFinishTime(snapshot.totalRemainingMs)}`;
      this.finishPillEl.style.display = 'inline-block';
    } else {
      this.finishPillEl.style.display = 'none';
    }
  }

  private updateStepRail(snapshot: RunnerSnapshot): void {
    const items = snapshot.stepList ?? [];
    const key = `${snapshot.routineId}:${items.length}:${items[0]?.label ?? ''}`;
    const isFinished = snapshot.status === 'finished';
    let rebuilt = false;

    if (key !== this.renderedRailKey) {
      this.renderedRailKey = key;
      this.renderedRailStepIndex = -1;
      this.renderedRailFinished = false;
      rebuilt = true;

      this.stepRailListEl.innerHTML = items
        .map(
          (item) => `
            <div class="rail-step" data-step-index="${item.index}">
              <div class="rail-step-main">
                <div class="rail-step-label">${escapeHtml(item.label)}</div>
                ${item.groupTag ? `<div class="rail-step-meta">${escapeHtml(item.groupTag)}</div>` : ''}
              </div>
              <span class="rail-step-dur">${formatDurationMs(item.length)}</span>
            </div>
          `,
        )
        .join('');

      this.effortFutureEl.innerHTML = renderStepListProfileSvg(items, {
        compact: true,
        monochrome: false,
        width: 800,
        height: 44,
      });
      this.effortPastEl.innerHTML = renderStepListProfileSvg(items, {
        compact: true,
        monochrome: true,
        width: 800,
        height: 44,
      });
    }

    if (
      !rebuilt &&
      snapshot.stepIndex === this.renderedRailStepIndex &&
      isFinished === this.renderedRailFinished
    ) {
      return;
    }

    this.renderedRailStepIndex = snapshot.stepIndex;
    this.renderedRailFinished = isFinished;

    const nodes = this.stepRailListEl.children;
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i] as HTMLElement;
      const isDone = isFinished || i < snapshot.stepIndex;
      const isCurrent = !isFinished && i === snapshot.stepIndex;
      const isNext = !isFinished && i === snapshot.stepIndex + 1;

      el.classList.toggle('is-done', isDone);
      el.classList.toggle('is-current', isCurrent);
      el.classList.toggle('is-next', isNext);
    }

    requestAnimationFrame(() => this.scrollActiveRailItem(rebuilt));
  }

  private setEffortProgress(progress: number): void {
    const clamped = Math.max(0, Math.min(1, progress));
    const pct = clamped * 100;
    const rightInset = (100 - pct).toFixed(3);
    this.effortPastEl.style.clipPath = `inset(0 ${rightInset}% 0 0)`;
    this.effortPlayheadEl.style.left = `${pct.toFixed(3)}%`;
    this.effortPlayheadEl.style.opacity = clamped > 0 && clamped < 1 ? '1' : '0';
  }

  private scrollActiveRailItem(instant = false): void {
    const rail = this.stepRailEl;
    if (!rail || rail.clientHeight === 0) return;
    const active =
      rail.querySelector<HTMLElement>('.rail-step.is-current') ??
      (this.renderedRailFinished
        ? (this.stepRailListEl.lastElementChild as HTMLElement | null)
        : null);
    if (!active) return;

    const targetTop =
      active.offsetTop - rail.clientHeight / 2 + active.offsetHeight / 2;
    rail.scrollTo({
      top: Math.max(0, targetTop),
      behavior: instant ? 'auto' : 'smooth',
    });
  }

  private buildDom(): void {
    const cb = this.options.callbacks;
    this.rootEl.innerHTML = `
      <div class="runner-header">
        <h2 class="runner-routine-name"></h2>
        <div class="runner-header-right">
          ${
            this.options.castDeviceName
              ? `<div class="runner-cast-pill">📺 ${escapeHtml(this.options.castDeviceName)}</div>`
              : ''
          }
          <div class="runner-total-pill"></div>
          <div class="runner-finish-pill" style="display:none"></div>
          ${
            this.options.tvDisplayOnly
              ? ''
              : `<button class="btn btn-sm runner-chrome" data-action="fullscreen" title="Fullscreen (F)">⛶ Fullscreen</button>
                 <button class="btn btn-sm runner-chrome" data-action="exit" title="Back to library (Esc)">${this.options.castDeviceName ? '← Library' : '✕ Close'}</button>`
          }
        </div>
      </div>

      <div class="runner-body">
        <aside class="runner-rail" aria-label="Routine steps">
          <div class="runner-rail-list"></div>
        </aside>

        <div class="runner-center">
          <div class="runner-group-line"></div>
          <div class="runner-clock">00:00</div>
          <div class="runner-step-label"></div>
          <div class="runner-badges"></div>
          <div class="runner-status-pill" style="display:none"></div>
        </div>
      </div>

      <div class="runner-bars">
        <div class="progress-track">
          <div class="progress-fill-step" style="width:0%"></div>
        </div>
        <div class="effort-progress" aria-label="Overall workout effort progress">
          <div class="effort-layer effort-future"></div>
          <div class="effort-layer effort-past" style="clip-path:inset(0 100% 0 0)"></div>
          <div class="effort-playhead" style="left:0%;opacity:0"></div>
        </div>
      </div>

      <div class="runner-footer">
        <div class="up-next-card"></div>
        ${
          this.options.tvDisplayOnly
            ? ''
            : `<div class="runner-controls runner-chrome">
                <button class="btn" data-action="prev-group" title="Previous group (Shift+←)">⏪</button>
                <button class="btn" data-action="prev" title="Previous step (←)">⏮</button>
                <button class="btn btn-primary" data-action="toggle" title="Play / Pause (Space)">▶ Start</button>
                <button class="btn" data-action="next" title="Next step (→)">⏭</button>
                <button class="btn" data-action="next-group" title="Next group (Shift+→)">⏩</button>
                <button class="btn" data-action="add15" title="Add 15 seconds (+)">+15s</button>
                <button class="btn" data-action="restart" title="Restart">↻</button>
                <button class="btn" data-action="mute" title="Toggle Sound (M)">${this.options.muted ? '🔇 Muted' : '🔊 Sound'}</button>
                ${this.options.showSaveButton ? `<button class="btn" data-action="save">💾 Save</button>` : ''}
                ${
                  this.options.castDeviceName
                    ? `<button class="btn btn-danger" data-action="stop-cast" title="Stop casting on TV">⏹ Stop Cast</button>`
                    : this.options.showCastButton
                      ? `<button class="btn btn-cast" data-action="cast">📺 Cast</button>`
                      : ''
                }
              </div>`
        }
      </div>
    `;

    this.routineNameEl = this.rootEl.querySelector('.runner-routine-name')!;
    this.totalPillEl = this.rootEl.querySelector('.runner-total-pill')!;
    this.finishPillEl = this.rootEl.querySelector('.runner-finish-pill')!;
    this.stepRailEl = this.rootEl.querySelector('.runner-rail')!;
    this.stepRailListEl = this.rootEl.querySelector('.runner-rail-list')!;
    this.groupLineEl = this.rootEl.querySelector('.runner-group-line')!;
    this.clockEl = this.rootEl.querySelector('.runner-clock')!;
    this.stepLabelEl = this.rootEl.querySelector('.runner-step-label')!;
    this.badgesEl = this.rootEl.querySelector('.runner-badges')!;
    this.statusPillEl = this.rootEl.querySelector('.runner-status-pill')!;
    this.stepProgressEl = this.rootEl.querySelector('.progress-fill-step')!;
    this.effortFutureEl = this.rootEl.querySelector('.effort-future')!;
    this.effortPastEl = this.rootEl.querySelector('.effort-past')!;
    this.effortPlayheadEl = this.rootEl.querySelector('.effort-playhead')!;
    this.upNextCardEl = this.rootEl.querySelector('.up-next-card')!;
    this.playBtnEl = this.rootEl.querySelector('[data-action="toggle"]');
    this.muteBtnEl = this.rootEl.querySelector('[data-action="mute"]');
    this.fullscreenBtnEl = this.rootEl.querySelector('[data-action="fullscreen"]');

    if (!this.options.tvDisplayOnly && cb) {
      this.rootEl.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;

        // 1. Always handle explicit action buttons first
        const btn = target.closest<HTMLElement>('[data-action]');
        if (btn) {
          this.revealControls();
          const action = btn.dataset.action;
          if (action === 'toggle') cb.onTogglePlayPause?.();
          else if (action === 'prev') cb.onPrev?.();
          else if (action === 'next') cb.onNext?.();
          else if (action === 'prev-group') cb.onPrevGroup?.();
          else if (action === 'next-group') cb.onNextGroup?.();
          else if (action === 'add15') cb.onAddTime?.(15_000);
          else if (action === 'restart') cb.onRestart?.();
          else if (action === 'mute') cb.onToggleMute?.();
          else if (action === 'exit') cb.onExit?.();
          else if (action === 'cast') cb.onCastCurrent?.();
          else if (action === 'stop-cast') cb.onStopCast?.();
          else if (action === 'save') {
            this.clearAutoHideTimer();
            Promise.resolve(cb.onSaveRoutine?.()).then((saved) => {
              if (saved) {
                btn.textContent = '✓ Saved';
                (btn as HTMLButtonElement).disabled = true;
              }
              this.revealControls();
            });
          } else if (action === 'fullscreen') this.toggleFullscreen();
          return;
        }

        // 2. Tapping inside the controls bar gap should keep controls open (never dismiss on a near-miss)
        if (target.closest('.runner-controls')) {
          this.revealControls();
          return;
        }

        // 3. When controls are hidden, tapping anywhere wakes them cleanly without accidental step jumps
        if (this.controlsHidden) {
          this.revealControls();
          return;
        }

        // 4. When controls are visible, tapping a step in the left rail jumps directly to it
        const railStep = target.closest<HTMLElement>('[data-step-index]');
        if (railStep?.dataset.stepIndex !== undefined) {
          this.revealControls();
          const idx = parseInt(railStep.dataset.stepIndex, 10);
          if (!Number.isNaN(idx)) cb.onJumpToStep?.(idx);
          return;
        }

        // 5. Tapping open background while running hides controls
        if (this.lastSnapshot?.status === 'running') {
          this.setControlsHidden(true);
          this.clearAutoHideTimer();
        }
      });
    }
  }

  private bindKeyboard(): void {
    const cb = this.options.callbacks;
    this.keydownHandler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      this.revealControls();
      if (e.code === 'Space') {
        e.preventDefault();
        cb?.onTogglePlayPause?.();
      } else if (e.key === 'ArrowRight' && e.shiftKey) {
        cb?.onNextGroup?.();
      } else if (e.key === 'ArrowLeft' && e.shiftKey) {
        cb?.onPrevGroup?.();
      } else if (e.key === 'ArrowRight') {
        cb?.onNext?.();
      } else if (e.key === 'ArrowLeft') {
        cb?.onPrev?.();
      } else if (e.key === '+' || e.key === '=') {
        cb?.onAddTime?.(15_000);
      } else if (e.key.toLowerCase() === 'm') {
        cb?.onToggleMute?.();
      } else if (e.key.toLowerCase() === 'f') {
        this.toggleFullscreen();
      } else if (e.key === 'Escape' && !document.fullscreenElement) {
        cb?.onExit?.();
      }
    };
    window.addEventListener('keydown', this.keydownHandler);
  }

  private bindFullscreenAndChrome(): void {
    this.fullscreenHandler = () => {
      const isFs = Boolean(document.fullscreenElement);
      if (this.fullscreenBtnEl) {
        this.fullscreenBtnEl.textContent = isFs ? '✕ Exit FS' : '⛶ Fullscreen';
      }
    };
    document.addEventListener('fullscreenchange', this.fullscreenHandler);

    this.pointerMoveHandler = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        this.revealControls();
      }
    };
    this.rootEl.addEventListener('pointermove', this.pointerMoveHandler);
  }

  private setControlsHidden(hidden: boolean): void {
    this.controlsHidden = hidden;
    this.rootEl.classList.toggle('controls-hidden', hidden);
  }

  private revealControls(): void {
    this.setControlsHidden(false);
    this.clearAutoHideTimer();
    if (this.lastSnapshot?.status === 'running') {
      this.scheduleAutoHide();
    }
  }

  private scheduleAutoHide(): void {
    this.clearAutoHideTimer();
    this.hideControlsTimer = setTimeout(() => {
      this.hideControlsTimer = null;
      if (this.lastSnapshot?.status === 'running') {
        this.setControlsHidden(true);
      }
    }, 6000);
  }

  private clearAutoHideTimer(): void {
    if (this.hideControlsTimer !== null) {
      clearTimeout(this.hideControlsTimer);
      this.hideControlsTimer = null;
    }
  }

  private toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      this.enterFullscreen();
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  private async requestWakeLock(): Promise<void> {
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> };
      };
      if (nav.wakeLock) {
        this.wakeLock = await nav.wakeLock.request('screen');
      }
    } catch {
      // Wake Lock not available or denied
    }
  }

  private releaseWakeLock(): void {
    if (this.wakeLock) {
      this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
  }
}
