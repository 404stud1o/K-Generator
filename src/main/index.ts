import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, session } from 'electron';
import { createWriteStream, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AnalysisOptions, ExportSettings, Project, StyleProfile, ToolStatus } from '../shared/types';
import { SEPARATION_MODEL_FILE, separationModel, tool, userAddonDir, whisperModel } from './paths';
import { handleMedia, registerSchemes } from './protocol';
import { detectEncoders, detectPicture, importAudio, importVideo, makePreviewCopy, probe } from './media';
import { fetchVideo, updateYtDlp } from './ytdlp';
import { analyse } from './analysis';
import { cancelExport, runExport } from './exporter';
import { deleteStyle, listStyles, openProject, readSettings, recentProjects, saveProject, saveStyle, writeSettings } from './store';
import { killAll } from './proc';
import { installDevHook } from './devhook';
import { cleanStorage, rememberSaved, removeTempFiles, storageInfo, tidyOnOpen } from './storage';
import { checkForUpdates, downloadUpdate, initUpdater, installUpdate, keepAddonSafe, updateState } from './updater';

registerSchemes();

const SEPARATION_URL = `https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/${SEPARATION_MODEL_FILE}`;
let win: BrowserWindow | null = null;
let dirty = false;
let closeApproved = false;
let closeAsked = false;
let closeFallback: ReturnType<typeof setTimeout> | undefined;
const aborts = new Map<string, AbortController>();

/** the K-Gen logo with transparent corners (assets/brand/K-Gen-icon.png, copied to resources as app-icon.png) */
function iconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'app-icon.png') : join(app.getAppPath(), 'assets', 'brand', 'K-Gen-icon.png');
}

function createWindow(): void {
  const icon = existsSync(iconPath()) ? nativeImage.createFromPath(iconPath()) : undefined;
  win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    // neutral dark grey, the first-run look, so the window does not flash another colour
    backgroundColor: '#1F1F1F',
    title: 'The K·Generator',
    icon,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false
    }
  });
  win.once('ready-to-show', () => win?.show());
  installDevHook(win);
  // Unsaved work: the renderer shows its own styled prompt and calls app:close-now when it is fine to close.
  // If the renderer does not answer (hung or still loading), fall back to the native box.
  win.on('close', (e) => {
    if (!dirty || !win || closeApproved) return;
    e.preventDefault();
    if (closeAsked) return;
    closeAsked = true;
    send('app:close-request');
    closeFallback = setTimeout(() => {
      closeAsked = false;
      if (!win || win.isDestroyed()) return;
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        buttons: ['Discard', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: 'This project has unsaved changes.',
        detail: 'Close without saving?'
      });
      if (choice === 0) {
        closeApproved = true;
        win.close();
      }
    }, 2500);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL']);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

function progressFor(task: string) {
  return (fraction: number, detail?: string): void => send('progress', { task, fraction, detail });
}

function status(): ToolStatus {
  let onnx = false;
  try {
    require.resolve('onnxruntime-node');
    onnx = !(process.platform === 'darwin' && process.arch === 'x64');
  } catch {
    onnx = false;
  }
  return {
    ffmpeg: existsSync(tool('ffmpeg')),
    ffprobe: existsSync(tool('ffprobe')),
    ytdlp: existsSync(tool('yt-dlp')),
    whisper: existsSync(tool('whisper-cli')),
    whisperModel: existsSync(whisperModel()),
    separationModel: !!separationModel(),
    onnxRuntime: onnx,
    platform: process.platform,
    arch: process.arch
  };
}

const VIDEO_EXT = ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v', 'mpg', 'mpeg', 'ts', 'm2ts', 'mts', 'wmv', 'flv', '3gp', 'ogv', 'vob', 'mxf'];
const AUDIO_EXT = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'aiff', 'aif', 'alac', 'ape', 'wv', 'ac3', 'dts', 'mka', 'caf', 'amr', 'mp2', 'tta'];
const LYRIC_EXT = ['txt', 'lrc', 'srt', 'vtt', 'ass', 'ssa'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'];

async function pick(filters: Electron.FileFilter[], multi = false): Promise<string[]> {
  const r = await dialog.showOpenDialog(win!, { properties: multi ? ['openFile', 'multiSelections'] : ['openFile'], filters });
  return r.canceled ? [] : r.filePaths;
}

/** The folder save dialogs start in: the user's choice, or Documents (also when the choice no longer exists). */
function saveFolder(): string {
  const chosen = readSettings().saveFolder;
  return chosen && existsSync(chosen) ? chosen : app.getPath('documents');
}

function wrap<A extends unknown[], R>(fn: (...a: A) => Promise<R> | R) {
  return async (_e: Electron.IpcMainInvokeEvent, ...a: A): Promise<{ ok: true; value: R } | { ok: false; error: string }> => {
    try {
      return { ok: true, value: await fn(...a) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
}

function registerIpc(): void {
  ipcMain.handle('tools:status', wrap(() => status()));
  ipcMain.handle('tools:encoders', wrap(() => detectEncoders()));
  ipcMain.handle('tools:updateYtDlp', wrap(() => updateYtDlp()));

  ipcMain.handle('dialog:video', wrap(() => pick([{ name: 'Video', extensions: VIDEO_EXT }, { name: 'All files', extensions: ['*'] }])));
  ipcMain.handle('dialog:audio', wrap(() => pick([{ name: 'Audio', extensions: [...AUDIO_EXT, ...VIDEO_EXT] }, { name: 'All files', extensions: ['*'] }], true)));
  ipcMain.handle('dialog:lyrics', wrap(() => pick([{ name: 'Lyrics', extensions: LYRIC_EXT }])));
  ipcMain.handle('dialog:image', wrap(() => pick([{ name: 'Image', extensions: IMAGE_EXT }])));
  ipcMain.handle(
    'dialog:folder',
    wrap(async (current: string) => {
      const r = await dialog.showOpenDialog(win!, { defaultPath: current, properties: ['openDirectory', 'createDirectory', 'promptToCreate'] });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    })
  );
  ipcMain.handle('app:saveFolder', wrap(() => saveFolder()));
  ipcMain.handle('dialog:project', wrap(() => pick([{ name: 'K-Generator Project', extensions: ['kgen'] }])));
  ipcMain.handle('dialog:style', wrap(() => pick([{ name: 'K-Generator Style', extensions: ['kgstyle', 'json'] }])));
  ipcMain.handle(
    'dialog:save',
    wrap(async (defaultName: string, ext: string, label: string) => {
      const r = await dialog.showSaveDialog(win!, { defaultPath: join(saveFolder(), defaultName), filters: [{ name: label, extensions: [ext] }] });
      return r.canceled ? null : r.filePath;
    })
  );

  ipcMain.handle('media:probe', wrap((path: string) => probe(path)));
  ipcMain.handle('media:importVideo', wrap((path: string, projectId: string) => importVideo(path, projectId, progressFor('import'))));
  ipcMain.handle(
    'media:detectPicture',
    wrap(async (path: string) => {
      const info = await probe(path);
      return { displayAspect: info.video?.displayAspect ?? null, picture: await detectPicture(path, info) };
    })
  );
  ipcMain.handle('media:previewCopy', wrap((path: string, projectId: string) => makePreviewCopy(path, projectId, progressFor('import'))));
  ipcMain.handle(
    'media:importAudio',
    wrap(async (paths: string[], projectId: string) => {
      const out = [];
      for (let i = 0; i < paths.length; i++) {
        out.push(await importAudio(paths[i]!, projectId, (f, d) => progressFor('import')((i + f) / paths.length, d ?? basename(paths[i]!))));
      }
      return out;
    })
  );
  ipcMain.handle(
    'media:youtube',
    wrap(async (url: string) => {
      const ac = new AbortController();
      aborts.set('youtube', ac);
      try {
        return await fetchVideo(url, progressFor('youtube'), ac.signal);
      } finally {
        aborts.delete('youtube');
      }
    })
  );

  ipcMain.handle('file:readText', wrap((path: string) => ({ name: basename(path), text: readFileSync(path, 'utf8') })));
  ipcMain.handle('file:writeText', wrap((path: string, text: string) => writeFileSync(path, text, 'utf8')));
  ipcMain.handle('file:exists', wrap((path: string) => existsSync(path)));

  ipcMain.handle(
    'analysis:run',
    wrap(async (project: Project, sourceTrackId: string, options: AnalysisOptions, keepLineTimes: boolean) => {
      const ac = new AbortController();
      aborts.set('analysis', ac);
      try {
        return await analyse({ project, sourceTrackId, options, keepLineTimes }, progressFor('analysis'), ac.signal);
      } finally {
        aborts.delete('analysis');
      }
    })
  );
  ipcMain.handle('task:cancel', wrap((task: string) => {
    if (task === 'export') cancelExport();
    aborts.get(task)?.abort();
  }));

  ipcMain.handle(
    'project:save',
    wrap((path: string, project: Project) => {
      const saved = saveProject(path, project);
      rememberSaved(saved, path);
      return saved;
    })
  );
  ipcMain.handle(
    'project:open',
    wrap(async (path: string) => {
      const p = openProject(path);
      rememberSaved(p, path);
      return tidyOnOpen(p);
    })
  );
  ipcMain.handle('storage:info', wrap((openProjectId: string | null) => storageInfo(openProjectId, aborts.has('analysis'))));
  ipcMain.handle('storage:clean', wrap((openProjectId: string | null) => cleanStorage(openProjectId, aborts.has('analysis'))));
  ipcMain.handle('project:recent', wrap(() => recentProjects()));

  ipcMain.handle('styles:list', wrap(() => listStyles()));
  ipcMain.handle('styles:save', wrap((style: StyleProfile) => saveStyle(style)));
  ipcMain.handle('styles:delete', wrap((id: string) => deleteStyle(id)));

  ipcMain.handle('settings:get', wrap(() => readSettings()));
  ipcMain.handle('settings:set', wrap((patch: Parameters<typeof writeSettings>[0]) => writeSettings(patch)));

  ipcMain.handle('export:run', wrap((project: Project, settings: ExportSettings) => runExport(project, settings, progressFor('export'))));

  ipcMain.handle(
    'addon:download',
    wrap(async () => {
      const dest = join(userAddonDir(), SEPARATION_MODEL_FILE);
      const res = await fetch(SEPARATION_URL, { redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}).`);
      const total = Number(res.headers.get('content-length') ?? 0);
      let got = 0;
      const report = progressFor('addon');
      const counter = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctl) {
          got += chunk.byteLength;
          if (total) report(got / total, `${(got / 1048576).toFixed(1)} of ${(total / 1048576).toFixed(1)} MB`);
          ctl.enqueue(chunk);
        }
      });
      await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(dest + '.part'));
      renameSync(dest + '.part', dest);
      return dest;
    })
  );

  ipcMain.handle('shell:showItem', wrap((path: string) => shell.showItemInFolder(path)));
  ipcMain.handle('shell:openExternal', wrap((url: string) => shell.openExternal(url)));
  ipcMain.handle('app:info', wrap(() => ({ version: app.getVersion(), platform: process.platform, arch: process.arch })));
  ipcMain.on('app:dirty', (_e, d: boolean) => {
    dirty = d;
  });
  // the renderer has seen the close request and is showing its prompt
  ipcMain.on('app:close-ack', () => {
    if (closeFallback) clearTimeout(closeFallback);
    closeFallback = undefined;
  });
  // the user chose: close (after saving or discarding), or keep the window open
  ipcMain.on('app:close-answer', (_e, close: boolean) => {
    closeAsked = false;
    if (!close || !win) return;
    closeApproved = true;
    win.close();
  });
  ipcMain.handle('path:ext', wrap((p: string) => extname(p)));
  ipcMain.handle('update:check', wrap(() => checkForUpdates()));
  ipcMain.handle('update:download', wrap(() => downloadUpdate()));
  ipcMain.handle('update:state', wrap(() => updateState()));
  ipcMain.handle('update:install', wrap(() => {
    // the renderer has already dealt with unsaved work
    closeApproved = true;
    return installUpdate();
  }));
}

app.whenReady().then(() => {
  // macOS needs an Edit menu for copy and paste shortcuts to work in text fields
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  handleMedia();
  // let the renderer list installed fonts for the font picker
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'local-fonts' || permission === 'clipboard-sanitized-write'));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'local-fonts');
  registerIpc();
  initUpdater((st) => send('update', st));
  createWindow();
  void keepAddonSafe();
  removeTempFiles();
  // look for a newer version a little after start-up, unless the user turned that off
  setTimeout(() => {
    if (app.isPackaged && readSettings().checkUpdates !== false) void checkForUpdates();
  }, 8000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  killAll();
  if (process.platform !== 'darwin') app.quit();
});
