import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as OpenCC from 'opencc-js';
import createWorker from './worker?nodeWorker';
import type { AnalysisOptions, AnalysisResult, Line, Project, Tempo } from '../../shared/types';
import { alignLyrics, linesFromHeard } from '../../shared/align';
import { newId } from '../../shared/defaults';
import { lineText, sanitiseLines } from '../../shared/lyrics';
import { mediaDir, separationModel, tool } from '../paths';
import { transcribe } from './whisper';
import type { ProgressFn } from '../media';

const toSimplified = OpenCC.Converter({ from: 'hk', to: 'cn' });
const toHK = OpenCC.Converter({ from: 'cn', to: 'hk' });

function runWorker<T>(msg: Record<string, unknown>, onProgress: ProgressFn, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const w = createWorker({});
    const stop = (): void => {
      void w.terminate();
      reject(new Error('Cancelled'));
    };
    signal?.addEventListener('abort', stop, { once: true });
    w.on('message', (m: { type: string; fraction?: number; stage?: string; result?: T; message?: string }) => {
      if (m.type === 'progress') onProgress(m.fraction ?? 0, m.stage);
      if (m.type === 'done') {
        signal?.removeEventListener('abort', stop);
        void w.terminate();
        resolve(m.result as T);
      }
      if (m.type === 'error') {
        signal?.removeEventListener('abort', stop);
        void w.terminate();
        reject(new Error(m.message));
      }
    });
    w.on('error', (e) => reject(e));
    w.postMessage(msg);
  });
}

function providers(): string[] {
  if (process.platform === 'win32') return ['dml'];
  if (process.platform === 'darwin' && process.arch === 'arm64') return ['coreml'];
  return [];
}

export interface AnalysisRequest {
  project: Project;
  sourceTrackId: string;
  options: AnalysisOptions;
  keepLineTimes: boolean;
}

export async function analyse(req: AnalysisRequest, onProgress: ProgressFn, signal?: AbortSignal): Promise<AnalysisResult> {
  const { project, options } = req;
  const src = project.tracks.find((t) => t.id === req.sourceTrackId) ?? project.tracks[0];
  if (!src?.previewPath) throw new Error('Add a video with sound or an audio track first.');
  const dir = mediaDir(project.id);
  const stamp = newId('x');
  const notes: string[] = [];
  const ffmpeg = tool('ffmpeg');
  const whisperWav = join(dir, stamp + '-16k.wav');
  let vocalsPath: string | null = null;
  let instrumentalPath: string | null = null;

  const model = separationModel();
  const doSeparate = options.isolateVocals && !!model;
  if (options.isolateVocals && !model) notes.push('Vocal isolation is not installed, so the full mix was analysed.');
  const wSep = doSeparate ? 0.55 : 0.05;
  const wAsr = 0.3;
  const wTempo = options.detectTempo ? 0.1 : 0;
  const scale = (from: number, span: number, stage: string): ProgressFn => (f, d) => onProgress(from + span * f, d ?? stage);

  if (doSeparate) {
    vocalsPath = join(dir, stamp + '-vocals.flac');
    instrumentalPath = join(dir, stamp + '-instrumental.flac');
    const r = await runWorker<{ provider: string }>(
      { type: 'separate', ffmpeg, mixPath: src.previewPath, modelPath: model, vocalsOut: vocalsPath, instrumentalOut: instrumentalPath, whisperWav, providers: providers() },
      scale(0, wSep, 'Isolating vocals'),
      signal
    );
    notes.push(`Vocals isolated on ${r.provider.toUpperCase()}.`);
  } else {
    await runWorker({ type: 'wav16', ffmpeg, path: src.previewPath, out: whisperWav }, scale(0, wSep, 'Preparing audio'), signal);
  }

  const lang = options.language === 'yue' ? 'zh' : options.language; // the tiny model has no separate Cantonese token
  const prompt = project.lyrics.length ? project.lyrics.slice(0, 8).map(lineText).join(' ') : undefined;
  const segments = await transcribe(whisperWav, join(dir, stamp + '-asr'), { language: lang, prompt }, scale(wSep, wAsr, 'Listening for words'), signal);
  // the 16 kHz copy and whisper's output were only needed for listening
  for (const f of [whisperWav, join(dir, stamp + '-asr.json'), join(dir, stamp + '-asr.txt')]) rmSync(f, { force: true });
  const heard = segments.flatMap((s) => s.chars);
  if (!heard.length) notes.push('No singing was recognised. Check the source track, or time the lyrics by hand.');

  let lyrics: Line[];
  if (options.useImportedLyrics && project.lyrics.length) {
    const { lines, stats } = alignLyrics(project.lyrics, heard, (s) => toSimplified(s), { keepLineTimes: req.keepLineTimes, duration: project.duration || src.duration });
    lyrics = lines;
    const pct = stats.total ? Math.round((100 * stats.matched) / stats.total) : 0;
    notes.push(`${pct}% of the lyric characters were matched to the singing; the rest were placed between them.`);
  } else {
    lyrics = linesFromHeard(segments, options.traditional ? (s) => toHK(s) : (s) => s);
  }
  lyrics = sanitiseLines(lyrics);

  let tempo: Tempo | null = null;
  if (options.detectTempo) {
    const source = instrumentalPath && existsSync(instrumentalPath) ? instrumentalPath : src.previewPath;
    tempo = await runWorker<Tempo>({ type: 'tempo', ffmpeg, path: source }, scale(wSep + wAsr, wTempo, 'Finding the beat'), signal);
  }
  onProgress(1, 'Done');
  return { lyrics, tempo, vocalsPath, instrumentalPath, notes };
}
