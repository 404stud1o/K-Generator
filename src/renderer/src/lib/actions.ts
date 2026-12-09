import type { AnalysisOptions, AudioTrack, ExportSettings, Project, StyleProfile } from '@shared/types';
import { parseLyricsFile, toLrc, toSrt } from '@shared/lyrics';
import { cloneStyle, newId, safeFileName, upgradeStyle, withCurrentName } from '@shared/defaults';
import { kg, errText } from './api';
import { projectDuration, useStore, type TaskName } from './store';
import { player } from './player';
import { t } from './i18n';
import { ask } from './prompt';

const S = useStore.getState;

async function task<T>(name: TaskName, label: string, fn: () => Promise<T>): Promise<T | null> {
  S().setTask(name, { stage: label, fraction: -1 });
  try {
    return await fn();
  } catch (e) {
    const msg = errText(e);
    if (msg !== 'Cancelled') S().toast('error', msg);
    return null;
  } finally {
    S().setTask(name, null);
  }
}

function withDuration(p: Project): Project {
  return { ...p, duration: projectDuration(p) };
}

const copying = new Set<string>();

/** The preview could not play the original video: make a small preview copy and use it instead. */
export async function makePreviewCopy(): Promise<void> {
  const { project } = S();
  const video = project.video;
  if (!video || video.proxyPath || copying.has(video.path)) return;
  copying.add(video.path);
  try {
    const proxyPath = await task('import', t('Making a preview copy'), () => kg.media.previewCopy(video.path, project.id));
    if (!proxyPath) return;
    // not an edit the user made, so it does not go on the undo list
    S().commit((p) => (p.video && p.video.path === video.path ? { ...p, video: { ...p.video, proxyPath } } : p), { undoable: false });
  } finally {
    copying.delete(video.path);
  }
}

/** Asks to save unsaved work first. Resolves true when it is fine to carry on. */
export async function confirmDiscard(): Promise<boolean> {
  if (!S().dirty) return true;
  const choice = await ask({
    title: t('Save changes to “{name}”?', { name: S().project.name }),
    message: t('Your changes will be lost if you do not save them.'),
    buttons: [
      { id: 'save', label: t('Save'), kind: 'primary' },
      { id: 'discard', label: t('Discard') },
      { id: 'cancel', label: t('Cancel'), kind: 'ghost' }
    ],
    cancelId: 'cancel'
  });
  if (choice === 'save') return saveProject();
  return choice === 'discard';
}

export async function newProject(): Promise<void> {
  if (!(await confirmDiscard())) return;
  player.pause();
  player.seek(0);
  S().newProject();
}

export async function openProjectAt(path: string): Promise<void> {
  if (!(await confirmDiscard())) return;
  const p = await task('import', t('Opening project'), () => kg.project.open(path));
  if (!p) return;
  player.pause();
  player.seek(0);
  S().load(p, path);
  void checkPictureShape();
}

/** Projects from before shape detection: find the video's shape and black bars in the background. */
export async function checkPictureShape(): Promise<void> {
  const video = S().project.video;
  if (!video || video.picture !== undefined) return;
  const r = await kg.media.detectPicture(video.path).catch(() => null);
  if (!r) return;
  const wasDirty = S().dirty;
  S().commit(
    (p) => (p.video && p.video.path === video.path ? { ...p, video: { ...p.video, picture: r.picture, displayAspect: r.displayAspect ?? p.video.displayAspect } } : p),
    { undoable: false }
  );
  // a measurement, not an edit: it does not count as an unsaved change
  if (!wasDirty) S().set({ dirty: false });
}

/** Output frame: the video's own shape, or standard 16:9 or 4:3. */
export function setFrame(frame: 'original' | '16:9' | '4:3'): void {
  S().commit((p) => ({ ...p, frame }), { key: 'frame' });
}

export async function openProject(): Promise<void> {
  const [path] = await kg.dialog.project();
  if (path) await openProjectAt(path);
}

export async function saveProject(as = false): Promise<boolean> {
  const { project, projectPath } = S();
  let path = projectPath;
  if (as || !path) {
    path = await kg.dialog.save(`${safeFileName(project.name)}.kgen`, 'kgen', 'K-Generator Project');
    if (!path) return false;
  }
  const saved = await task('import', t('Saving'), () => kg.project.save(path!, project));
  if (!saved) return false;
  S().markSaved(saved, path);
  S().toast('done', t('Project saved'));
  return true;
}

export async function importVideoFile(path: string): Promise<void> {
  const id = S().project.id;
  const r = await task('import', t('Importing video'), () => kg.media.importVideo(path, id));
  if (!r) return;
  S().commit((p) => {
    const tracks = p.tracks.filter((tr) => tr.kind !== 'video');
    const name = path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '');
    return withDuration({
      ...p,
      name: p.name === 'Untitled karaoke' ? name : p.name,
      video: r.video,
      tracks: r.track ? [r.track, ...tracks] : tracks
    });
  });
}

export async function pickVideo(): Promise<void> {
  const [path] = await kg.dialog.video();
  if (path) await importVideoFile(path);
}

export async function fetchYoutube(url: string): Promise<void> {
  const file = await task('youtube', t('Downloading'), () => kg.media.youtube(url));
  if (file) await importVideoFile(file);
}

export async function addAudioFiles(paths: string[]): Promise<void> {
  if (!paths.length) return;
  const id = S().project.id;
  const tracks = await task('import', t('Importing audio'), () => kg.media.importAudio(paths, id));
  if (!tracks) return;
  S().commit((p) => withDuration({ ...p, tracks: [...p.tracks, ...tracks] }));
}

export async function pickAudio(): Promise<void> {
  await addAudioFiles(await kg.dialog.audio());
}

export function removeTrack(id: string): void {
  S().commit((p) => withDuration({ ...p, tracks: p.tracks.filter((tr) => tr.id !== id) }));
}

export function removeVideo(): void {
  S().commit((p) => withDuration({ ...p, video: null, tracks: p.tracks.filter((tr) => tr.kind !== 'video') }));
}

export async function importLyricsFile(path: string): Promise<void> {
  try {
    const { name, text } = await kg.file.readText(path);
    const parsed = parseLyricsFile(name, text);
    if (!parsed.lines.length) {
      S().toast('error', t('No lyrics were found in {name}.', { name }));
      return;
    }
    S().commit((p) => ({ ...p, lyrics: parsed.lines }));
    S().set({ lyricsTimed: parsed.timed, inspectorTab: 'lyrics' });
    const msg =
      parsed.timed === 'word'
        ? t('Imported {n} lines with word timings.', { n: parsed.lines.length })
        : parsed.timed === 'line'
          ? t('Imported {n} timed lines. Run Analyse to time each word.', { n: parsed.lines.length })
          : t('Imported {n} lines. Run Analyse to time them to the song.', { n: parsed.lines.length });
    S().toast('done', msg);
  } catch (e) {
    S().toast('error', errText(e));
  }
}

export async function pickLyrics(): Promise<void> {
  const [path] = await kg.dialog.lyrics();
  if (path) await importLyricsFile(path);
}

export async function exportLyrics(kind: 'lrc' | 'srt'): Promise<void> {
  const { project } = S();
  const path = await kg.dialog.save(`${project.name}.${kind}`, kind, kind.toUpperCase());
  if (!path) return;
  await kg.file.writeText(path, kind === 'lrc' ? toLrc(project.lyrics, project.name) : toSrt(project.lyrics));
  S().toast('done', t('Lyrics saved'), { label: t('Show in folder'), run: () => void kg.shell.showItem(path) });
}

export async function runAnalysis(sourceTrackId: string, options: AnalysisOptions): Promise<void> {
  const { project, lyricsTimed } = S();
  const keep = lyricsTimed !== 'none';
  const r = await task('analysis', t('Analysing'), () => kg.analysis.run(project, sourceTrackId, options, keep));
  if (!r) return;
  S().commit((p) => {
    const extra: AudioTrack[] = [];
    const base = { gainDb: 0, solo: false, offset: 0, duration: p.duration };
    if (r.instrumentalPath) extra.push({ ...base, id: newId('t'), name: 'Instrumental (Isolated)', kind: 'instrumental', path: r.instrumentalPath, previewPath: r.instrumentalPath, muted: true });
    if (r.vocalsPath) extra.push({ ...base, id: newId('t'), name: 'Vocals (Isolated)', kind: 'vocals', path: r.vocalsPath, previewPath: r.vocalsPath, muted: true });
    const kept = p.tracks.filter((tr) => !(extra.length && (tr.kind === 'vocals' || tr.kind === 'instrumental')));
    return { ...p, lyrics: r.lyrics, tempo: r.tempo ?? p.tempo, tracks: [...kept, ...extra] };
  });
  S().set({ lyricsTimed: 'word' });
  const bpm = r.tempo ? t('Tempo {bpm} BPM.', { bpm: r.tempo.bpm }) : '';
  S().toast('done', [t('Timing done.'), bpm, ...r.notes.map((n) => t(n))].filter(Boolean).join(' '));
}

export async function runExport(settings: ExportSettings): Promise<void> {
  const { project } = S();
  player.pause();
  const out = await task('export', t('Exporting'), () => kg.exporter.run({ ...project, duration: projectDuration(project) }, settings));
  if (!out) return;
  void kg.settings.set({ lastExport: settings });
  S().toast('done', t('Export finished'), { label: t('Show in folder'), run: () => void kg.shell.showItem(out) });
}

export async function cancelTask(name: TaskName): Promise<void> {
  await kg.task.cancel(name);
}

// ---------- styles ----------

export async function refreshStyles(): Promise<void> {
  try {
    S().set({ userStyles: (await kg.styles.list()).map(upgradeStyle) });
  } catch {
    /* ignore */
  }
}

export async function saveStyleAs(name: string): Promise<void> {
  const style: StyleProfile = { ...cloneStyle(S().project.style), id: newId('s'), name, builtIn: false };
  await kg.styles.save(style);
  S().commit((p) => ({ ...p, style }));
  await refreshStyles();
  S().toast('done', t('Style “{name}” saved', { name }));
}

export async function updateSavedStyle(): Promise<void> {
  const style = S().project.style;
  if (style.builtIn || !S().userStyles.find((s) => s.id === style.id)) return;
  await kg.styles.save(style);
  await refreshStyles();
  S().toast('done', t('Style “{name}” updated', { name: style.name }));
}

export async function deleteStyle(id: string, name: string): Promise<void> {
  const choice = await ask({
    title: t('Delete the style “{name}”?', { name }),
    message: t('Projects that use it keep their look. This cannot be undone.'),
    buttons: [
      { id: 'delete', label: t('Delete'), kind: 'danger' },
      { id: 'cancel', label: t('Cancel'), kind: 'ghost' }
    ],
    cancelId: 'cancel'
  });
  if (choice !== 'delete') return;
  await kg.styles.remove(id);
  await refreshStyles();
}

export async function exportStyle(): Promise<void> {
  const style = withCurrentName(S().project.style);
  const path = await kg.dialog.save(`${safeFileName(style.name)}.kgstyle`, 'kgstyle', 'K-Generator Style');
  if (path) await kg.file.writeText(path, JSON.stringify(style, null, 2));
}

export async function importStyle(): Promise<void> {
  const [path] = await kg.dialog.style();
  if (!path) return;
  try {
    const { text } = await kg.file.readText(path);
    const s = JSON.parse(text) as StyleProfile;
    if (!s.lyrics || !s.countdown || !s.logo) throw new Error(t('That file is not a K-Generator Style.'));
    const style = { ...upgradeStyle(s), id: newId('s'), builtIn: false };
    await kg.styles.save(style);
    await refreshStyles();
    S().commit((p) => ({ ...p, style }));
  } catch (e) {
    S().toast('error', errText(e));
  }
}
