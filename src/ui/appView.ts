import { SoundEngine } from '../audio/soundEngine';
import { buildTvHashUrl } from '../cast/castProtocol';
import {
  CastSenderController,
  type CastSenderState,
  type CastStartPosition,
} from '../cast/castSender';
import { flattenTimer } from '../core/flattenTimer';
import {
  difficultyClass,
  formatDifficultyLabel,
  formatDurationMs,
  formatDurationShort,
  formatFinishTime,
  formatRelativeDate,
} from '../core/formatters';
import {
  exportToTimerMachineJson,
  exportToYaml,
  parseRoutinesText,
} from '../core/parsers';
import { calculateTimerSummary } from '../core/summaryCalculator';
import { TimerEngine, type RunnerSnapshot } from '../core/timerEngine';
import { APP_VERSION, BUILD_TIME } from '../core/version';
import {
  FOLDER_DEFAULT,
  type AppSettings,
  type HistoryEntry,
  type SortDir,
  type SortKey,
  type TimerRoutine,
  type TimerSummary,
} from '../core/types';
import {
  buildRoutineRecencyMap,
  clearHistory,
  deleteHistoryEntry,
  importTimerStampsToHistory,
  loadHistory,
  recordHistoryEntry,
} from '../storage/historyStore';
import {
  clearLibrary,
  deleteRoutineFromLibrary,
  fetchRoutinesFromUrl,
  loadLibrary,
  loadSettings,
  mergeIntoLibrary,
  saveSettings,
  STARTER_ROUTINES_YAML,
  updateRoutineInLibrary,
  type ImportMode,
  type StoredLibrary,
} from '../storage/libraryStore';
import { openEditRoutineModal } from './editRoutineModal';
import { openExportModal } from './exportModal';
import { openGeneratorModal } from './generatorModal';
import { openHistoryModal } from './historyModal';
import { openImportModal } from './importModal';
import { renderWorkoutProfileSvg } from './profileChart';
import { RunnerView } from './runnerView';
import { openSaveRoutineModal } from './saveRoutineModal';
import { openSettingsModal } from './settingsModal';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface ActiveSessionTracker {
  routine: TimerRoutine;
  startedAt: number;
  viaCast: boolean;
  loggedCompleted: boolean;
  maxElapsedMs: number;
  totalDurationMs: number;
}

const MIN_PARTIAL_HISTORY_MS = 60_000;

export class AppController {
  private root: HTMLElement;
  private library: StoredLibrary;
  private history: HistoryEntry[];
  private settings: AppSettings;
  private sound: SoundEngine;
  private cast: CastSenderController;
  private castState: CastSenderState;

  private selectedFolderId: number | 'all' = 'all';
  private searchQuery = '';
  private sortKey: SortKey = 'name';
  private sortDir: SortDir = 'asc';
  private expandedRoutineIds = new Set<string>();

  private activeEngine: TimerEngine | null = null;
  private activeRunnerView: RunnerView | null = null;
  private isCastRunnerActive = false;
  private activeSession: ActiveSessionTracker | null = null;
  private lastRemoteBarRenderAt = 0;
  private lastCastStatus = '';
  private dropOverlay: HTMLElement | null = null;
  private dragCounter = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.settings = loadSettings();
    this.library = loadLibrary();
    this.history = loadHistory();
    this.sound = new SoundEngine();
    this.sound.setMuted(this.settings.muted);
    this.sound.setVolume(this.settings.volume);

    this.cast = new CastSenderController(this.settings);
    this.castState = this.cast.getState();
    this.cast.subscribe((next) => {
      const prevStatus = this.lastCastStatus;
      this.castState = next;
      this.lastCastStatus = `${next.status}:${next.deviceName ?? ''}:${next.activeRoutine?.id ?? ''}:${next.error ?? ''}`;

      if (next.remoteState) {
        this.trackSessionSnapshot(next.remoteState.snapshot);
      }

      if (this.isCastRunnerActive && this.activeRunnerView) {
        if (next.status !== 'connected') {
          this.finalizeActiveSession();
          this.stopLocalRunner();
          this.renderLibrary();
          return;
        }
        if (next.remoteState) {
          this.activeRunnerView.render(next.remoteState.snapshot);
          this.activeRunnerView.setMuted(next.remoteState.muted);
        }
        return;
      }

      if (next.status !== 'connected' && this.activeSession?.viaCast) {
        this.finalizeActiveSession();
      }

      if (!this.activeRunnerView) {
        const majorChange = this.lastCastStatus !== prevStatus;
        const now = Date.now();
        if (majorChange || now - this.lastRemoteBarRenderAt >= 500) {
          this.lastRemoteBarRenderAt = now;
          this.updateRemoteBarOrRender(majorChange);
        }
      }
    });
    this.cast.init();

    this.bindGlobalDrop();
    this.renderLibrary();
    this.checkSourceQueryParam();
  }

  private async checkSourceQueryParam(): Promise<void> {
    const params = new URLSearchParams(window.location.search);
    const sourceUrl = params.get('source');
    if (!sourceUrl) return;
    try {
      const incoming = await fetchRoutinesFromUrl(sourceUrl);
      this.handleImport(incoming, 'replace_matching');
    } catch (err) {
      this.showToast(
        `Could not load ?source URL: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private bindGlobalDrop(): void {
    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      this.dragCounter += 1;
      if (!this.dropOverlay) {
        this.dropOverlay = document.createElement('div');
        this.dropOverlay.className = 'global-drop-overlay';
        this.dropOverlay.textContent = 'Drop JSON or YAML routines to import';
        document.body.appendChild(this.dropOverlay);
      }
    });

    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
      }
    });

    window.addEventListener('dragleave', () => {
      this.dragCounter = Math.max(0, this.dragCounter - 1);
      if (this.dragCounter === 0 && this.dropOverlay) {
        this.dropOverlay.remove();
        this.dropOverlay = null;
      }
    });

    window.addEventListener('drop', async (e) => {
      this.dragCounter = 0;
      if (this.dropOverlay) {
        this.dropOverlay.remove();
        this.dropOverlay = null;
      }
      if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
      // Ignore if modal dropzone already handled it
      if ((e.target as HTMLElement)?.closest('#modal-dropzone')) return;
      e.preventDefault();
      try {
        let added = 0;
        let updated = 0;
        let stamps = 0;
        for (const file of Array.from(e.dataTransfer.files)) {
          const text = await file.text();
          const parsed = parseRoutinesText(text, file.name);
          const res = mergeIntoLibrary(this.library, parsed, 'replace_matching');
          this.library = res.library;
          added += res.addedCount;
          updated += res.updatedCount;
          if (parsed.timerStamps && parsed.timerStamps.length > 0) {
            const histRes = importTimerStampsToHistory(
              this.history,
              parsed.timerStamps,
              res.library.routines,
            );
            this.history = histRes.history;
            stamps += histRes.addedCount;
          }
        }
        if (!this.activeRunnerView) this.renderLibrary();
        const stampNote = stamps > 0 ? `, ${stamps} history` : '';
        this.showToast(`Imported ${added} new, ${updated} updated${stampNote}`);
      } catch (err) {
        this.showToast(
          `Import failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });
  }

  private handleImport(incoming: StoredLibrary, mode: ImportMode): void {
    const res = mergeIntoLibrary(this.library, incoming, mode);
    this.library = res.library;
    let importedStamps = 0;
    if (incoming.timerStamps && incoming.timerStamps.length > 0) {
      const histRes = importTimerStampsToHistory(
        this.history,
        incoming.timerStamps,
        res.library.routines,
      );
      this.history = histRes.history;
      importedStamps = histRes.addedCount;
    }
    this.renderLibrary();
    if (!res.saved.ok) {
      this.showToast(
        `Imported ${res.addedCount + res.updatedCount}, but localStorage failed: ${res.saved.error}`,
      );
      return;
    }
    const stampNote = importedStamps > 0 ? `, ${importedStamps} history` : '';
    this.showToast(
      `Saved ${res.addedCount} new${res.updatedCount > 0 ? `, ${res.updatedCount} updated` : ''}${stampNote} to local storage`,
    );
  }

  private beginSession(routine: TimerRoutine, viaCast: boolean): void {
    this.finalizeActiveSession();
    const summary = calculateTimerSummary(routine);
    this.activeSession = {
      routine,
      startedAt: Date.now(),
      viaCast,
      loggedCompleted: false,
      maxElapsedMs: 0,
      totalDurationMs: summary.totalDuration,
    };
  }

  private trackSessionSnapshot(snapshot: RunnerSnapshot): void {
    const session = this.activeSession;
    if (!session) return;
    if (snapshot.totalElapsedMs > session.maxElapsedMs) {
      session.maxElapsedMs = snapshot.totalElapsedMs;
    }
    if (snapshot.totalDurationMs > 0) {
      session.totalDurationMs = snapshot.totalDurationMs;
    }
    if (snapshot.status === 'finished' && !session.loggedCompleted) {
      session.loggedCompleted = true;
      const summary = calculateTimerSummary(session.routine);
      this.history = recordHistoryEntry(this.history, {
        routineId: session.routine.id,
        routineName: snapshot.routineName || session.routine.name,
        startedAt: session.startedAt,
        finishedAt: Date.now(),
        durationMs: session.totalDurationMs || session.maxElapsedMs,
        totalDurationMs: session.totalDurationMs,
        completed: true,
        difficultyFactor: summary.difficultyFactor,
        viaCast: session.viaCast,
      });
    }
  }

  private finalizeActiveSession(): void {
    const session = this.activeSession;
    if (!session) return;
    this.activeSession = null;
    if (session.loggedCompleted) return;
    if (session.maxElapsedMs < MIN_PARTIAL_HISTORY_MS) return;

    const summary = calculateTimerSummary(session.routine);
    this.history = recordHistoryEntry(this.history, {
      routineId: session.routine.id,
      routineName: session.routine.name,
      startedAt: session.startedAt,
      finishedAt: Date.now(),
      durationMs: session.maxElapsedMs,
      totalDurationMs: session.totalDurationMs,
      completed: false,
      difficultyFactor: summary.difficultyFactor,
      viaCast: session.viaCast,
    });
  }

  private saveGeneratedRoutine(
    routine: TimerRoutine,
    folderName = 'Generated',
  ): boolean {
    const cleanFolder = folderName.trim();
    const incoming: StoredLibrary = cleanFolder
      ? {
          folders: [{ id: 999, name: cleanFolder }],
          routines: [{ ...routine, folderId: 999 }],
        }
      : {
          folders: [],
          routines: [{ ...routine, folderId: FOLDER_DEFAULT }],
        };
    const res = mergeIntoLibrary(this.library, incoming, 'merge');
    this.library = res.library;
    if (!this.activeRunnerView) {
      this.renderLibrary();
    }
    this.showToast(
      res.saved.ok
        ? `Saved "${routine.name}"${cleanFolder ? ` to ${cleanFolder}` : ''}`
        : `Could not save: ${res.saved.error}`,
    );
    return res.saved.ok;
  }

  private startLocalRunner(routine: TimerRoutine, isQuickRide = false): void {
    this.sound.unlock();
    this.stopLocalRunner();
    this.beginSession(routine, false);

    let view: RunnerView | null = null;
    const engine = new TimerEngine({
      defaultCountdownSeconds: this.settings.defaultCountdownSeconds,
      defaultStepBeep: this.settings.defaultStepBeep,
      onStateChange: (snapshot) => {
        this.trackSessionSnapshot(snapshot);
        view?.render(snapshot);
      },
      onSound: (ev) => this.sound.handleRunnerEvent(ev),
    });

    view = new RunnerView(this.root, {
      tvDisplayOnly: false,
      showCastButton:
        this.castState.status === 'ready' ||
        this.castState.status === 'connected',
      showSaveButton: isQuickRide,
      muted: this.settings.muted,
      callbacks: {
        onTogglePlayPause: () => {
          this.sound.unlock();
          engine.togglePlayPause();
        },
        onPrev: () => {
          this.sound.unlock();
          engine.prevStep();
        },
        onNext: () => {
          this.sound.unlock();
          engine.nextStep();
        },
        onPrevGroup: () => {
          this.sound.unlock();
          engine.prevGroup();
        },
        onNextGroup: () => {
          this.sound.unlock();
          engine.nextGroup();
        },
        onJumpToStep: (idx) => {
          this.sound.unlock();
          engine.jumpToStep(idx);
        },
        onAddTime: (delta) => engine.addTime(delta),
        onRestart: () => {
          this.sound.unlock();
          this.beginSession(engine.getRoutine() ?? routine, false);
          engine.restart(true);
        },
        onToggleMute: () => {
          this.settings.muted = !this.settings.muted;
          this.sound.setMuted(this.settings.muted);
          saveSettings(this.settings);
          view?.setMuted(this.settings.muted);
        },
        onSaveRoutine: async () => {
          const picked = await openSaveRoutineModal(
            engine.getRoutine()?.name ?? routine.name,
            this.library.folders,
          );
          if (!picked) return false;
          const renamed: TimerRoutine = { ...routine, name: picked.name };
          const saved = this.saveGeneratedRoutine(renamed, picked.folderName);
          if (saved) {
            engine.renameRoutine(picked.name);
            if (this.activeSession) {
              this.activeSession.routine = renamed;
            }
          }
          return saved;
        },
        onCastCurrent: async () => {
          const snap = engine.getSnapshot();
          engine.pause();
          await this.castRoutine(routine, isQuickRide, {
            stepIndex: snap.stepIndex,
            stepRemainingMs: snap.stepRemainingMs,
            status: 'running',
          });
        },
        onExit: () => {
          this.finalizeActiveSession();
          this.stopLocalRunner();
          this.renderLibrary();
        },
      },
    });

    this.activeEngine = engine;
    this.activeRunnerView = view;
    this.isCastRunnerActive = false;
    if (this.settings.autoFullscreen) {
      view.enterFullscreen();
    }
    engine.load(routine, true);
  }

  private openCastRunner(isQuickRide = false): void {
    this.stopLocalRunner();
    const deviceName = this.castState.deviceName ?? 'Chromecast';
    const currentRoutine = this.castState.activeRoutine;

    const view = new RunnerView(this.root, {
      tvDisplayOnly: false,
      showCastButton: false,
      castDeviceName: deviceName,
      showSaveButton: isQuickRide && Boolean(currentRoutine),
      muted: this.castState.remoteState?.muted ?? this.settings.muted,
      callbacks: {
        onTogglePlayPause: () => {
          void this.cast.sendCommand({ type: 'TOGGLE' });
        },
        onPrev: () => {
          void this.cast.sendCommand({ type: 'PREV' });
        },
        onNext: () => {
          void this.cast.sendCommand({ type: 'NEXT' });
        },
        onPrevGroup: () => {
          void this.cast.sendCommand({ type: 'PREV_GROUP' });
        },
        onNextGroup: () => {
          void this.cast.sendCommand({ type: 'NEXT_GROUP' });
        },
        onJumpToStep: (idx) => {
          void this.cast.sendCommand({ type: 'JUMP', stepIndex: idx });
        },
        onAddTime: (delta) => {
          void this.cast.sendCommand({ type: 'ADD_TIME', deltaMs: delta });
        },
        onRestart: () => {
          if (this.castState.activeRoutine) {
            this.beginSession(this.castState.activeRoutine, true);
          }
          void this.cast.sendCommand({ type: 'RESTART', autoStart: true });
        },
        onToggleMute: () => {
          const nextMuted = !(this.castState.remoteState?.muted ?? false);
          void this.cast.sendCommand({
            type: 'SET_AUDIO',
            muted: nextMuted,
            volume: this.settings.volume,
          });
        },
        onSaveRoutine: async () => {
          const targetRoutine = this.castState.activeRoutine;
          if (!targetRoutine) return false;
          const picked = await openSaveRoutineModal(
            targetRoutine.name,
            this.library.folders,
          );
          if (!picked) return false;
          return this.saveGeneratedRoutine(
            { ...targetRoutine, name: picked.name },
            picked.folderName,
          );
        },
        onStopCast: () => {
          this.finalizeActiveSession();
          this.cast.disconnect();
          this.stopLocalRunner();
          this.renderLibrary();
        },
        onExit: () => {
          // Return to library without stopping the TV cast
          this.stopLocalRunner();
          this.renderLibrary();
        },
      },
    });

    this.activeEngine = null;
    this.activeRunnerView = view;
    this.isCastRunnerActive = true;

    if (this.castState.remoteState) {
      view.render(this.castState.remoteState.snapshot);
      view.setMuted(this.castState.remoteState.muted);
    } else if (currentRoutine) {
      view.showIdleMessage(currentRoutine.name, `Syncing with ${deviceName}...`);
    }
  }

  private stopLocalRunner(): void {
    this.activeEngine?.destroy();
    this.activeEngine = null;
    this.activeRunnerView?.destroy();
    this.activeRunnerView = null;
    this.isCastRunnerActive = false;
  }

  private async castRoutine(
    routine: TimerRoutine,
    isQuickRide = false,
    startPos?: CastStartPosition,
  ): Promise<boolean> {
    if (this.castState.status === 'unsupported_protocol') {
      this.showToast('Cast requires HTTPS (host this file on GitHub Pages / Cloudflare Pages)');
      return false;
    }
    if (this.castState.status === 'unavailable') {
      this.showToast('Use Chrome on Android or Desktop to Cast, or open TV Mode for Tab/Screen Cast');
      return false;
    }

    const ok = await this.cast.castRoutine(routine, true, startPos);
    if (ok) {
      if (this.activeSession && this.activeSession.routine.id === routine.id) {
        // Hand off existing local session cleanly to Cast without duplicating history
        this.activeSession.viaCast = true;
      } else {
        this.beginSession(routine, true);
      }
      this.openCastRunner(isQuickRide);
      this.showToast(
        `Casting "${routine.name}" to ${this.castState.deviceName ?? 'Chromecast'}`,
      );
    }
    return ok;
  }

  private updateRemoteBarOrRender(forceFullRender: boolean): void {
    if (forceFullRender) {
      this.renderLibrary();
      return;
    }
    const existingBar = this.root.querySelector('.remote-bar');
    const html = this.renderRemoteBar().trim();
    if (!html) {
      existingBar?.remove();
      return;
    }
    if (existingBar) {
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const fresh = tmp.firstElementChild;
      if (fresh) existingBar.replaceWith(fresh);
    } else {
      this.renderLibrary();
    }
  }

  private getFilteredSortedRoutines(): Array<{
    routine: TimerRoutine;
    summary: TimerSummary;
    lastRiddenAt: number | null;
    rideCount: number;
  }> {
    const q = this.searchQuery.trim().toLowerCase();
    const recencyMap = buildRoutineRecencyMap(this.history, this.library.routines);

    const items = this.library.routines
      .map((routine, originalIndex) => ({
        routine,
        originalIndex,
        summary: calculateTimerSummary(routine),
        lastRiddenAt: recencyMap.get(routine.id)?.lastRiddenAt ?? null,
        rideCount: recencyMap.get(routine.id)?.count ?? 0,
      }))
      .filter(({ routine }) => {
        if (this.selectedFolderId !== 'all' && routine.folderId !== this.selectedFolderId) {
          return false;
        }
        if (q && !routine.name.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });

    const dir = this.sortDir === 'asc' ? 1 : -1;
    items.sort((a, b) => {
      if (this.sortKey === 'duration') {
        return (a.summary.totalDuration - b.summary.totalDuration) * dir;
      }
      if (this.sortKey === 'difficulty') {
        return (a.summary.difficultyFactor - b.summary.difficultyFactor) * dir;
      }
      if (this.sortKey === 'last_ran') {
        // Most recent (desc): recently ridden first, never-ridden last.
        // Least recent (asc): never-ridden first, then oldest-ridden, then most recent last.
        if (a.lastRiddenAt === null && b.lastRiddenAt === null) {
          return a.routine.name.localeCompare(b.routine.name);
        }
        if (a.lastRiddenAt === null) return this.sortDir === 'asc' ? -1 : 1;
        if (b.lastRiddenAt === null) return this.sortDir === 'asc' ? 1 : -1;
        if (a.lastRiddenAt !== b.lastRiddenAt) {
          return (a.lastRiddenAt - b.lastRiddenAt) * dir;
        }
        return a.routine.name.localeCompare(b.routine.name);
      }
      if (this.sortKey === 'added') {
        const aTime = a.routine.createdAt ?? a.originalIndex;
        const bTime = b.routine.createdAt ?? b.originalIndex;
        if (aTime !== bTime) {
          return (aTime - bTime) * dir;
        }
        return (a.originalIndex - b.originalIndex) * dir;
      }
      return a.routine.name.localeCompare(b.routine.name) * dir;
    });

    return items;
  }

  private getSortDirLabel(): string {
    if (this.sortKey === 'last_ran') {
      return this.sortDir === 'desc' ? '↓ Most Recent' : '↑ Least Recent';
    }
    if (this.sortKey === 'added') {
      return this.sortDir === 'desc' ? '↓ Newest' : '↑ Oldest';
    }
    if (this.sortKey === 'duration') {
      return this.sortDir === 'asc' ? '↑ Shortest' : '↓ Longest';
    }
    if (this.sortKey === 'difficulty') {
      return this.sortDir === 'asc' ? '↑ Easiest' : '↓ Hardest';
    }
    return this.sortDir === 'asc' ? '↑ A–Z' : '↓ Z–A';
  }

  private renderLibrary(): void {
    const folderMap = new Map(this.library.folders.map((f) => [f.id, f.name]));
    const items = this.getFilteredSortedRoutines();

    const castBtnLabel =
      this.castState.status === 'connected'
        ? `📺 ${this.castState.deviceName ?? 'Connected'}`
        : this.castState.status === 'connecting'
          ? '📺 Connecting...'
          : this.cast.getActiveMode() === 'custom'
            ? '📺 Cast'
            : '📺 Cast (DashCast)';

    const castBannerHtml = this.renderCastBanner();
    const remoteBarHtml = this.renderRemoteBar();

    // Build folder filter pills
    const usedFolderIds = new Set(this.library.routines.map((r) => r.folderId));
    const folderPills: string[] = [
      `<button class="pill ${this.selectedFolderId === 'all' ? 'active' : ''}" data-folder="all">All (${this.library.routines.length})</button>`,
    ];
    if (usedFolderIds.has(FOLDER_DEFAULT)) {
      const cnt = this.library.routines.filter((r) => r.folderId === FOLDER_DEFAULT).length;
      folderPills.push(
        `<button class="pill ${this.selectedFolderId === FOLDER_DEFAULT ? 'active' : ''}" data-folder="${FOLDER_DEFAULT}">Default (${cnt})</button>`,
      );
    }
    for (const f of this.library.folders) {
      const cnt = this.library.routines.filter((r) => r.folderId === f.id).length;
      if (cnt === 0) continue;
      folderPills.push(
        `<button class="pill ${this.selectedFolderId === f.id ? 'active' : ''}" data-folder="${f.id}">${escapeHtml(f.name)} (${cnt})</button>`,
      );
    }

    const cardsHtml =
      items.length === 0
        ? `<div class="empty-state">
            <p style="font-size:16px;font-weight:700;color:var(--text);margin:0 0 8px;">No routines match</p>
            <p style="margin:0 0 16px;">Import a Timer Machine JSON backup, drop a YAML file here, or load from a URL.</p>
            <button class="btn btn-primary" data-action="open-import">+ Import Routines</button>
          </div>`
        : `<div class="routine-grid">${items
            .map(({ routine, summary, lastRiddenAt, rideCount }) => {
              const folderName = folderMap.get(routine.folderId);
              const isExpanded = this.expandedRoutineIds.has(routine.id);
              const previewHtml = isExpanded ? this.renderStepsPreview(routine) : '';
              const diffLabel = formatDifficultyLabel(summary.difficultyLevel);
              const diffCls = difficultyClass(summary.difficultyLevel);
              const factorStr =
                summary.activeDuration > 0
                  ? ` ${summary.difficultyFactor.toFixed(2)}×`
                  : '';
              const recencyChip =
                lastRiddenAt !== null
                  ? `<span class="stat-chip" title="Ridden ${rideCount} time${rideCount === 1 ? '' : 's'}">🕒 ${escapeHtml(formatRelativeDate(lastRiddenAt))}</span>`
                  : '';

              return `
                <article class="routine-card" data-routine-id="${escapeHtml(routine.id)}">
                  <div class="routine-head">
                    <h3 class="routine-title">${escapeHtml(routine.name)}</h3>
                    ${folderName ? `<span class="routine-folder">${escapeHtml(folderName)}</span>` : ''}
                  </div>
                  <div class="routine-stats">
                    <span class="stat-chip" title="Total duration">⏱ ${formatDurationShort(summary.totalDuration)}</span>
                    <span class="stat-chip ${diffCls}" title="Workout difficulty">${diffLabel}${factorStr}</span>
                    <span class="stat-chip">${summary.stepCount} steps</span>
                    ${recencyChip}
                  </div>
                  <div class="card-profile-wrap">
                    ${renderWorkoutProfileSvg(routine, { compact: true })}
                  </div>
                  <div class="routine-actions">
                    <button class="btn btn-primary" data-action="run" data-id="${escapeHtml(routine.id)}">▶ Start</button>
                    <button class="btn btn-cast" data-action="cast-routine" data-id="${escapeHtml(routine.id)}" title="Send to Chromecast">📺 Cast</button>
                    <button class="btn btn-sm" data-action="edit" data-id="${escapeHtml(routine.id)}" title="Edit routine (name, steps, quick tweaks)">✎</button>
                    <button class="btn btn-sm" data-action="export-one" data-id="${escapeHtml(routine.id)}" title="Export routine (YAML / JSON)">⬇</button>
                    <button class="btn btn-sm" data-action="toggle-steps" data-id="${escapeHtml(routine.id)}" title="Preview steps">${isExpanded ? 'Hide' : 'Steps'}</button>
                    <button class="btn btn-sm" data-action="open-tv-link" data-id="${escapeHtml(routine.id)}" title="Open standalone TV link">TV</button>
                    <button class="btn btn-sm btn-danger" data-action="delete" data-id="${escapeHtml(routine.id)}" title="Delete">🗑</button>
                  </div>
                  ${previewHtml}
                </article>
              `;
            })
            .join('')}</div>`;

    this.root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-mark">TM</div>
            <div>
              <h1>TM Web <span class="version-tag" title="${escapeHtml(BUILD_TIME ? `Built ${BUILD_TIME}` : APP_VERSION)}">${escapeHtml(APP_VERSION)}</span></h1>
              <div class="brand-sub">Timer Machine • JSON / YAML • Chromecast</div>
            </div>
          </div>
          <div class="topbar-actions">
            <button class="btn btn-primary" data-action="open-generator">⚡ Generate</button>
            <button class="btn" data-action="open-history">📅 History${this.history.length > 0 ? ` (${this.history.length})` : ''}</button>
            <button class="btn" data-action="open-import">+ Import</button>
            <button class="btn" data-action="open-export">⬇ Export</button>
            <button class="btn btn-cast ${this.castState.status === 'connected' ? 'connected' : ''}" data-action="cast-connect">
              ${escapeHtml(castBtnLabel)}
            </button>
            <button class="btn" data-action="open-settings">⚙ Settings</button>
          </div>
        </header>

        ${castBannerHtml}

        <div class="controls-bar">
          <div class="folder-pills">${folderPills.join('')}</div>
          <div class="search-sort">
            <input id="search-input" class="input" type="search" placeholder="Search routines..." value="${escapeHtml(this.searchQuery)}" />
            <select id="sort-select" class="select">
              <option value="name" ${this.sortKey === 'name' ? 'selected' : ''}>Sort: Name</option>
              <option value="last_ran" ${this.sortKey === 'last_ran' ? 'selected' : ''}>Sort: Last Ran</option>
              <option value="added" ${this.sortKey === 'added' ? 'selected' : ''}>Sort: Date Added</option>
              <option value="duration" ${this.sortKey === 'duration' ? 'selected' : ''}>Sort: Duration</option>
              <option value="difficulty" ${this.sortKey === 'difficulty' ? 'selected' : ''}>Sort: Difficulty</option>
            </select>
            <button class="btn btn-sm" data-action="toggle-sort-dir" title="Toggle sort direction">
              ${this.getSortDirLabel()}
            </button>
          </div>
        </div>

        ${cardsHtml}
      </div>
      ${remoteBarHtml}
    `;

    this.wireLibraryEvents();
  }

  private renderStepsPreview(routine: TimerRoutine): string {
    const flat = flattenTimer(routine);
    const rows = flat
      .map(
        (s, idx) => `
          <div class="step-preview-row">
            <span>${idx + 1}. <strong>${escapeHtml(s.label)}</strong>${s.groupName ? ` <em>(${escapeHtml(s.groupName)} ${s.groupLoop}/${s.groupTotalLoops})</em>` : ''}</span>
            <span style="font-family:var(--font-mono);white-space:nowrap;">${formatDurationMs(s.length)}</span>
          </div>
        `,
      )
      .join('');
    return `
      <div class="step-preview-list">
        ${rows}
        <div class="field-row" style="margin-top:8px;justify-content:flex-end;">
          <button class="btn btn-sm" data-action="export-one-yaml" data-id="${escapeHtml(routine.id)}">⬇ YAML</button>
          <button class="btn btn-sm" data-action="export-one-json" data-id="${escapeHtml(routine.id)}">⬇ JSON</button>
        </div>
      </div>
    `;
  }

  private renderCastBanner(): string {
    if (this.castState.error) {
      return `<div class="banner warn"><span>${escapeHtml(this.castState.error)}</span></div>`;
    }
    if (
      this.castState.status === 'ready' &&
      this.cast.getActiveMode() === 'dashcast'
    ) {
      return `<div class="banner">
        <span><strong>Cast ready (DashCast $0 mode):</strong> Tap 📺 Cast on any routine to run it on your TV with full live timer &amp; playback controls right on your phone.</span>
      </div>`;
    }
    return '';
  }

  private renderRemoteBar(): string {
    if (this.castState.status !== 'connected') {
      return '';
    }

    const mode = this.cast.getActiveMode();
    if (mode !== 'custom' && mode !== 'dashcast') {
      return '';
    }

    const remote = this.castState.remoteState;
    const snap = remote?.snapshot;
    const cur = snap?.currentStep;
    const loopTag =
      cur && cur.groupTotalLoops > 1
        ? ` [${cur.groupLoop}/${cur.groupTotalLoops}]`
        : cur && cur.timerTotalLoops > 1
          ? ` [${cur.timerLoop}/${cur.timerTotalLoops}]`
          : '';
    const stepText = snap
      ? snap.status === 'finished'
        ? `${snap.routineName} — Finished`
        : `${snap.routineName}${loopTag}: ${cur?.label ?? ''}`
      : 'Connected — tap 📺 Cast on any routine';
    const finishText =
      snap && snap.status !== 'finished'
        ? ` • Ends ${formatFinishTime(snap.totalRemainingMs)}`
        : '';
    const nextText =
      snap && snap.nextStep
        ? `Next: ${snap.nextStep.label} (${formatDurationMs(snap.nextStep.length)})${finishText}`
        : finishText
          ? finishText.slice(3)
          : '';
    const timeText = snap ? formatDurationMs(snap.stepRemainingMs) : '--:--';
    const isRunning = snap?.status === 'running';
    const isHalted = snap?.status === 'halted';

    return `
      <div class="remote-bar">
        <div class="remote-inner">
          <div class="remote-meta">
            <span class="remote-device">Casting to ${escapeHtml(this.castState.deviceName ?? 'Chromecast')}</span>
            <span class="remote-step">${escapeHtml(stepText)}</span>
            ${nextText ? `<span class="hint">${escapeHtml(nextText)}</span>` : ''}
          </div>
          <div class="remote-time">${timeText}</div>
          <div class="remote-controls">
            ${snap ? `<button class="btn btn-sm" data-remote="open-runner" title="Open full synced timer">⛶ Timer</button>` : ''}
            <button class="btn btn-sm" data-remote="prev-group" title="Previous group">⏪</button>
            <button class="btn btn-sm" data-remote="prev" title="Previous step">⏮</button>
            <button class="btn btn-primary btn-sm" data-remote="toggle">
              ${isRunning ? '⏸ Pause' : isHalted ? '▶ Continue' : '▶ Play'}
            </button>
            <button class="btn btn-sm" data-remote="next" title="Next step">⏭</button>
            <button class="btn btn-sm" data-remote="next-group" title="Next group">⏩</button>
            <button class="btn btn-sm" data-remote="add15">+15s</button>
            <button class="btn btn-sm" data-remote="mute">${remote?.muted ? '🔇' : '🔊'}</button>
            <button class="btn btn-sm btn-danger" data-remote="disconnect">⏹ Stop</button>
          </div>
        </div>
      </div>
    `;
  }

  private wireLibraryEvents(): void {
    const searchInput = this.root.querySelector<HTMLInputElement>('#search-input');
    searchInput?.addEventListener('input', () => {
      const pos = searchInput.selectionStart;
      this.searchQuery = searchInput.value;
      this.renderLibrary();
      const refreshed = this.root.querySelector<HTMLInputElement>('#search-input');
      if (refreshed) {
        refreshed.focus();
        if (pos !== null) refreshed.setSelectionRange(pos, pos);
      }
    });

    const sortSelect = this.root.querySelector<HTMLSelectElement>('#sort-select');
    sortSelect?.addEventListener('change', () => {
      const nextKey = sortSelect.value as SortKey;
      this.sortKey = nextKey;
      // Default to Most Recent / Newest first when switching to recency sorts
      if (nextKey === 'last_ran' || nextKey === 'added') {
        this.sortDir = 'desc';
      } else {
        this.sortDir = 'asc';
      }
      this.renderLibrary();
    });

    this.root.onclick = (e) => {
      const target = e.target as HTMLElement;

      const folderBtn = target.closest<HTMLElement>('[data-folder]');
      if (folderBtn?.dataset.folder) {
        this.selectedFolderId =
          folderBtn.dataset.folder === 'all'
            ? 'all'
            : Number(folderBtn.dataset.folder);
        this.renderLibrary();
        return;
      }

      const remoteBtn = target.closest<HTMLElement>('[data-remote]');
      if (remoteBtn?.dataset.remote) {
        const cmd = remoteBtn.dataset.remote;
        if (cmd === 'open-runner') this.openCastRunner();
        else if (cmd === 'prev-group') void this.cast.sendCommand({ type: 'PREV_GROUP' });
        else if (cmd === 'prev') void this.cast.sendCommand({ type: 'PREV' });
        else if (cmd === 'toggle') void this.cast.sendCommand({ type: 'TOGGLE' });
        else if (cmd === 'next') void this.cast.sendCommand({ type: 'NEXT' });
        else if (cmd === 'next-group') void this.cast.sendCommand({ type: 'NEXT_GROUP' });
        else if (cmd === 'add15')
          void this.cast.sendCommand({ type: 'ADD_TIME', deltaMs: 15_000 });
        else if (cmd === 'mute') {
          const nextMuted = !(this.castState.remoteState?.muted ?? false);
          void this.cast.sendCommand({
            type: 'SET_AUDIO',
            muted: nextMuted,
            volume: this.settings.volume,
          });
        } else if (cmd === 'disconnect') {
          this.cast.disconnect();
        }
        return;
      }

      const actionBtn = target.closest<HTMLElement>('[data-action]');
      if (!actionBtn?.dataset.action) return;
      const action = actionBtn.dataset.action;
      const id = actionBtn.dataset.id;
      const routine = id
        ? this.library.routines.find((r) => r.id === id)
        : undefined;

      switch (action) {
        case 'open-generator':
          openGeneratorModal(this.settings.defaultCountdownSeconds, {
            onQuickRide: (generated) => this.startLocalRunner(generated, true),
            onCastNow: (generated) => {
              void this.castRoutine(generated, true);
            },
            onSaveToLibrary: (generated) => this.saveGeneratedRoutine(generated),
          });
          break;
        case 'open-history':
          openHistoryModal(this.history, {
            onDeleteEntry: (entryId) => {
              this.history = deleteHistoryEntry(this.history, entryId);
              this.renderLibrary();
              return this.history;
            },
            onClearAll: () => {
              this.history = clearHistory();
              this.renderLibrary();
              return this.history;
            },
          });
          break;
        case 'open-import':
          openImportModal((incoming, mode) => this.handleImport(incoming, mode));
          break;
        case 'open-export': {
          const visible = this.getFilteredSortedRoutines().map((x) => x.routine);
          const targetRoutines =
            visible.length > 0 ? visible : this.library.routines;
          if (targetRoutines.length === 0) {
            this.showToast('No routines to export');
            break;
          }
          const isFiltered =
            this.selectedFolderId !== 'all' || this.searchQuery.trim() !== '';
          openExportModal({
            title: isFiltered ? 'Export Filtered Routines' : 'Export All Routines',
            filenameBase: isFiltered ? 'tm-web-routines' : 'timer-machine-backup',
            routines: targetRoutines,
            folders: this.library.folders,
            onCopied: (msg) => this.showToast(msg),
          });
          break;
        }
        case 'open-settings':
          openSettingsModal(this.settings, {
            onSave: (next) => {
              this.settings = next;
              saveSettings(next);
              this.sound.setMuted(next.muted);
              this.sound.setVolume(next.volume);
              this.cast.updateSettings(next);
              this.renderLibrary();
              this.showToast('Settings saved');
            },
            onTestBeep: () => this.sound.playTestBeep(),
            onExportJson: () => {
              const json = exportToTimerMachineJson(
                this.library.routines,
                this.library.folders,
              );
              downloadFile('timer-machine-backup.json', json, 'application/json');
            },
            onExportYaml: () => {
              const yml = exportToYaml(
                this.library.routines,
                this.library.folders,
              );
              downloadFile('routines.yaml', yml, 'text/yaml');
            },
            onResetStarters: () => {
              const starter = parseRoutinesText(STARTER_ROUTINES_YAML, 'starter');
              this.handleImport(starter, 'replace_matching');
            },
            onClearLibrary: () => {
              const res = clearLibrary();
              this.library = res.library;
              this.selectedFolderId = 'all';
              this.renderLibrary();
              this.showToast('Cleared saved routines');
            },
          });
          break;
        case 'cast-connect':
          if (this.castState.status === 'connected') {
            this.cast.disconnect();
          } else {
            this.cast.connect();
          }
          break;
        case 'toggle-sort-dir':
          this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
          this.renderLibrary();
          break;
        case 'run':
          if (routine) this.startLocalRunner(routine);
          break;
        case 'cast-routine':
          if (routine) void this.castRoutine(routine);
          break;
        case 'open-tv-link':
          if (routine) {
            const url = buildTvHashUrl({
              routine,
              autoStart: true,
              defaultCountdownSeconds: this.settings.defaultCountdownSeconds,
              defaultStepBeep: this.settings.defaultStepBeep,
            });
            window.open(url, '_blank');
          }
          break;
        case 'edit':
          if (routine) {
            openEditRoutineModal(routine, this.library.folders, {
              onSave: (updated, folderName) => {
                const res = updateRoutineInLibrary(
                  this.library,
                  routine.id,
                  updated,
                  folderName,
                );
                this.library = res.library;
                this.renderLibrary();
                this.showToast(
                  res.saved.ok
                    ? `Saved "${updated.name}"`
                    : `Could not save: ${res.saved.error}`,
                );
              },
              onSaveAsCopy: (copy, folderName) => {
                this.saveGeneratedRoutine(copy, folderName);
              },
            });
          }
          break;
        case 'export-one':
          if (routine) {
            const slug =
              routine.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
              'routine';
            openExportModal({
              title: `Export "${routine.name}"`,
              filenameBase: slug,
              routines: [routine],
              folders: this.library.folders,
              onCopied: (msg) => this.showToast(msg),
            });
          }
          break;
        case 'toggle-steps':
          if (id) {
            if (this.expandedRoutineIds.has(id)) this.expandedRoutineIds.delete(id);
            else this.expandedRoutineIds.add(id);
            this.renderLibrary();
          }
          break;
        case 'export-one-yaml':
          if (routine) {
            const yml = exportToYaml([routine], this.library.folders);
            const slug = routine.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
            downloadFile(`${slug || 'routine'}.yaml`, yml, 'text/yaml');
          }
          break;
        case 'export-one-json':
          if (routine) {
            const json = exportToTimerMachineJson([routine], this.library.folders);
            const slug = routine.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
            downloadFile(`${slug || 'routine'}.json`, json, 'application/json');
          }
          break;
        case 'delete':
          if (routine && confirm(`Delete "${routine.name}"?`)) {
            this.library = deleteRoutineFromLibrary(this.library, routine.id);
            this.renderLibrary();
          }
          break;
      }
    };
  }

  private showToast(message: string): void {
    const existing = document.querySelector('.toast');
    existing?.remove();
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  }
}
