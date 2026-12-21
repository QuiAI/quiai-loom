import { create } from 'zustand';
import { opsBridge, type DesktopReleaseInfo } from '@/bridge/ops';

export type DesktopUpdatePhase =
  | 'idle'
  | 'checking'
  | 'current'
  | 'unconfigured'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'failed';

interface DesktopUpdateState {
  phase: DesktopUpdatePhase;
  release: DesktopReleaseInfo | null;
  error: string;
  received: number;
  total: number;
  /** Version dismissed from the global prompt for this app session. */
  dismissedVersion: string;
  started: boolean;
  dismiss(): void;
  check(options?: { silent?: boolean; autoDownload?: boolean }): Promise<void>;
  download(): Promise<void>;
  install(): Promise<void>;
  /** Runs once per app session: silent check, download in background, then prompt to restart. */
  autoUpdate(): Promise<void>;
}

let checkPromise: Promise<void> | null = null;
let downloadPromise: Promise<void> | null = null;

export const useDesktopUpdateStore = create<DesktopUpdateState>((set, get) => ({
  phase: 'idle',
  release: null,
  error: '',
  received: 0,
  total: 0,
  dismissedVersion: '',
  started: false,

  dismiss() {
    const version = get().release?.version;
    if (version) set({ dismissedVersion: version });
  },

  async check(options = {}) {
    const silent = options.silent === true;
    if (checkPromise) return checkPromise;
    if (['checking', 'downloading', 'installing'].includes(get().phase)) return;
    const run = (async () => {
      if (!silent) set({ phase: 'checking', error: '' });
      try {
        const info = await opsBridge.checkDesktopUpdate();
        set({ release: info, phase: info.status, error: '', received: 0, total: 0 });
        if (info.status === 'available' && options.autoDownload) await get().download();
      } catch (err) {
        // Startup checks stay quiet; the Settings card reports failures on manual checks.
        if (!silent) set({ error: err instanceof Error ? err.message : String(err), phase: 'failed' });
      }
    })();
    checkPromise = run;
    try { await run; } finally { checkPromise = null; }
  },

  async download() {
    const { release } = get();
    if (!release?.version || downloadPromise) return downloadPromise ?? undefined;
    set({ phase: 'downloading', error: '', received: 0, total: 0 });
    const run = (async () => {
      try {
        await opsBridge.downloadDesktopUpdate(release.version!, (p) => {
          set({ received: p.received, total: p.total ?? 0 });
        });
        set({ phase: 'ready' });
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err), phase: 'available' });
      }
    })();
    downloadPromise = run;
    try { await run; } finally { downloadPromise = null; }
  },

  async install() {
    const { release, phase } = get();
    if (!release?.version || phase === 'installing') return;
    set({ phase: 'installing', error: '' });
    try {
      await opsBridge.restartDesktopUpdate(release.version);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err), phase: 'ready' });
    }
  },

  async autoUpdate() {
    if (get().started) return;
    set({ started: true });
    await get().check({ silent: true, autoDownload: true });
  },
}));
