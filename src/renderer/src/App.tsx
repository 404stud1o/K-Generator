import { useEffect } from 'react';
import { useStore } from './lib/store';
import { useT } from './lib/i18n';
import { kg } from './lib/api';
import { player } from './lib/player';
import { newProject, openProject, refreshStyles, saveProject } from './lib/actions';
import { TopBar } from './components/TopBar';
import { MediaPanel } from './components/MediaPanel';
import { Preview } from './components/Preview';
import { Inspector } from './components/Inspector';
import { Timeline } from './components/Timeline';
import { ExportDialog } from './components/ExportDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { applyTheme } from './lib/theme';
import { Icon } from './components/controls';

function useBoot(): void {
  useEffect(() => {
    const st = useStore.getState();
    applyTheme(st.themeColor, st.appearance, st.surface);
    void kg.settings.get().then((s) => {
      const appearance = s.appearance || st.appearance;
      const surface = s.surface || st.surface;
      st.set({ locale: s.locale, themeColor: s.themeColor || st.themeColor, appearance, surface });
      document.documentElement.lang = s.locale;
      applyTheme(s.themeColor || st.themeColor, appearance, surface);
    });
    void kg.tools.status().then((tools) => {
      st.set({ tools });
      const missing = (['ffmpeg', 'ffprobe', 'whisper', 'whisperModel', 'ytdlp'] as const).filter((k) => !tools[k]);
      if (missing.length) st.toast('error', `Missing tools: ${missing.join(', ')}. Run “npm run fetch-binaries” or reinstall the app.`);
    });
    void kg.tools.encoders().then((encoders) => st.set({ encoders })).catch(() => undefined);
    void refreshStyles();
    return kg.onProgress((p) => {
      const task = p.task as 'import' | 'youtube' | 'analysis' | 'export' | 'addon';
      if (useStore.getState().tasks[task]) st.setTask(task, { stage: p.stage ?? '', fraction: p.fraction, detail: p.detail });
    });
  }, []);
}

function usePlayerSync(): void {
  const tracks = useStore((s) => s.project.tracks);
  const master = useStore((s) => s.project.masterGainDb);
  const duration = useStore((s) => s.project.duration);
  const dirty = useStore((s) => s.dirty);
  useEffect(() => {
    void player.setTracks(tracks, master);
  }, [tracks, master]);
  useEffect(() => {
    player.duration = duration;
  }, [duration]);
  useEffect(() => {
    kg.app.setDirty(dirty);
  }, [dirty]);
}

function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const typing = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]');
      const mod = e.ctrlKey || e.metaKey;
      const st = useStore.getState();
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveProject(e.shiftKey);
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void openProject();
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void newProject();
      } else if (mod && e.key === ',') {
        e.preventDefault();
        st.set({ settingsOpen: true });
      } else if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        st.set({ exportOpen: true });
      } else if (!typing && mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      } else if (!typing && mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
      } else if (!typing && e.code === 'Space') {
        e.preventDefault();
        player.toggle();
      } else if (!typing && e.key === 'Home') {
        player.seek(0);
      } else if (!typing && e.key === 'Escape') {
        st.select(null, null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function Toasts() {
  const t = useT();
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={'toast ' + x.kind}>
          <span className="toast-text">{x.text}</span>
          {x.action && (
            <button
              className="btn small w-120"
              onClick={() => {
                x.action!.run();
                useStore.getState().dismiss(x.id);
              }}
            >
              {x.action.label}
            </button>
          )}
          <button className="btn ghost icon-only small" onClick={() => useStore.getState().dismiss(x.id)} aria-label={t('Dismiss')}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function StatusBar() {
  const t = useT();
  return (
    <footer className="statusbar">
      <span>© 2026, 404 Studio.</span>
      <button className="link status-link" onClick={() => void kg.shell.openExternal('https://github.com/404stud1o/K-Generator/issues')}>
        <Icon name="issue" size={14} /> {t('Report or Suggest an Issue')}
      </button>
    </footer>
  );
}

export function App() {
  useBoot();
  usePlayerSync();
  useShortcuts();
  return (
    <div className="app">
      <TopBar />
      <main className="workspace">
        <MediaPanel />
        <Preview />
        <Inspector />
      </main>
      <Timeline />
      <StatusBar />
      <ExportDialog />
      <SettingsDialog />
      <Toasts />
    </div>
  );
}
