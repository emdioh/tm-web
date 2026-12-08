import { flattenTimer } from '../core/flattenTimer';
import {
  difficultyClass,
  formatDifficultyLabel,
  formatDurationMs,
  formatDurationShort,
} from '../core/formatters';
import { calculateTimerSummary } from '../core/summaryCalculator';
import type { DifficultyLevel, TimerRoutine } from '../core/types';
import {
  DEFAULT_GENERATOR_CONFIG,
  generateWorkoutRoutine,
  WORKOUT_STYLES,
  type GeneratorConfig,
  type StandingPreference,
  type WorkoutStyleId,
} from '../core/workoutGenerator';
import { renderWorkoutProfileSvg } from './profileChart';

const GEN_CONFIG_KEY = 'tm_web_generator_config_v1';

export interface GeneratorModalCallbacks {
  onQuickRide: (routine: TimerRoutine) => void;
  onCastNow: (routine: TimerRoutine) => void;
  onSaveToLibrary: (routine: TimerRoutine) => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadSavedGeneratorConfig(defaultCountdown: number): GeneratorConfig {
  try {
    const raw = localStorage.getItem(GEN_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GeneratorConfig>;
      return {
        ...DEFAULT_GENERATOR_CONFIG,
        ...parsed,
        countdownSeconds: defaultCountdown,
        customName: '',
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { ...DEFAULT_GENERATOR_CONFIG, countdownSeconds: defaultCountdown };
}

function persistGeneratorConfig(cfg: GeneratorConfig): void {
  try {
    const toSave: Partial<GeneratorConfig> = {
      durationMinutes: cfg.durationMinutes,
      difficulty: cfg.difficulty,
      styles: cfg.styles,
      standing: cfg.standing,
      warmupMinutes: cfg.warmupMinutes,
      cooldownMinutes: cfg.cooldownMinutes,
    };
    localStorage.setItem(GEN_CONFIG_KEY, JSON.stringify(toSave));
  } catch {
    // Ignore storage errors
  }
}

export function openGeneratorModal(
  defaultCountdown: number,
  callbacks: GeneratorModalCallbacks,
): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const close = () => backdrop.remove();

  let config: GeneratorConfig = loadSavedGeneratorConfig(defaultCountdown);
  let seed = Math.floor(Math.random() * 0xffffffff);
  let currentRoutine: TimerRoutine = generateWorkoutRoutine({ ...config, seed });

  const regenerate = (newSeed = false) => {
    if (newSeed) seed = Math.floor(Math.random() * 0xffffffff);
    persistGeneratorConfig(config);
    currentRoutine = generateWorkoutRoutine({ ...config, seed });
    renderPreview();
  };

  backdrop.innerHTML = `
    <div class="modal modal-wide" role="dialog" aria-modal="true" aria-label="Generate Workout Routine">
      <div class="modal-header">
        <h2>⚡ Routine Generator</h2>
        <button class="btn btn-sm" data-close>✕</button>
      </div>

      <div class="gen-grid">
        <div class="field">
          <label>Duration</label>
          <div class="field-row">
            ${[20, 30, 40, 45, 60, 75]
              .map(
                (m) =>
                  `<button class="pill ${config.durationMinutes === m ? 'active' : ''}" data-dur="${m}">${m}m</button>`,
              )
              .join('')}
            <input id="gen-dur-input" class="input" type="number" min="10" max="120" step="5" value="${config.durationMinutes}" style="width:78px;" aria-label="Duration in minutes" />
          </div>
        </div>

        <div class="field">
          <label>Target Difficulty</label>
          <div class="field-row">
            ${(
              [
                ['EASY', 'Easy'],
                ['MODERATE', 'Moderate'],
                ['HARD', 'Hard'],
                ['VERY_HARD', 'Very Hard'],
              ] as Array<[DifficultyLevel, string]>
            )
              .map(
                ([lvl, label]) =>
                  `<button class="pill ${config.difficulty === lvl ? 'active' : ''}" data-diff="${lvl}">${label}</button>`,
              )
              .join('')}
          </div>
        </div>
      </div>

      <div class="field">
        <div class="field-row" style="justify-content:space-between;">
          <label>Workout Styles (pick one or mix &amp; match)</label>
          <div class="field-row" style="gap:6px;">
            <button class="btn btn-sm" data-preset="all">All</button>
            <button class="btn btn-sm" data-preset="climbs">Climbs</button>
            <button class="btn btn-sm" data-preset="intervals">Intervals</button>
            <button class="btn btn-sm" data-preset="endurance">Tempo</button>
          </div>
        </div>
        <div class="style-pill-grid" id="gen-styles">
          ${WORKOUT_STYLES.map((s) => {
            const active =
              config.styles.length === 0 || config.styles.includes(s.id);
            return `<button class="pill style-pill ${active ? 'active' : ''}" data-style="${s.id}" title="${escapeHtml(s.description)}">${escapeHtml(s.name)}</button>`;
          }).join('')}
        </div>
      </div>

      <div class="gen-grid">
        <div class="field">
          <label>Standing Efforts</label>
          <div class="field-row">
            ${(
              [
                ['none', 'None'],
                ['some', 'Some'],
                ['lots', 'Lots'],
              ] as Array<[StandingPreference, string]>
            )
              .map(
                ([val, label]) =>
                  `<button class="pill ${config.standing === val ? 'active' : ''}" data-standing="${val}">${label}</button>`,
              )
              .join('')}
          </div>
        </div>

        <div class="field-row" style="gap:12px;">
          <div class="field" style="flex:1;min-width:90px;">
            <label for="gen-warmup">Warm-up (m)</label>
            <input id="gen-warmup" class="input" type="number" min="0" max="15" value="${config.warmupMinutes}" />
          </div>
          <div class="field" style="flex:1;min-width:90px;">
            <label for="gen-cooldown">Cool-down (m)</label>
            <input id="gen-cooldown" class="input" type="number" min="0" max="15" value="${config.cooldownMinutes}" />
          </div>
        </div>
      </div>

      <div class="field">
        <label for="gen-name">Routine Name (optional — leave blank to auto-name)</label>
        <input id="gen-name" class="input" type="text" placeholder="Auto-generated from styles & difficulty" value="" />
      </div>

      <div class="gen-preview" id="gen-preview"></div>

      <div class="field-row" style="justify-content:space-between;">
        <button class="btn" id="gen-shuffle-btn">🎲 Shuffle</button>
        <div class="field-row" style="gap:8px;">
          <button class="btn" id="gen-save-btn">💾 Save to Library</button>
          <button class="btn btn-cast" id="gen-cast-btn">📺 Cast Now</button>
          <button class="btn btn-primary" id="gen-quick-btn">▶ Quick Ride</button>
        </div>
      </div>
    </div>
  `;

  const previewEl = backdrop.querySelector<HTMLElement>('#gen-preview')!;
  const durInput = backdrop.querySelector<HTMLInputElement>('#gen-dur-input')!;
  const warmupInput = backdrop.querySelector<HTMLInputElement>('#gen-warmup')!;
  const cooldownInput = backdrop.querySelector<HTMLInputElement>('#gen-cooldown')!;
  const nameInput = backdrop.querySelector<HTMLInputElement>('#gen-name')!;

  const syncStylePills = () => {
    backdrop.querySelectorAll<HTMLElement>('[data-style]').forEach((btn) => {
      const id = btn.dataset.style as WorkoutStyleId;
      btn.classList.toggle(
        'active',
        config.styles.length === 0 || config.styles.includes(id),
      );
    });
  };

  const renderPreview = () => {
    const summary = calculateTimerSummary(currentRoutine);
    const flat = flattenTimer(currentRoutine);
    const diffCls = difficultyClass(summary.difficultyLevel);
    const diffLabel = formatDifficultyLabel(summary.difficultyLevel);
    const factorStr =
      summary.activeDuration > 0
        ? ` ${summary.difficultyFactor.toFixed(2)}×`
        : '';

    const stepsHtml = flat
      .map(
        (s, idx) => `
          <div class="step-preview-row">
            <span>${idx + 1}. <strong>${escapeHtml(s.label)}</strong>${
              s.groupName
                ? ` <em>(${escapeHtml(s.groupName)}${
                    s.groupTotalLoops > 1
                      ? ` ${s.groupLoop}/${s.groupTotalLoops}`
                      : ''
                  })</em>`
                : ''
            }</span>
            <span style="font-family:var(--font-mono);white-space:nowrap;">${formatDurationMs(s.length)}</span>
          </div>
        `,
      )
      .join('');

    previewEl.innerHTML = `
      <div class="gen-preview-head">
        <div class="gen-preview-title">${escapeHtml(currentRoutine.name)}</div>
        <div class="routine-stats">
          <span class="stat-chip">⏱ ${formatDurationShort(summary.totalDuration)}</span>
          <span class="stat-chip ${diffCls}">${diffLabel}${factorStr}</span>
          <span class="stat-chip">${summary.stepCount} steps</span>
        </div>
      </div>
      <div class="profile-chart-wrap">
        ${renderWorkoutProfileSvg(currentRoutine, { compact: false })}
      </div>
      <div class="profile-legend">
        <span><i style="background:#475569"></i>Recovery</span>
        <span><i style="background:#22c55e"></i>50%</span>
        <span><i style="background:#38bdf8"></i>70%</span>
        <span><i style="background:#eab308"></i>90%</span>
        <span><i style="background:#f97316"></i>100%</span>
        <span><i style="background:#ef4444"></i>120%</span>
        <span><i style="background:#d946ef"></i>130%</span>
        <span><i style="background:#fef08a"></i>Standing</span>
      </div>
      <details>
        <summary style="cursor:pointer;font-size:13px;color:var(--text-muted);font-weight:600;">
          Preview all ${flat.length} steps
        </summary>
        <div class="step-preview-list" style="margin-top:8px;">${stepsHtml}</div>
      </details>
    `;
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      close();
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('[data-close]')) {
      close();
      return;
    }

    const durBtn = target.closest<HTMLElement>('[data-dur]');
    if (durBtn?.dataset.dur) {
      config.durationMinutes = Number(durBtn.dataset.dur);
      durInput.value = String(config.durationMinutes);
      backdrop.querySelectorAll<HTMLElement>('[data-dur]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.dur) === config.durationMinutes);
      });
      regenerate(false);
      return;
    }

    const diffBtn = target.closest<HTMLElement>('[data-diff]');
    if (diffBtn?.dataset.diff) {
      config.difficulty = diffBtn.dataset.diff as DifficultyLevel;
      backdrop.querySelectorAll<HTMLElement>('[data-diff]').forEach((b) => {
        b.classList.toggle('active', b.dataset.diff === config.difficulty);
      });
      regenerate(false);
      return;
    }

    const standBtn = target.closest<HTMLElement>('[data-standing]');
    if (standBtn?.dataset.standing) {
      config.standing = standBtn.dataset.standing as StandingPreference;
      backdrop.querySelectorAll<HTMLElement>('[data-standing]').forEach((b) => {
        b.classList.toggle('active', b.dataset.standing === config.standing);
      });
      regenerate(false);
      return;
    }

    const presetBtn = target.closest<HTMLElement>('[data-preset]');
    if (presetBtn?.dataset.preset) {
      const preset = presetBtn.dataset.preset;
      if (preset === 'all') {
        config.styles = WORKOUT_STYLES.map((s) => s.id);
      } else if (preset === 'climbs') {
        config.styles = ['gear_ramp', 'torque_climbs', 'rolling_hills'];
      } else if (preset === 'intervals') {
        config.styles = ['vo2_max', 'over_unders', 'micro_bursts', 'pyramid'];
      } else if (preset === 'endurance') {
        config.styles = ['sweet_spot', 'progressive_build', 'cadence_drills'];
      }
      syncStylePills();
      regenerate(true);
      return;
    }

    const styleBtn = target.closest<HTMLElement>('[data-style]');
    if (styleBtn?.dataset.style) {
      const id = styleBtn.dataset.style as WorkoutStyleId;
      const currentList =
        config.styles.length === 0
          ? WORKOUT_STYLES.map((s) => s.id)
          : [...config.styles];
      if (currentList.includes(id)) {
        // Keep at least one style selected
        if (currentList.length > 1) {
          config.styles = currentList.filter((s) => s !== id);
        }
      } else {
        config.styles = [...currentList, id];
      }
      syncStylePills();
      regenerate(true);
      return;
    }
  });

  durInput.addEventListener('change', () => {
    const val = Math.max(10, Math.min(120, parseInt(durInput.value, 10) || 40));
    config.durationMinutes = val;
    durInput.value = String(val);
    backdrop.querySelectorAll<HTMLElement>('[data-dur]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.dur) === val);
    });
    regenerate(false);
  });

  warmupInput.addEventListener('change', () => {
    config.warmupMinutes = Math.max(0, Math.min(15, parseInt(warmupInput.value, 10) || 0));
    warmupInput.value = String(config.warmupMinutes);
    regenerate(false);
  });

  cooldownInput.addEventListener('change', () => {
    config.cooldownMinutes = Math.max(0, Math.min(15, parseInt(cooldownInput.value, 10) || 0));
    cooldownInput.value = String(config.cooldownMinutes);
    regenerate(false);
  });

  nameInput.addEventListener('input', () => {
    config.customName = nameInput.value;
    regenerate(false);
  });

  backdrop.querySelector('#gen-shuffle-btn')?.addEventListener('click', () => {
    regenerate(true);
  });

  backdrop.querySelector('#gen-save-btn')?.addEventListener('click', () => {
    callbacks.onSaveToLibrary(currentRoutine);
    close();
  });

  backdrop.querySelector('#gen-cast-btn')?.addEventListener('click', () => {
    callbacks.onCastNow(currentRoutine);
    close();
  });

  backdrop.querySelector('#gen-quick-btn')?.addEventListener('click', () => {
    callbacks.onQuickRide(currentRoutine);
    close();
  });

  renderPreview();
  document.body.appendChild(backdrop);
}
