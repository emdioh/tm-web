import {
  difficultyClass,
  formatDifficultyLabel,
  formatDurationShort,
} from '../core/formatters';
import { exportToYaml, generateId, parseRoutinesText } from '../core/parsers';
import {
  makeRoutineSeatedOnly,
  scaleRoutineDuration,
  shiftRoutineIntensity,
} from '../core/routineTransforms';
import { calculateTimerSummary } from '../core/summaryCalculator';
import type { Folder, TimerRoutine } from '../core/types';
import { renderWorkoutProfileSvg } from './profileChart';

export interface EditRoutineModalCallbacks {
  onSave: (updated: TimerRoutine, folderName: string) => void;
  onSaveAsCopy: (copy: TimerRoutine, folderName: string) => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openEditRoutineModal(
  original: TimerRoutine,
  folders: Folder[],
  callbacks: EditRoutineModalCallbacks,
): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const initialFolderName =
    folders.find((f) => f.id === original.folderId)?.name ?? '';

  let workingRoutine: TimerRoutine = structuredClone(original);
  let workingFolderName = initialFolderName;
  let parseError: string | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const close = () => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    window.removeEventListener('keydown', onKeydown);
    backdrop.remove();
  };

  const onKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKeydown);

  const folderOptions = Array.from(
    new Set(folders.map((f) => f.name).filter(Boolean)),
  );

  const serializeRoutineToYaml = (r: TimerRoutine, folderName: string): string => {
    const tempFolders: Folder[] = folderName
      ? [{ id: 9999, name: folderName }]
      : [];
    const normalized: TimerRoutine = {
      ...r,
      folderId: folderName ? 9999 : 0,
    };
    return exportToYaml([normalized], tempFolders);
  };

  backdrop.innerHTML = `
    <div class="modal modal-wide" role="dialog" aria-modal="true" aria-label="Edit Routine">
      <div class="modal-header">
        <h2>✎ Edit Routine</h2>
        <button class="btn btn-sm" type="button" data-close>✕</button>
      </div>

      <div class="gen-grid">
        <div class="field">
          <label for="edit-routine-name">Routine Name</label>
          <input id="edit-routine-name" class="input" type="text" value="${escapeHtml(original.name)}" />
        </div>
        <div class="field">
          <label for="edit-routine-folder">Folder</label>
          <input id="edit-routine-folder" class="input" type="text" list="edit-folder-list" value="${escapeHtml(initialFolderName)}" placeholder="Leave blank for Default" />
          <datalist id="edit-folder-list">
            ${folderOptions.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('')}
          </datalist>
        </div>
      </div>

      <div class="field">
        <label>Quick Tweaks</label>
        <div class="field-row" style="gap:6px;">
          <button class="btn btn-sm" type="button" data-tweak="easier">− Easier</button>
          <button class="btn btn-sm" type="button" data-tweak="harder">+ Harder</button>
          <button class="btn btn-sm" type="button" data-tweak="shorter">− Shorter</button>
          <button class="btn btn-sm" type="button" data-tweak="longer">+ Longer</button>
          <button class="btn btn-sm" type="button" data-tweak="seated">Seated Only</button>
          <button class="btn btn-sm" type="button" data-tweak="reset" style="margin-left:auto;">↺ Reset</button>
        </div>
      </div>

      <div id="edit-preview" class="gen-preview"></div>
      <div id="edit-error" class="banner error" style="display:none"></div>

      <div class="field">
        <label for="edit-yaml">Routine Definition (YAML)</label>
        <textarea id="edit-yaml" class="textarea" spellcheck="false" style="min-height:240px;"></textarea>
        <span class="hint">
          Edit steps, durations (<code>5m</code>, <code>1m30s</code>, <code>0:45</code>), efforts (<code>50%</code>–<code>130%</code>), cadence (<code>@90RPM</code>), position (<code>Seated</code>/<code>Standing</code>), or repeats. Live preview updates as you type.
        </span>
      </div>

      <div class="field-row" style="justify-content:space-between;">
        <button class="btn" type="button" data-close>Cancel</button>
        <div class="field-row" style="gap:8px;">
          <button class="btn" type="button" id="edit-copy-btn">📋 Save as Copy</button>
          <button class="btn btn-primary" type="button" id="edit-save-btn">💾 Save Changes</button>
        </div>
      </div>
    </div>
  `;

  const nameInput = backdrop.querySelector<HTMLInputElement>('#edit-routine-name')!;
  const folderInput = backdrop.querySelector<HTMLInputElement>('#edit-routine-folder')!;
  const yamlInput = backdrop.querySelector<HTMLTextAreaElement>('#edit-yaml')!;
  const previewEl = backdrop.querySelector<HTMLElement>('#edit-preview')!;
  const errorEl = backdrop.querySelector<HTMLElement>('#edit-error')!;
  const saveBtn = backdrop.querySelector<HTMLButtonElement>('#edit-save-btn')!;
  const copyBtn = backdrop.querySelector<HTMLButtonElement>('#edit-copy-btn')!;

  const updateActionButtons = () => {
    const invalid = parseError !== null || !nameInput.value.trim();
    saveBtn.disabled = invalid;
    copyBtn.disabled = invalid;
  };

  const renderPreview = () => {
    if (parseError) {
      errorEl.style.display = 'flex';
      errorEl.textContent = parseError;
    } else {
      errorEl.style.display = 'none';
      errorEl.textContent = '';
    }

    const summary = calculateTimerSummary(workingRoutine);
    const diffCls = difficultyClass(summary.difficultyLevel);
    const diffLabel = formatDifficultyLabel(summary.difficultyLevel);
    const factorStr =
      summary.activeDuration > 0
        ? ` ${summary.difficultyFactor.toFixed(2)}×`
        : '';

    previewEl.innerHTML = `
      <div class="gen-preview-head">
        <div class="gen-preview-title">${escapeHtml(workingRoutine.name)}</div>
        <div class="routine-stats">
          <span class="stat-chip">⏱ ${formatDurationShort(summary.totalDuration)}</span>
          <span class="stat-chip ${diffCls}">${diffLabel}${factorStr}</span>
          <span class="stat-chip">${summary.stepCount} steps</span>
        </div>
      </div>
      <div class="profile-chart-wrap">
        ${renderWorkoutProfileSvg(workingRoutine, { compact: false })}
      </div>
    `;
    updateActionButtons();
  };

  const syncTextareaFromWorking = () => {
    yamlInput.value = serializeRoutineToYaml(workingRoutine, workingFolderName);
  };

  const parseFromTextarea = () => {
    try {
      const parsed = parseRoutinesText(yamlInput.value, 'edited');
      const next = parsed.routines[0];
      if (!next) {
        parseError = 'No routine found in YAML.';
      } else {
        workingRoutine = { ...next, id: original.id, legacyId: original.legacyId };
        const parsedFolder =
          parsed.folders.find((f) => f.id === next.folderId)?.name ?? '';
        workingFolderName = parsedFolder;
        if (document.activeElement !== nameInput) {
          nameInput.value = workingRoutine.name;
        }
        if (document.activeElement !== folderInput) {
          folderInput.value = workingFolderName;
        }
        parseError = null;
      }
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
    }
    renderPreview();
  };

  nameInput.addEventListener('input', () => {
    const val = nameInput.value.trim();
    if (val && parseError === null) {
      workingRoutine = { ...workingRoutine, name: val };
      syncTextareaFromWorking();
      renderPreview();
    } else {
      updateActionButtons();
    }
  });

  folderInput.addEventListener('input', () => {
    workingFolderName = folderInput.value.trim();
    if (parseError === null) {
      syncTextareaFromWorking();
      renderPreview();
    }
  });

  yamlInput.addEventListener('input', () => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      parseFromTextarea();
    }, 120);
  });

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

    const tweakBtn = target.closest<HTMLElement>('[data-tweak]');
    if (tweakBtn?.dataset.tweak) {
      const tweak = tweakBtn.dataset.tweak;
      if (tweak === 'reset') {
        workingRoutine = structuredClone(original);
        workingFolderName = initialFolderName;
        nameInput.value = workingRoutine.name;
        folderInput.value = workingFolderName;
        parseError = null;
        syncTextareaFromWorking();
        renderPreview();
        return;
      }

      if (parseError !== null) {
        // Ensure latest textarea parse attempt before applying tweak
        parseFromTextarea();
        if (parseError !== null) return;
      }

      if (tweak === 'easier') {
        workingRoutine = shiftRoutineIntensity(workingRoutine, -1);
      } else if (tweak === 'harder') {
        workingRoutine = shiftRoutineIntensity(workingRoutine, 1);
      } else if (tweak === 'shorter') {
        workingRoutine = scaleRoutineDuration(workingRoutine, 0.8);
      } else if (tweak === 'longer') {
        workingRoutine = scaleRoutineDuration(workingRoutine, 1.25);
      } else if (tweak === 'seated') {
        workingRoutine = makeRoutineSeatedOnly(workingRoutine);
      }
      syncTextareaFromWorking();
      renderPreview();
    }
  });

  saveBtn.addEventListener('click', () => {
    parseFromTextarea();
    if (parseError !== null) return;
    const finalName = nameInput.value.trim() || workingRoutine.name;
    callbacks.onSave({ ...workingRoutine, name: finalName }, folderInput.value.trim());
    close();
  });

  copyBtn.addEventListener('click', () => {
    parseFromTextarea();
    if (parseError !== null) return;
    const baseName = nameInput.value.trim() || workingRoutine.name;
    const copyName =
      baseName.toLowerCase() === original.name.toLowerCase()
        ? `${baseName} (Copy)`
        : baseName;
    callbacks.onSaveAsCopy(
      { ...workingRoutine, id: generateId('tm'), legacyId: undefined, name: copyName },
      folderInput.value.trim(),
    );
    close();
  });

  syncTextareaFromWorking();
  renderPreview();
  document.body.appendChild(backdrop);
}
