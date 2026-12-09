import { create } from 'zustand';
import type { AudioTrack, EncoderInfo, Line, Progress, Project, StyleProfile, ToolStatus, Word } from '@shared/types';
import { emptyProject, cloneStyle, withCurrentName } from '@shared/defaults';

export type TaskName = 'import' | 'youtube' | 'analysis' | 'export' | 'addon';

export interface Toast {
  id: number;
  kind: 'info' | 'error' | 'done';
  text: string;
  action?: { label: string; run: () => void };
}

interface State {
  project: Project;
  projectPath: string | null;
  dirty: boolean;
  past: Project[];
  future: Project[];
  selectedLine: string | null;
  selectedWord: string | null;
  tasks: Partial<Record<TaskName, Progress>>;
  tools: ToolStatus | null;
  encoders: EncoderInfo[];
  userStyles: StyleProfile[];
  toasts: Toast[];
  lyricsTimed: 'none' | 'line' | 'word';
  inspectorTab: 'style' | 'lyrics' | 'logo' | 'countdown';
  exportOpen: boolean;
  locale: 'en-GB' | 'zh-HK';
  themeColor: string;
  appearance: 'dark' | 'light' | 'system';
  surface: 'tinted' | 'neutral';
  settingsOpen: boolean;

  /** Replace the project and record an undo step. */
  commit: (fn: (p: Project) => Project, opts?: { undoable?: boolean; key?: string }) => void;
  load: (p: Project, path: string | null) => void;
  newProject: () => void;
  undo: () => void;
  redo: () => void;
  markSaved: (p: Project, path: string) => void;
  select: (lineId: string | null, wordId?: string | null) => void;
  setTask: (task: TaskName, p: Progress | null) => void;
  toast: (kind: Toast['kind'], text: string, action?: Toast['action']) => void;
  dismiss: (id: number) => void;
  set: (patch: Partial<State>) => void;
}

let toastId = 0;
let lastKey: string | null = null;
let lastAt = 0;

export const useStore = create<State>((set, get) => ({
  project: emptyProject('Untitled karaoke'),
  projectPath: null,
  dirty: false,
  past: [],
  future: [],
  selectedLine: null,
  selectedWord: null,
  tasks: {},
  tools: null,
  encoders: [],
  userStyles: [],
  toasts: [],
  lyricsTimed: 'none',
  inspectorTab: 'style',
  exportOpen: false,
  locale: 'en-GB',
  themeColor: '#2B47EE',
  appearance: 'dark',
  surface: 'neutral',
  settingsOpen: false,

  commit: (fn, opts) => {
    const prev = get().project;
    const next = fn(prev);
    if (next === prev) return;
    // rapid edits to the same control (slider drags, typing) become one undo step
    const now = performance.now();
    const merge = !!opts?.key && opts.key === lastKey && now - lastAt < 700;
    lastKey = opts?.key ?? null;
    lastAt = now;
    const undoable = opts?.undoable !== false && !merge;
    set({
      project: next,
      dirty: true,
      past: undoable ? [...get().past.slice(-99), prev] : get().past,
      future: undoable || merge ? [] : get().future
    });
  },
  load: (p, path) => set({ project: { ...p, style: withCurrentName(p.style) }, projectPath: path, dirty: false, past: [], future: [], selectedLine: null, selectedWord: null }),
  newProject: () => set({ project: emptyProject('Untitled karaoke'), projectPath: null, dirty: false, past: [], future: [], selectedLine: null, selectedWord: null, lyricsTimed: 'none' }),
  undo: () => {
    const { past, project, future } = get();
    const prev = past[past.length - 1];
    if (!prev) return;
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], dirty: true });
  },
  redo: () => {
    const { past, project, future } = get();
    const next = future[0];
    if (!next) return;
    set({ project: next, past: [...past, project], future: future.slice(1), dirty: true });
  },
  markSaved: (p, path) => set({ project: p, projectPath: path, dirty: false }),
  select: (lineId, wordId = null) => set({ selectedLine: lineId, selectedWord: wordId }),
  setTask: (task, p) => set({ tasks: { ...get().tasks, [task]: p ?? undefined } }),
  toast: (kind, text, action) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, kind, text, action }] });
    if (kind !== 'error') setTimeout(() => get().dismiss(id), action ? 9000 : 5000);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  set: (patch) => set(patch)
}));

// ---------- helpers for common edits ----------

export function updateStyle(fn: (s: StyleProfile) => StyleProfile, key?: string): void {
  useStore.getState().commit((p) => ({ ...p, style: fn(cloneStyle(p.style)) }), { key });
}

export function setLyrics(lines: Line[]): void {
  useStore.getState().commit((p) => ({ ...p, lyrics: lines }));
}

export function updateWord(lineId: string, wordId: string, patch: Partial<Word>, undoable = true): void {
  useStore.getState().commit(
    (p) => ({
      ...p,
      lyrics: p.lyrics.map((l) => (l.id !== lineId ? l : { ...l, words: l.words.map((w) => (w.id === wordId ? { ...w, ...patch } : w)) }))
    }),
    { undoable }
  );
}

export function updateTrack(id: string, patch: Partial<AudioTrack>, undoable = true): void {
  useStore.getState().commit((p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }), { undoable });
}

export function projectDuration(p: Project): number {
  if (p.video) return p.video.duration;
  return Math.max(0, ...p.tracks.map((t) => t.duration + Math.max(0, t.offset)));
}
