import { parseRoutinesText } from '../core/parsers';
import {
  fetchRoutinesFromUrl,
  type ImportMode,
  type StoredLibrary,
} from '../storage/libraryStore';

const YAML_EXAMPLE = `name: Threshold Builder
folder: Cycling
defaults:
  countdown: 5
steps:
  - 5m Warm-up 55% @85RPM Seated
  - repeat: 4
    name: Threshold Blocks @90RPM
    steps:
      - 4m 100% Seated | half
      - 1m 110% @75RPM Standing
      - 2m Recovery 50% @85RPM Seated | skip=last
  - 5m Cool-down 45% Seated`;

export function openImportModal(
  onImported: (incoming: StoredLibrary, mode: ImportMode) => void,
): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  let activeTab: 'file' | 'url' | 'paste' = 'file';
  let importMode: ImportMode = 'replace_matching';

  const close = () => backdrop.remove();

  backdrop.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Import Routines">
      <div class="modal-header">
        <h2>Import Routines (JSON or YAML)</h2>
        <button class="btn btn-sm" data-close>✕</button>
      </div>

      <div class="tabs">
        <button class="pill active" data-tab="file">📁 From File</button>
        <button class="pill" data-tab="url">🌐 From Web URL</button>
        <button class="pill" data-tab="paste">📋 Paste JSON / YAML</button>
      </div>

      <div class="field-row">
        <label for="import-mode" style="font-size:13px;color:var(--text-muted);font-weight:600;">Import mode:</label>
        <select id="import-mode" class="select">
          <option value="replace_matching" selected>Replace matching names (add new)</option>
          <option value="merge">Keep all (allow duplicates)</option>
          <option value="wipe">Wipe library and replace</option>
        </select>
      </div>

      <div id="import-error" class="banner error" style="display:none"></div>

      <div data-panel="file">
        <div class="dropzone" id="modal-dropzone">
          <p style="margin:0 0 10px;font-weight:600;font-size:15px;">Drop .json, .yaml, or .yml files here</p>
          <p class="hint" style="margin:0 0 14px;">Supports Timer Machine Android backups, single shared timers, and concise YAML routines.</p>
          <input type="file" id="file-input" accept=".json,.yaml,.yml,.txt" multiple style="display:none" />
          <button class="btn btn-primary" id="pick-file-btn">Choose File(s)</button>
        </div>
      </div>

      <div data-panel="url" style="display:none">
        <div class="field">
          <label for="url-input">Raw JSON / YAML URL (e.g. GitHub raw file, Gist, or manifest)</label>
          <div class="field-row">
            <input id="url-input" class="input" style="flex:1" type="url" placeholder="https://raw.githubusercontent.com/.../routines.yaml" />
            <button class="btn btn-primary" id="fetch-url-btn">Load URL</button>
          </div>
          <span class="hint">Tip: You can also bookmark this page with <code>?source=https://...</code> to auto-load routines on startup. The server must allow CORS (GitHub raw / Gist / Cloudflare Pages do).</span>
        </div>
      </div>

      <div data-panel="paste" style="display:none">
        <div class="field">
          <div class="field-row" style="justify-content:space-between;">
            <label for="paste-input">Paste Timer Machine JSON or YAML</label>
            <button class="btn btn-sm" id="insert-example-btn">Insert YAML Example</button>
          </div>
          <textarea id="paste-input" class="textarea" placeholder="${YAML_EXAMPLE.replace(/"/g, '&quot;')}"></textarea>
          <div class="field-row" style="justify-content:flex-end;">
            <button class="btn btn-primary" id="parse-paste-btn">Import Text</button>
          </div>
        </div>
      </div>

      <details>
        <summary style="cursor:pointer;font-size:13px;color:var(--text-muted);font-weight:600;">YAML Shorthand Cheat Sheet</summary>
        <pre class="code-block" style="margin-top:8px;">${YAML_EXAMPLE}

# Step modifiers after "|":
#   skip=last | skip=first | skip=1,3
#   half          (double-beep at halfway)
#   count=5       (countdown last 5s)
#   beep=2        (beep twice on start)
#   halt          (pause and wait at end of step)
#
# Labels automatically parse intensity (90%, 88-92%), cadence (@90RPM, Sprint),
# position (Seated / Standing), gears (+1 gear, Drop 2 gears), and Warm-up/Cool-down.</pre>
      </details>
    </div>
  `;

  const errorEl = backdrop.querySelector<HTMLElement>('#import-error')!;
  const modeSelect = backdrop.querySelector<HTMLSelectElement>('#import-mode')!;

  const showError = (msg: string | null) => {
    if (!msg) {
      errorEl.style.display = 'none';
      errorEl.textContent = '';
    } else {
      errorEl.style.display = 'flex';
      errorEl.textContent = msg;
    }
  };

  const setTab = (tab: 'file' | 'url' | 'paste') => {
    activeTab = tab;
    showError(null);
    backdrop.querySelectorAll<HTMLElement>('[data-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === activeTab);
    });
    backdrop.querySelectorAll<HTMLElement>('[data-panel]').forEach((panel) => {
      panel.style.display = panel.dataset.panel === activeTab ? 'block' : 'none';
    });
  };

  modeSelect.addEventListener('change', () => {
    importMode = modeSelect.value as ImportMode;
  });

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
    const target = e.target as HTMLElement;
    if (target.closest('[data-close]')) close();
    const tabBtn = target.closest<HTMLElement>('[data-tab]');
    if (tabBtn?.dataset.tab) {
      setTab(tabBtn.dataset.tab as 'file' | 'url' | 'paste');
    }
  });

  // File handling
  const fileInput = backdrop.querySelector<HTMLInputElement>('#file-input')!;
  const pickBtn = backdrop.querySelector<HTMLButtonElement>('#pick-file-btn')!;
  const dropzone = backdrop.querySelector<HTMLElement>('#modal-dropzone')!;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    showError(null);
    try {
      const combined: StoredLibrary = { routines: [], folders: [], timerStamps: [] };
      let folderOffset = 0;
      for (const file of Array.from(files)) {
        const text = await file.text();
        const parsed = parseRoutinesText(text, file.name);
        if (parsed.timerStamps && parsed.timerStamps.length > 0) {
          combined.timerStamps!.push(...parsed.timerStamps);
        }
        // Offset folder ids across multiple files to avoid accidental collisions
        const idMap = new Map<number, number>();
        for (const f of parsed.folders) {
          folderOffset += 1;
          const newId = 1000 + folderOffset;
          idMap.set(f.id, newId);
          combined.folders.push({ id: newId, name: f.name });
        }
        for (const r of parsed.routines) {
          combined.routines.push({
            ...r,
            folderId: idMap.get(r.folderId) ?? r.folderId,
          });
        }
      }
      onImported(combined, importMode);
      close();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  pickBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => handleFiles(fileInput.files));

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('drag-over');
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    handleFiles(e.dataTransfer?.files ?? null);
  });

  // URL handling
  const urlInput = backdrop.querySelector<HTMLInputElement>('#url-input')!;
  const fetchBtn = backdrop.querySelector<HTMLButtonElement>('#fetch-url-btn')!;
  fetchBtn.addEventListener('click', async () => {
    showError(null);
    fetchBtn.disabled = true;
    fetchBtn.textContent = 'Loading...';
    try {
      const parsed = await fetchRoutinesFromUrl(urlInput.value);
      onImported(parsed, importMode);
      close();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    } finally {
      fetchBtn.disabled = false;
      fetchBtn.textContent = 'Load URL';
    }
  });

  // Paste handling
  const pasteInput = backdrop.querySelector<HTMLTextAreaElement>('#paste-input')!;
  const insertExampleBtn = backdrop.querySelector<HTMLButtonElement>('#insert-example-btn')!;
  const parsePasteBtn = backdrop.querySelector<HTMLButtonElement>('#parse-paste-btn')!;

  insertExampleBtn.addEventListener('click', () => {
    pasteInput.value = YAML_EXAMPLE;
  });

  parsePasteBtn.addEventListener('click', () => {
    showError(null);
    try {
      const parsed = parseRoutinesText(pasteInput.value, 'pasted');
      onImported(parsed, importMode);
      close();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  });

  document.body.appendChild(backdrop);
}
