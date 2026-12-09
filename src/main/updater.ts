import { app, shell } from 'electron';
import { copyFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { resourcesRoot, SEPARATION_MODEL_FILE } from './paths';
import type { UpdateState } from '../shared/types';
import { compareVersions } from '../shared/version';

export type { UpdateState };

// Updates come from the GitHub releases of 404stud1o/K-Generator.
// Windows: electron-updater downloads the new installer in the background and installs it on restart.
// macOS: the app is not code-signed, so it cannot replace itself; it checks the latest release and
// opens its download page instead.

export const RELEASES_URL = 'https://github.com/404stud1o/K-Generator/releases';
const LATEST_API = 'https://api.github.com/repos/404stud1o/K-Generator/releases/latest';

type Send = (s: UpdateState) => void;

let current: UpdateState = { state: 'idle' };
let send: Send = () => undefined;
let updater: typeof import('electron-updater').autoUpdater | null = null;

function emit(s: UpdateState): void {
  current = s;
  send(s);
}

/** no release published yet (or none for this platform) is not a failure: this is the newest version */
function failed(e: unknown): void {
  const message = e instanceof Error ? e.message : String(e);
  if (/\b404\b|Unable to find latest version|No published versions|latest\.yml/i.test(message)) emit({ state: 'none', version: app.getVersion() });
  else emit({ state: 'error', message: message.split('\n')[0]!.slice(0, 200) });
}

function selfInstalls(): boolean {
  return app.isPackaged && process.platform === 'win32';
}

async function getUpdater(): Promise<typeof import('electron-updater').autoUpdater> {
  if (updater) return updater;
  // electron-updater is CommonJS; loaded from the bundled main process its exports can sit on `default`
  const mod = (await import('electron-updater')) as unknown as { autoUpdater?: typeof import('electron-updater').autoUpdater; default?: { autoUpdater: typeof import('electron-updater').autoUpdater } };
  const autoUpdater = mod.autoUpdater ?? mod.default?.autoUpdater;
  if (!autoUpdater) throw new Error('The updater could not be loaded.');
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('update-available', (info) => {
    const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes.replace(/<[^>]+>/g, '').trim() : undefined;
    emit({ state: 'available', version: info.version, notes, canInstall: true, url: `${RELEASES_URL}/tag/v${info.version}` });
  });
  autoUpdater.on('update-not-available', () => emit({ state: 'none', version: app.getVersion() }));
  autoUpdater.on('download-progress', (p) => {
    const v = current.state === 'available' || current.state === 'downloading' ? current.version : '';
    emit({ state: 'downloading', version: v, percent: Math.round(p.percent) });
  });
  autoUpdater.on('update-downloaded', (info) => emit({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (e) => failed(e));
  updater = autoUpdater;
  return autoUpdater;
}

async function checkByApi(): Promise<void> {
  const res = await fetch(LATEST_API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'K-Generator' } });
  if (res.status === 404) {
    emit({ state: 'none', version: app.getVersion() });
    return;
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const rel = (await res.json()) as { tag_name: string; html_url: string; body?: string };
  if (compareVersions(rel.tag_name, app.getVersion()) > 0) emit({ state: 'available', version: rel.tag_name.replace(/^v/, ''), notes: rel.body, canInstall: false, url: rel.html_url });
  else emit({ state: 'none', version: app.getVersion() });
}

export async function checkForUpdates(): Promise<UpdateState> {
  if (current.state === 'checking' || current.state === 'downloading') return current;
  if (current.state === 'ready') {
    send(current);
    return current;
  }
  emit({ state: 'checking' });
  try {
    if (selfInstalls()) await (await getUpdater()).checkForUpdates();
    else await checkByApi();
  } catch (e) {
    failed(e);
  }
  return current;
}

export async function downloadUpdate(): Promise<void> {
  if (current.state !== 'available') return;
  if (!current.canInstall) {
    await shell.openExternal(current.url);
    return;
  }
  emit({ state: 'downloading', version: current.version, percent: 0 });
  try {
    await (await getUpdater()).downloadUpdate();
  } catch (e) {
    emit({ state: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

/** quits and runs the downloaded installer; the renderer has already asked about unsaved work */
export async function installUpdate(): Promise<void> {
  if (current.state !== 'ready') return;
  // quiet install (no setup wizard), then open the new version
  (await getUpdater()).quitAndInstall(true, true);
}

export function updateState(): UpdateState {
  return current;
}

export function initUpdater(sendState: Send): void {
  send = sendState;
}

/**
 * An update replaces the install folder, which would take the vocal isolation add-on the
 * installer put there with it. Keep a copy in the user's own data folder so it survives.
 */
export async function keepAddonSafe(): Promise<void> {
  const fromInstall = join(resourcesRoot(), 'addons', SEPARATION_MODEL_FILE);
  const dir = join(app.getPath('userData'), 'addons');
  const kept = join(dir, SEPARATION_MODEL_FILE);
  if (!existsSync(fromInstall) || existsSync(kept)) return;
  try {
    await mkdir(dir, { recursive: true });
    await copyFile(fromInstall, kept + '.part');
    const { rename } = await import('node:fs/promises');
    await rename(kept + '.part', kept);
  } catch {
    // not fatal: the add-on can be downloaded again from inside the app
  }
}
