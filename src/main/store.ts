import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ExportDefaults, ExportSettings, Project, StyleProfile } from '../shared/types';
import { settingsFile, stylesDir } from './paths';

export interface Settings {
  locale: 'en-GB' | 'zh-HK';
  recent: { path: string; name: string; openedAt: string }[];
  lastExport: Partial<ExportSettings>;
  analysisLanguage: string;
  themeColor: string;
  appearance: 'dark' | 'light' | 'system';
  surface: 'tinted' | 'neutral';
  exportDefaults: Partial<ExportDefaults>;
  checkUpdates: boolean;
  /** saved projects by id, so their working files are never cleared */
  savedProjects?: Record<string, string>;
  /** the version whose What's New was last shown (or the first version used) */
  lastSeenVersion?: string;
  /** where save dialogs open for projects, exports, lyrics and shared styles; unset: Documents */
  saveFolder?: string;
}

const DEFAULT_SETTINGS: Settings = { locale: 'en-GB', recent: [], lastExport: {}, analysisLanguage: 'yue', themeColor: '#2B47EE', appearance: 'dark', surface: 'neutral', exportDefaults: {}, checkUpdates: true };

export function readSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(readFileSync(settingsFile(), 'utf8')) as Partial<Settings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function writeSettings(patch: Partial<Settings>): Settings {
  const next = { ...readSettings(), ...patch };
  writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}

function addRecent(path: string, name: string): void {
  const s = readSettings();
  const recent = [{ path, name, openedAt: new Date().toISOString() }, ...s.recent.filter((r) => r.path !== path)].slice(0, 12);
  writeSettings({ recent });
}

export function recentProjects(): Settings['recent'] {
  return readSettings().recent.filter((r) => existsSync(r.path));
}

export function saveProject(path: string, project: Project): Project {
  const saved: Project = { ...project, updatedAt: new Date().toISOString() };
  writeFileSync(path, JSON.stringify(saved, null, 2));
  addRecent(path, saved.name);
  return saved;
}

export function openProject(path: string): Project {
  const p = JSON.parse(readFileSync(path, 'utf8')) as Project;
  if (p.format !== 'k-generator-project') throw new Error(`${basename(path)} is not a K-Generator Project.`);
  addRecent(path, p.name);
  return p;
}

// ---------- style profiles ----------

export function listStyles(): StyleProfile[] {
  const dir = stylesDir();
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(readFileSync(join(dir, f), 'utf8')) as StyleProfile;
      } catch {
        return null;
      }
    })
    .filter((s): s is StyleProfile => !!s && !!s.lyrics)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function styleFile(id: string): string {
  return join(stylesDir(), id.replace(/[^a-zA-Z0-9_-]/g, '') + '.json');
}

export function saveStyle(style: StyleProfile): StyleProfile {
  const clean: StyleProfile = { ...style, builtIn: false };
  writeFileSync(styleFile(clean.id), JSON.stringify(clean, null, 2));
  return clean;
}

export function deleteStyle(id: string): void {
  rmSync(styleFile(id), { force: true });
}
