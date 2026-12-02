import { exportToTimerMachineJson, exportToYaml } from '../core/parsers';
import type { Folder, TimerRoutine } from '../core/types';

export interface ExportModalOptions {
  title: string;
  filenameBase: string;
  routines: TimerRoutine[];
  folders: Folder[];
  onCopied?: (msg: string) => void;
}

function downloadBlob(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openExportModal(options: ExportModalOptions): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  let format: 'yaml' | 'json' = 'yaml';

  const getText = () =>
    format === 'yaml'
      ? exportToYaml(options.routines, options.folders)
      : exportToTimerMachineJson(options.routines, options.folders);

  const close = () => {
    window.removeEventListener('keydown', onKeydown);
    backdrop.remove();
  };

  const onKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKeydown);

  const escapeHtml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Export Routines">
      <div class="modal-header">
        <h2>⬇ ${escapeHtml(options.title)}</h2>
        <button class="btn btn-sm" type="button" data-close>✕</button>
      </div>

      <div class="field-row" style="justify-content:space-between;">
        <div class="tabs" style="border-bottom:none;padding-bottom:0;">
          <button class="pill active" type="button" data-fmt="yaml">YAML (concise)</button>
          <button class="pill" type="button" data-fmt="json">JSON (Timer Machine Android)</button>
        </div>
        <span class="hint">${options.routines.length} routine${options.routines.length === 1 ? '' : 's'}</span>
      </div>

      <textarea id="export-preview" class="textarea" readonly></textarea>

      <div class="field-row" style="justify-content:flex-end;">
        <button class="btn" type="button" id="export-copy-btn">📋 Copy</button>
        <button class="btn btn-primary" type="button" id="export-download-btn">⬇ Download .yaml</button>
      </div>
    </div>
  `;

  const previewEl = backdrop.querySelector<HTMLTextAreaElement>('#export-preview')!;
  const copyBtn = backdrop.querySelector<HTMLButtonElement>('#export-copy-btn')!;
  const dlBtn = backdrop.querySelector<HTMLButtonElement>('#export-download-btn')!;

  const refresh = () => {
    previewEl.value = getText();
    dlBtn.textContent =
      format === 'yaml' ? '⬇ Download .yaml' : '⬇ Download .json';
    backdrop.querySelectorAll<HTMLElement>('[data-fmt]').forEach((b) => {
      b.classList.toggle('active', b.dataset.fmt === format);
    });
  };

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || (e.target as HTMLElement).closest('[data-close]')) {
      close();
      return;
    }
    const fmtBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-fmt]');
    if (fmtBtn?.dataset.fmt === 'yaml' || fmtBtn?.dataset.fmt === 'json') {
      format = fmtBtn.dataset.fmt;
      refresh();
    }
  });

  copyBtn.addEventListener('click', async () => {
    const text = getText();
    try {
      await navigator.clipboard.writeText(text);
      copyBtn.textContent = '✓ Copied';
      options.onCopied?.(`Copied ${format.toUpperCase()} to clipboard`);
      setTimeout(() => {
        copyBtn.textContent = '📋 Copy';
      }, 1500);
    } catch {
      previewEl.focus();
      previewEl.select();
      document.execCommand('copy');
      copyBtn.textContent = '✓ Copied';
    }
  });

  dlBtn.addEventListener('click', () => {
    const ext = format === 'yaml' ? 'yaml' : 'json';
    const mime = format === 'yaml' ? 'text/yaml' : 'application/json';
    downloadBlob(`${options.filenameBase}.${ext}`, getText(), mime);
  });

  refresh();
  document.body.appendChild(backdrop);
}
