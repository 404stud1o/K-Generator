import { app } from 'electron';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Project } from '../shared/types';
import { readSettings, writeSettings } from './store';
import { playsDirectly, probe } from './media';

// The app's working files live in <user data>/media/<project id>: preview copies of videos,
// decoded audio and isolated vocals. This keeps that folder from growing without limit,
// and only ever removes files that no saved project (and not the open one) uses.

function mediaRoot(): string {
  return join(app.getPath('userData'), 'media');
}

function sizeOf(path: string): number {
  try {
    const st = statSync(path);
    if (!st.isDirectory()) return st.size;
    return readdirSync(path).reduce((n, f) => n + sizeOf(join(path, f)), 0);
  } catch {
    return 0;
  }
}

/** Files that only exist while an analysis runs. */
const TEMP = /-(16k\.wav|asr\.json|asr\.txt)$/;

/** Saved projects, by id, with where they were saved. Kept so their media is never cleared. */
function savedProjects(): Record<string, string> {
  const s = readSettings();
  if (s.savedProjects) return s.savedProjects;
  // first run with this feature: every project in the recent list counts as saved
  const found: Record<string, string> = {};
  for (const r of s.recent) {
    try {
      const p = JSON.parse(readFileSync(r.path, 'utf8')) as Project;
      if (p.id) found[p.id] = r.path;
    } catch {
      // moved or deleted; nothing to protect
    }
  }
  writeSettings({ savedProjects: found });
  return found;
}

export function rememberSaved(project: Project, path: string): void {
  const all = savedProjects();
  if (all[project.id] === path) return;
  writeSettings({ savedProjects: { ...all, [project.id]: path } });
}

function referenced(p: Project): Set<string> {
  const files = new Set<string>();
  const add = (f: string | null | undefined): void => {
    if (f) files.add(resolve(f).toLowerCase());
  };
  add(p.video?.proxyPath);
  for (const t of p.tracks) {
    add(t.path);
    add(t.previewPath);
  }
  return files;
}

interface Plan {
  files: string[];
  folders: string[];
  bytes: number;
}

/** What can go: never-saved projects' folders and files a saved project no longer uses. */
async function plan(openProjectId: string | null, analysing: boolean): Promise<Plan> {
  const root = mediaRoot();
  const out: Plan = { files: [], folders: [], bytes: 0 };
  if (!existsSync(root)) return out;
  const saved = savedProjects();
  for (const id of readdirSync(root)) {
    const dir = join(root, id);
    if (id === openProjectId) {
      // the open project may have unsaved changes and undo steps: only its temporary files go
      if (!analysing) for (const f of readdirSync(dir)) if (TEMP.test(f)) out.files.push(join(dir, f));
      continue;
    }
    const path = saved[id];
    if (!path) {
      out.folders.push(dir);
      continue;
    }
    let project: Project;
    try {
      project = JSON.parse(readFileSync(path, 'utf8')) as Project;
    } catch {
      continue; // the project file is not where it was saved: keep everything for it
    }
    const keep = referenced(project);
    // an old preview copy is not needed once the preview can play the original itself
    if (project.video?.proxyPath && existsSync(project.video.path)) {
      try {
        const info = await probe(project.video.path);
        if (info.video && playsDirectly(project.video.path, info.video)) keep.delete(resolve(project.video.proxyPath).toLowerCase());
      } catch {
        // keep it
      }
    }
    for (const f of readdirSync(dir)) if (!keep.has(resolve(join(dir, f)).toLowerCase())) out.files.push(join(dir, f));
  }
  out.bytes = [...out.files, ...out.folders].reduce((n, f) => n + sizeOf(f), 0);
  return out;
}

export async function storageInfo(openProjectId: string | null, analysing: boolean): Promise<{ total: number; reclaimable: number }> {
  return { total: sizeOf(mediaRoot()), reclaimable: (await plan(openProjectId, analysing)).bytes };
}

export async function cleanStorage(openProjectId: string | null, analysing: boolean): Promise<number> {
  const p = await plan(openProjectId, analysing);
  let freed = 0;
  for (const f of p.files) {
    const n = sizeOf(f);
    try {
      unlinkSync(f);
      freed += n;
    } catch {
      // in use or already gone
    }
  }
  for (const d of p.folders) {
    const n = sizeOf(d);
    try {
      rmSync(d, { recursive: true, force: true });
      freed += n;
    } catch {
      // in use
    }
  }
  return freed;
}

/** Start-up tidy: leftover temporary analysis files are never needed again. */
export function removeTempFiles(): void {
  const root = mediaRoot();
  if (!existsSync(root)) return;
  for (const id of readdirSync(root)) {
    try {
      for (const f of readdirSync(join(root, id))) if (TEMP.test(f)) rmSync(join(root, id, f), { force: true });
    } catch {
      // not a folder
    }
  }
}

/**
 * On opening a project: a preview copy made by an older version for a video the preview can
 * now play itself is not needed (the original is shown instead), and a preview copy that has
 * gone missing is made again when the preview asks for it.
 */
export async function tidyOnOpen(p: Project): Promise<Project> {
  const v = p.video;
  if (!v?.proxyPath) return p;
  if (!existsSync(v.proxyPath)) return { ...p, video: { ...v, proxyPath: null } };
  if (!existsSync(v.path)) return p;
  try {
    const info = await probe(v.path);
    if (info.video && playsDirectly(v.path, info.video)) return { ...p, video: { ...v, proxyPath: null } };
  } catch {
    // keep the copy
  }
  return p;
}
