import { DASHCAST_APP_ID } from '../cast/castProtocol';
import type { AppSettings } from '../core/types';
import { APP_VERSION, BUILD_TIME } from '../core/version';

export interface SettingsModalCallbacks {
  onSave: (next: AppSettings) => void;
  onTestBeep: () => void;
  onExportJson: () => void;
  onExportYaml: () => void;
  onResetStarters: () => void;
  onClearLibrary: () => void;
}

export function openSettingsModal(
  current: AppSettings,
  callbacks: SettingsModalCallbacks,
): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const close = () => backdrop.remove();

  const receiverUrl =
    window.location.protocol === 'file:'
      ? 'https://<your-hosted-url>/index.html?receiver=1'
      : `${window.location.origin}${window.location.pathname}?receiver=1`;

  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="modal-header">
        <h2>Settings & Chromecast</h2>
        <button class="btn btn-sm" data-close>✕</button>
      </div>

      <div class="field">
        <label for="cast-app-id">Google Cast Custom Receiver App ID (optional — full two-way remote)</label>
        <input id="cast-app-id" class="input" value="${current.castAppId.replace(/"/g, '&quot;')}" placeholder="e.g. A1B2C3D4" />
        <span class="hint">
          For full Play/Pause/Skip remote control on a classic Chromecast, register a Custom Web Receiver in the
          <a href="https://cast.google.com/publish/" target="_blank" rel="noreferrer" style="color:#7dd3fc;">Google Cast Developer Console</a>
          ($5 one-time) pointing to:<br/>
          <code style="color:#e0f2fe;word-break:break-all;">${receiverUrl}</code>
        </span>
      </div>

      <div class="field-row">
        <input type="checkbox" id="dashcast-toggle" ${current.useDashCastFallback ? 'checked' : ''} />
        <label for="dashcast-toggle" style="font-size:14px;">
          Use DashCast fallback (App ID <code>${DASHCAST_APP_ID}</code>) when Custom App ID is empty
        </label>
      </div>
      <span class="hint" style="margin-top:-10px;">
        $0 setup! Sends the routine URL directly to your Chromecast to start running automatically (one-way fire-and-forget; requires hosting over HTTPS).
      </span>

      <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;" />

      <div class="field-row" style="justify-content:space-between;">
        <div class="field" style="flex:1;min-width:160px;">
          <label for="default-countdown">Default countdown beeps (last N seconds)</label>
          <input id="default-countdown" class="input" type="number" min="0" max="15" value="${current.defaultCountdownSeconds}" />
        </div>
        <div class="field" style="flex:1;min-width:160px;">
          <label for="volume-range">Beep volume (${Math.round(current.volume * 100)}%)</label>
          <input id="volume-range" type="range" min="0" max="1" step="0.05" value="${current.volume}" />
        </div>
      </div>

      <div class="field-row" style="justify-content:space-between;">
        <label style="display:flex;align-items:center;gap:8px;font-size:14px;">
          <input type="checkbox" id="default-beep-toggle" ${current.defaultStepBeep ? 'checked' : ''} />
          Beep on every step change
        </label>
        <button class="btn btn-sm" id="test-beep-btn">🔊 Test Beep</button>
      </div>

      <div class="field-row">
        <label style="display:flex;align-items:center;gap:8px;font-size:14px;">
          <input type="checkbox" id="auto-fullscreen-toggle" ${current.autoFullscreen ? 'checked' : ''} />
          Auto-enter immersive fullscreen when starting a routine
        </label>
      </div>

      <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;" />

      <div class="field">
        <label>Export & Local Storage</label>
        <div class="field-row">
          <button class="btn btn-sm" id="export-json-btn">⬇ Export Timer Machine JSON</button>
          <button class="btn btn-sm" id="export-yaml-btn">⬇ Export YAML</button>
          <button class="btn btn-sm" id="reset-starters-btn">↺ Load Sample Routines</button>
          <button class="btn btn-sm btn-danger" id="clear-library-btn">🗑 Clear Saved Routines</button>
        </div>
        <span class="hint">Imported routines are automatically saved in your browser's localStorage and persist across reloads.</span>
      </div>

      <div class="field-row" style="justify-content:space-between;margin-top:6px;">
        <span class="hint">Build: <code>${APP_VERSION}</code>${BUILD_TIME ? ` • ${BUILD_TIME}` : ''}</span>
        <div class="field-row" style="gap:8px;">
          <button class="btn" data-close>Cancel</button>
          <button class="btn btn-primary" id="save-settings-btn">Save Settings</button>
        </div>
      </div>
    </div>
  `;

  const appIdEl = backdrop.querySelector<HTMLInputElement>('#cast-app-id')!;
  const dashCastEl = backdrop.querySelector<HTMLInputElement>('#dashcast-toggle')!;
  const countdownEl = backdrop.querySelector<HTMLInputElement>('#default-countdown')!;
  const volumeEl = backdrop.querySelector<HTMLInputElement>('#volume-range')!;
  const stepBeepEl = backdrop.querySelector<HTMLInputElement>('#default-beep-toggle')!;
  const autoFsEl = backdrop.querySelector<HTMLInputElement>('#auto-fullscreen-toggle')!;

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || (e.target as HTMLElement).closest('[data-close]')) {
      close();
    }
  });

  backdrop.querySelector('#test-beep-btn')?.addEventListener('click', () => {
    callbacks.onTestBeep();
  });

  backdrop.querySelector('#export-json-btn')?.addEventListener('click', () => {
    callbacks.onExportJson();
  });

  backdrop.querySelector('#export-yaml-btn')?.addEventListener('click', () => {
    callbacks.onExportYaml();
  });

  backdrop.querySelector('#reset-starters-btn')?.addEventListener('click', () => {
    callbacks.onResetStarters();
    close();
  });

  backdrop.querySelector('#clear-library-btn')?.addEventListener('click', () => {
    if (confirm('Clear all saved routines from local storage?')) {
      callbacks.onClearLibrary();
      close();
    }
  });

  backdrop.querySelector('#save-settings-btn')?.addEventListener('click', () => {
    const next: AppSettings = {
      ...current,
      castAppId: appIdEl.value.trim(),
      useDashCastFallback: dashCastEl.checked,
      defaultCountdownSeconds: Math.max(0, Math.min(30, parseInt(countdownEl.value, 10) || 0)),
      defaultStepBeep: stepBeepEl.checked,
      autoFullscreen: autoFsEl.checked,
      volume: Math.max(0, Math.min(1, parseFloat(volumeEl.value) || 0.75)),
    };
    callbacks.onSave(next);
    close();
  });

  document.body.appendChild(backdrop);
}
