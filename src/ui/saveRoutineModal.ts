import type { Folder } from '../core/types';

export interface SaveRoutineResult {
  name: string;
  folderName: string;
}

export interface SaveRoutineModalOptions {
  title?: string;
  submitLabel?: string;
}

export function openSaveRoutineModal(
  initialName: string,
  folders: Folder[],
  defaultFolderName = 'Generated',
  options: SaveRoutineModalOptions = {},
): Promise<SaveRoutineResult | null> {
  return new Promise((resolve) => {
    const title = options.title ?? '💾 Save Routine';
    const submitLabel = options.submitLabel ?? '💾 Save';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    let settled = false;
    const finish = (result: SaveRoutineResult | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('keydown', onKeydown, true);
      backdrop.remove();
      resolve(result);
    };

    const folderNames = Array.from(
      new Set([
        ...(defaultFolderName ? [defaultFolderName] : []),
        ...folders.map((f) => f.name).filter(Boolean),
      ]),
    );

    const escapeAttr = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    backdrop.innerHTML = `
      <div class="modal" style="width:min(460px,100%);" role="dialog" aria-modal="true" aria-label="${escapeAttr(title)}">
        <div class="modal-header">
          <h2>${escapeAttr(title)}</h2>
          <button class="btn btn-sm" type="button" data-close>✕</button>
        </div>

        <form id="save-routine-form" style="display:flex;flex-direction:column;gap:14px;">
          <div class="field">
            <label for="save-routine-name">Routine Name</label>
            <input
              id="save-routine-name"
              class="input"
              type="text"
              required
              value="${escapeAttr(initialName)}"
              placeholder="e.g. Tuesday Climbing Mix"
            />
          </div>

          <div class="field">
            <label for="save-routine-folder">Folder</label>
            <input
              id="save-routine-folder"
              class="input"
              type="text"
              list="save-folder-options"
              value="${escapeAttr(defaultFolderName)}"
              placeholder="Leave blank for Default"
            />
            <datalist id="save-folder-options">
              ${folderNames.map((n) => `<option value="${escapeAttr(n)}"></option>`).join('')}
            </datalist>
          </div>

          <div class="field-row" style="justify-content:flex-end;">
            <button class="btn" type="button" data-close>Cancel</button>
            <button class="btn btn-primary" type="submit">${escapeAttr(submitLabel)}</button>
          </div>
        </form>
      </div>
    `;

    const form = backdrop.querySelector<HTMLFormElement>('#save-routine-form')!;
    const nameInput = backdrop.querySelector<HTMLInputElement>('#save-routine-name')!;
    const folderInput = backdrop.querySelector<HTMLInputElement>('#save-routine-folder')!;

    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    };
    window.addEventListener('keydown', onKeydown, true);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || (e.target as HTMLElement).closest('[data-close]')) {
        finish(null);
      }
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.focus();
        return;
      }
      finish({
        name,
        folderName: folderInput.value.trim(),
      });
    });

    document.body.appendChild(backdrop);
    requestAnimationFrame(() => {
      nameInput.focus();
      nameInput.select();
    });
  });
}
