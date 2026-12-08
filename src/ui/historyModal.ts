import {
  formatDurationShort,
  formatHistoryDateTime,
} from '../core/formatters';
import type { HistoryEntry } from '../core/types';
import { exportHistoryToCsv } from '../storage/historyStore';

export interface HistoryModalCallbacks {
  onDeleteEntry: (id: string) => HistoryEntry[];
  onClearAll: () => HistoryEntry[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadCsv(content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tm-web-history.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openHistoryModal(
  initialEntries: HistoryEntry[],
  callbacks: HistoryModalCallbacks,
): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  let entries = [...initialEntries];

  const close = () => {
    window.removeEventListener('keydown', onKeydown);
    backdrop.remove();
  };

  const onKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKeydown);

  const render = () => {
    const now = Date.now();
    const weekAgo = now - 7 * 86_400_000;
    const totalRides = entries.length;
    const weekRides = entries.filter((e) => e.finishedAt >= weekAgo).length;
    const totalMs = entries.reduce((sum, e) => sum + e.durationMs, 0);

    const listHtml =
      entries.length === 0
        ? `<div class="empty-state" style="padding:32px 16px;">
            <p style="font-size:15px;font-weight:700;color:var(--text);margin:0 0 6px;">No workouts recorded yet</p>
            <p style="margin:0;">Completed routines (or rides stopped after at least 1 minute) are logged automatically, and Timer Machine Android backups also import your past stamps.</p>
          </div>`
        : `<div class="history-list">${entries
            .map((e) => {
              const statusChip = e.completed
                ? `<span class="stat-chip diff-easy">Completed</span>`
                : `<span class="stat-chip">Partial</span>`;
              const castChip = e.viaCast
                ? `<span class="stat-chip">📺 Cast</span>`
                : '';
              const diffChip =
                e.difficultyFactor > 0
                  ? `<span class="stat-chip">${e.difficultyFactor.toFixed(2)}×</span>`
                  : '';
              return `
                <div class="history-row">
                  <div class="history-row-main">
                    <div class="history-row-title">${escapeHtml(e.routineName)}</div>
                    <div class="history-row-meta">
                      <span>${escapeHtml(formatHistoryDateTime(e.finishedAt))}</span>
                      <span>•</span>
                      <span>⏱ ${formatDurationShort(e.durationMs)}</span>
                    </div>
                  </div>
                  <div class="history-row-right">
                    ${statusChip}
                    ${diffChip}
                    ${castChip}
                    <button class="btn btn-sm btn-danger" type="button" data-del-hist="${escapeHtml(e.id)}" title="Delete entry">✕</button>
                  </div>
                </div>
              `;
            })
            .join('')}</div>`;

    backdrop.innerHTML = `
      <div class="modal modal-wide" role="dialog" aria-modal="true" aria-label="Workout History">
        <div class="modal-header">
          <h2>📅 Workout History</h2>
          <button class="btn btn-sm" type="button" data-close>✕</button>
        </div>

        <div class="history-summary">
          <div class="history-stat-box">
            <span class="history-stat-val">${totalRides}</span>
            <span class="history-stat-label">Total Rides</span>
          </div>
          <div class="history-stat-box">
            <span class="history-stat-val">${weekRides}</span>
            <span class="history-stat-label">Last 7 Days</span>
          </div>
          <div class="history-stat-box">
            <span class="history-stat-val">${formatDurationShort(totalMs)}</span>
            <span class="history-stat-label">Total Time</span>
          </div>
        </div>

        ${listHtml}

        <div class="field-row" style="justify-content:space-between;">
          <div class="field-row" style="gap:8px;">
            ${
              entries.length > 0
                ? `<button class="btn btn-sm" type="button" id="hist-csv-btn">⬇ Export CSV</button>
                   <button class="btn btn-sm btn-danger" type="button" id="hist-clear-btn">🗑 Clear History</button>`
                : ''
            }
          </div>
          <button class="btn btn-primary" type="button" data-close>Done</button>
        </div>
      </div>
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
    const delBtn = target.closest<HTMLElement>('[data-del-hist]');
    if (delBtn?.dataset.delHist) {
      entries = callbacks.onDeleteEntry(delBtn.dataset.delHist);
      render();
      return;
    }
    if (target.closest('#hist-csv-btn')) {
      downloadCsv(exportHistoryToCsv(entries));
      return;
    }
    if (target.closest('#hist-clear-btn')) {
      if (confirm('Clear all workout history?')) {
        entries = callbacks.onClearAll();
        render();
      }
    }
  });

  render();
  document.body.appendChild(backdrop);
}
