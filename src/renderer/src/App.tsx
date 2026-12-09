import { useEffect } from 'react';
import { useStore } from './lib/store';
import { useT } from './lib/i18n';
import { kg } from './lib/api';
import { player } from './lib/player';
import { confirmDiscard, newProject, openProject, refreshStyles, saveProject } from './lib/actions';
import { useLayout } from './lib/layout';
import { watchUpdates } from './lib/updates';
import { TopBar } from './components/TopBar';
import { MediaPanel } from './components/MediaPanel';
import { Preview } from './components/Preview';
import { Inspector } from './components/Inspector';
import { Timeline } from './components/Timeline';
import { ExportDialog } from './components/ExportDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { applyTheme } from './lib/theme';
import { Icon } from './components/controls';
import { Splitter } from './components/Splitter';
import { PromptDialog } from './components/PromptDialog';
import { KeyTips } from './components/KeyTips';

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
    const offClose = kg.app.onCloseRequest(() => {
      void confirmDiscard().then((ok) => kg.app.closeAnswer(ok));
    });
    const offProgress = kg.onProgress((p) => {
      const task = p.task as 'import' | 'youtube' | 'analysis' | 'export' | 'addon';
      if (useStore.getState().tasks[task]) st.setTask(task, { stage: p.stage ?? '', fraction: p.fraction, detail: p.detail });
    });
    const offUpdates = watchUpdates();
    return () => {
      offClose();
      offProgress();
      offUpdates();
    };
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

/** The app is a fixed window, not a document: no page scrolling, no text selection, no dragging images out. */
function useAppShell(): void {
  useEffect(() => {
    const root = document.documentElement;
    // focusing a control near an edge must never scroll the whole window
    const unscroll = (): void => {
      if (root.scrollTop || root.scrollLeft) root.scrollTo(0, 0);
      if (document.body.scrollTop || document.body.scrollLeft) document.body.scrollTo(0, 0);
    };
    const editable = (n: EventTarget | null): boolean => n instanceof HTMLElement && !!n.closest('input:not([type=range]):not([type=checkbox]), textarea, [contenteditable="true"]');
    const noCopy = (e: ClipboardEvent): void => {
      if (!editable(document.activeElement)) e.preventDefault();
    };
    const noDrag = (e: DragEvent): void => {
      if (e.target instanceof HTMLImageElement || e.target instanceof HTMLAnchorElement || !editable(e.target)) e.preventDefault();
    };
    const refit = (): void => useLayout.getState().refit();
    window.addEventListener('scroll', unscroll, true);
    document.addEventListener('copy', noCopy);
    document.addEventListener('cut', noCopy);
    document.addEventListener('dragstart', noDrag);
    window.addEventListener('resize', refit);
    return () => {
      window.removeEventListener('scroll', unscroll, true);
      document.removeEventListener('copy', noCopy);
      document.removeEventListener('cut', noCopy);
      document.removeEventListener('dragstart', noDrag);
      window.removeEventListener('resize', refit);
    };
  }, []);
}

export function App() {
  useBoot();
  usePlayerSync();
  useShortcuts();
  useAppShell();
  const sizes = useLayout();
  return (
    <div className="app" style={{ ['--left-w' as string]: sizes.left + 'px', ['--right-w' as string]: sizes.right + 'px', ['--tl-h' as string]: sizes.timeline + 'px' }}>
      <TopBar />
      <main className="workspace">
        <MediaPanel />
        <Preview />
        <Inspector />
        <Splitter which="left" sign={1} label="Resize the media panel" />
        <Splitter which="right" sign={-1} label="Resize the style panel" />
      </main>
      <div className="timeline-slot">
        <Splitter which="timeline" sign={-1} label="Resize the timeline" />
        <Timeline />
      </div>
      <StatusBar />
      <ExportDialog />
      <SettingsDialog />
      <PromptDialog />
      <Toasts />
      <KeyTips />
    </div>
  );
}
