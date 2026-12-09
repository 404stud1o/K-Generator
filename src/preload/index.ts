import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AnalysisOptions,
  AnalysisResult,
  AudioTrack,
  EncoderInfo,
  ExportDefaults,
  ExportSettings,
  Progress,
  Project,
  StyleProfile,
  ToolStatus,
  UpdateState,
  VideoSource
} from '../shared/types';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const r = (await ipcRenderer.invoke(channel, ...args)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

export interface SettingsData {
  locale: 'en-GB' | 'zh-HK';
  recent: { path: string; name: string; openedAt: string }[];
  lastExport: Partial<ExportSettings>;
  analysisLanguage: string;
  themeColor: string;
  appearance: 'dark' | 'light' | 'system';
  surface: 'tinted' | 'neutral';
  exportDefaults: Partial<ExportDefaults>;
  checkUpdates: boolean;
  savedProjects?: Record<string, string>;
  /** the version whose What's New was last shown (or the first version used) */
  lastSeenVersion?: string;
  /** where save dialogs open for projects, exports, lyrics and shared styles; unset: Documents */
  saveFolder?: string;
}

const api = {
  tools: {
    status: () => call<ToolStatus>('tools:status'),
    encoders: () => call<EncoderInfo[]>('tools:encoders'),
    updateYtDlp: () => call<string>('tools:updateYtDlp')
  },
  dialog: {
    video: () => call<string[]>('dialog:video'),
    audio: () => call<string[]>('dialog:audio'),
    lyrics: () => call<string[]>('dialog:lyrics'),
    image: () => call<string[]>('dialog:image'),
    project: () => call<string[]>('dialog:project'),
    style: () => call<string[]>('dialog:style'),
    save: (defaultName: string, ext: string, label: string) => call<string | null>('dialog:save', defaultName, ext, label),
    folder: (current: string) => call<string | null>('dialog:folder', current)
  },
  media: {
    importVideo: (path: string, projectId: string) => call<{ video: VideoSource; track: AudioTrack | null }>('media:importVideo', path, projectId),
    previewCopy: (path: string, projectId: string) => call<string>('media:previewCopy', path, projectId),
    detectPicture: (path: string) => call<{ displayAspect: number | null; picture: { x: number; y: number; w: number; h: number } | null }>('media:detectPicture', path),
    importAudio: (paths: string[], projectId: string) => call<AudioTrack[]>('media:importAudio', paths, projectId),
    youtube: (url: string) => call<string>('media:youtube', url)
  },
  file: {
    readText: (path: string) => call<{ name: string; text: string }>('file:readText', path),
    writeText: (path: string, text: string) => call<void>('file:writeText', path, text),
    exists: (path: string) => call<boolean>('file:exists', path),
    pathFor: (file: File) => webUtils.getPathForFile(file)
  },
  analysis: {
    run: (project: Project, sourceTrackId: string, options: AnalysisOptions, keepLineTimes: boolean) =>
      call<AnalysisResult>('analysis:run', project, sourceTrackId, options, keepLineTimes)
  },
  task: { cancel: (task: string) => call<void>('task:cancel', task) },
  project: {
    save: (path: string, project: Project) => call<Project>('project:save', path, project),
    open: (path: string) => call<Project>('project:open', path),
    recent: () => call<SettingsData['recent']>('project:recent')
  },
  styles: {
    list: () => call<StyleProfile[]>('styles:list'),
    save: (style: StyleProfile) => call<StyleProfile>('styles:save', style),
    remove: (id: string) => call<void>('styles:delete', id)
  },
  settings: {
    get: () => call<SettingsData>('settings:get'),
    set: (patch: Partial<SettingsData>) => call<SettingsData>('settings:set', patch)
  },
  exporter: { run: (project: Project, settings: ExportSettings) => call<string>('export:run', project, settings) },
  addon: { download: () => call<string>('addon:download') },
  shell: {
    showItem: (path: string) => call<void>('shell:showItem', path),
    openExternal: (url: string) => call<void>('shell:openExternal', url)
  },
  app: {
    info: () => call<{ version: string; platform: string; arch: string }>('app:info'),
    saveFolder: () => call<string>('app:saveFolder'),
    setDirty: (dirty: boolean) => ipcRenderer.send('app:dirty', dirty),
    /** called when the window is closing with unsaved work; answer with closeAnswer */
    onCloseRequest: (cb: () => void) => {
      const fn = (): void => {
        ipcRenderer.send('app:close-ack');
        cb();
      };
      ipcRenderer.on('app:close-request', fn);
      return (): void => {
        ipcRenderer.removeListener('app:close-request', fn);
      };
    },
    closeAnswer: (close: boolean) => ipcRenderer.send('app:close-answer', close)
  },
  storage: {
    info: (openProjectId: string | null) => call<{ total: number; reclaimable: number }>('storage:info', openProjectId),
    clean: (openProjectId: string | null) => call<number>('storage:clean', openProjectId)
  },
  update: {
    check: () => call<UpdateState>('update:check'),
    state: () => call<UpdateState>('update:state'),
    download: () => call<void>('update:download'),
    install: () => call<void>('update:install'),
    onState: (cb: (s: UpdateState) => void) => {
      const fn = (_e: unknown, s: UpdateState): void => cb(s);
      ipcRenderer.on('update', fn);
      return (): void => {
        ipcRenderer.removeListener('update', fn);
      };
    }
  },
  onProgress: (cb: (p: Progress & { task: string }) => void) => {
    const fn = (_e: unknown, p: Progress & { task: string }): void => cb(p);
    ipcRenderer.on('progress', fn);
    return (): void => {
      ipcRenderer.removeListener('progress', fn);
    };
  }
};

export type KgApi = typeof api;

contextBridge.exposeInMainWorld('kg', api);
