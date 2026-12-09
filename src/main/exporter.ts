import { BrowserWindow, ipcMain } from 'electron';
import { frameAspect, pictureRect } from '../shared/frame';
import { join } from 'node:path';
import type { AudioTrack, ExportJob, ExportSettings, Project } from '../shared/types';
import { container, isAudioOnly } from '../shared/formats';
import { tool } from './paths';
import { ffTime, run } from './proc';
import type { ProgressFn } from './media';

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

function activeTracks(p: Project): AudioTrack[] {
  const usable = p.tracks.filter((t) => t.previewPath);
  const solo = usable.filter((t) => t.solo);
  return solo.length ? solo : usable.filter((t) => !t.muted);
}

function videoArgs(s: ExportSettings): { args: string[]; pix: string } {
  const sp = s.speed;
  const q = Math.round(s.quality);
  const hvc = s.container === 'mp4' || s.container === 'mov' ? ['-tag:v', 'hvc1'] : [];
  const e = s.encoder;
  if (e === 'libx264') return { args: ['-c:v', 'libx264', '-preset', { fast: 'veryfast', balanced: 'medium', best: 'slow' }[sp], '-crf', String(q)], pix: 'yuv420p' };
  if (e === 'libx265') return { args: ['-c:v', 'libx265', '-preset', { fast: 'veryfast', balanced: 'medium', best: 'slow' }[sp], '-crf', String(q + 4), ...hvc], pix: 'yuv420p' };
  if (e.endsWith('_nvenc')) {
    return {
      args: ['-c:v', e, '-preset', { fast: 'p3', balanced: 'p5', best: 'p7' }[sp], '-rc', 'vbr', '-cq', String(e.startsWith('av1') ? q + 10 : q + 2), '-b:v', '0', ...(e.startsWith('hevc') ? hvc : [])],
      pix: 'yuv420p'
    };
  }
  if (e === 'prores_videotoolbox') return { args: ['-c:v', e, '-profile:v', 'hq'], pix: 'p210le' };
  if (e.endsWith('_videotoolbox')) {
    const vq = Math.max(30, Math.min(95, Math.round(100 - q * 2)));
    return { args: ['-c:v', e, '-q:v', String(vq), ...(e.startsWith('hevc') ? hvc : [])], pix: 'yuv420p' };
  }
  if (e.endsWith('_amf')) {
    return {
      args: ['-c:v', e, '-quality', { fast: 'speed', balanced: 'balanced', best: 'quality' }[sp], '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q + 2), ...(e.startsWith('hevc') ? hvc : [])],
      pix: 'yuv420p'
    };
  }
  if (e.endsWith('_qsv')) return { args: ['-c:v', e, '-global_quality', String(q + 4), '-preset', { fast: 'veryfast', balanced: 'medium', best: 'slower' }[sp], ...(e.startsWith('hevc') ? hvc : [])], pix: 'nv12' };
  if (e === 'libsvtav1') return { args: ['-c:v', 'libsvtav1', '-crf', String(q + 12), '-preset', { fast: '10', balanced: '8', best: '5' }[sp]], pix: 'yuv420p' };
  if (e === 'libvpx-vp9') return { args: ['-c:v', 'libvpx-vp9', '-crf', String(q + 13), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', { fast: '5', balanced: '3', best: '1' }[sp]], pix: 'yuv420p' };
  if (e === 'prores_ks' && s.videoCodec === 'prores4444') return { args: ['-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0'], pix: 'yuva444p10le' };
  if (e === 'prores_ks') return { args: ['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0'], pix: 'yuv422p10le' };
  return { args: ['-c:v', 'libx264', '-crf', String(q)], pix: 'yuv420p' };
}

function audioArgs(s: ExportSettings): string[] {
  const br = `${s.audioBitrate}k`;
  const strict = s.container === 'mp4' ? ['-strict', '-2'] : [];
  switch (s.audioCodec) {
    case 'aac':
      return ['-c:a', 'aac', '-b:a', br];
    case 'flac':
      return ['-c:a', 'flac', ...strict];
    case 'alac':
      return ['-c:a', 'alac'];
    case 'opus':
      return ['-c:a', 'libopus', '-b:a', br, ...strict];
    case 'mp3':
      return ['-c:a', 'libmp3lame', '-b:a', br];
    case 'pcm16':
      return ['-c:a', 'pcm_s16le'];
    case 'pcm24':
      return ['-c:a', 'pcm_s24le'];
    case 'ac3':
      return ['-c:a', 'ac3', '-b:a', `${Math.min(640, s.audioBitrate)}k`];
  }
}

function audioGraph(tracks: AudioTrack[], firstInput: number, project: Project, s: ExportSettings, duration: number): { inputs: string[]; filter: string } {
  const rate = s.audioCodec === 'opus' ? 48000 : s.sampleRate;
  const inputs: string[] = [];
  const parts: string[] = [];
  const labels: string[] = [];
  tracks.forEach((t, i) => {
    inputs.push('-i', t.previewPath!);
    const chain: string[] = [];
    if (t.offset > 0) chain.push(`adelay=delays=${Math.round(t.offset * 1000)}:all=1`);
    if (t.offset < 0) chain.push(`atrim=start=${(-t.offset).toFixed(3)}`, 'asetpts=PTS-STARTPTS');
    chain.push(`volume=${t.gainDb.toFixed(2)}dB`);
    parts.push(`[${firstInput + i}:a]${chain.join(',')}[a${i}]`);
    labels.push(`[a${i}]`);
  });
  const tail = `volume=${project.masterGainDb.toFixed(2)}dB,aresample=${rate},apad,atrim=end=${duration.toFixed(3)}[aout]`;
  if (!tracks.length) {
    inputs.push('-f', 'lavfi', '-t', duration.toFixed(3), '-i', `anullsrc=r=${rate}:cl=stereo`);
    parts.push(`[${firstInput}:a]${tail}`);
  } else if (tracks.length === 1) {
    parts.push(`[a0]${tail}`);
  } else {
    parts.push(`${labels.join('')}amix=inputs=${tracks.length}:normalize=0:dropout_transition=0:duration=longest,${tail}`);
  }
  return { inputs, filter: parts.join(';') };
}

/** Output size: the chosen height, and the width that gives the chosen frame shape. */
export function outputSize(p: Project, s: ExportSettings): { width: number; height: number } {
  const height = even(s.height);
  return { width: even(height * frameAspect(p)), height };
}

/** The video filter's first steps: trim the black bars when a standard frame is chosen,
 *  and make the pixels square, before the picture is fitted into the frame. */
function pictureFilter(p: Project): string {
  const v = p.video;
  if (!v) return '';
  const r = pictureRect(p);
  const crop = r && (r.w !== v.width || r.h !== v.height) ? `crop=${r.w}:${r.h}:${r.x}:${r.y},` : '';
  return `${crop}scale=trunc(iw*sar/2)*2:ih,setsar=1,`;
}

export function buildJob(project: Project, s: ExportSettings): ExportJob {
  const duration = project.duration || project.video?.duration || Math.max(0, ...project.tracks.map((t) => t.duration + Math.max(0, t.offset)));
  const tracks = activeTracks(project);
  const c = container(s.container);
  const outFlags = ['-f', c.muxer, ...(s.container === 'mp4' || s.container === 'mov' || s.container === 'm4a' ? ['-movflags', '+faststart'] : [])];
  if (isAudioOnly(s.container)) {
    const g = audioGraph(tracks, 0, project, s, duration);
    return {
      ffmpeg: tool('ffmpeg'),
      args: ['-y', '-hide_banner', ...g.inputs, '-filter_complex', g.filter, '-map', '[aout]', ...audioArgs(s), '-t', duration.toFixed(3), ...outFlags, s.outputPath],
      width: 0,
      height: 0,
      fps: 0,
      duration,
      project
    };
  }
  const { width: W, height: H } = outputSize(project, s);
  const fps = s.fps;
  const bg: string[] = project.video
    ? ['-i', project.video.path]
    : project.background.imagePath
      ? ['-loop', '1', '-framerate', String(fps), '-t', duration.toFixed(3), '-i', project.background.imagePath]
      : ['-f', 'lavfi', '-i', `color=c=0x${project.background.color.slice(1)}:s=${W}x${H}:r=${fps}:d=${duration.toFixed(3)}`];
  const g = audioGraph(tracks, 1, project, s, duration);
  const ovIndex = 1 + tracks.length + (tracks.length ? 0 : 1);
  const v = videoArgs(s);
  const vf = [
    `[0:v]${pictureFilter(project)}scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fps}[bg]`,
    `[bg][${ovIndex}:v]overlay=0:0:format=auto:eof_action=pass,format=${v.pix}[vout]`
  ].join(';');
  const args = [
    '-y', '-hide_banner', '-nostats', '-loglevel', 'error',
    ...bg,
    ...g.inputs,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-framerate', String(fps), '-i', 'pipe:0',
    '-filter_complex', `${vf};${g.filter}`,
    '-map', '[vout]', '-map', '[aout]',
    ...v.args, ...audioArgs(s),
    '-t', duration.toFixed(3),
    ...outFlags, s.outputPath
  ];
  return { ffmpeg: tool('ffmpeg'), args, width: W, height: H, fps, duration, project };
}

// ---------- running ----------

let current: { cancel: () => void } | null = null;

export function cancelExport(): void {
  current?.cancel();
}

export async function runExport(project: Project, s: ExportSettings, onProgress: ProgressFn): Promise<string> {
  if (current) throw new Error('An export is already running.');
  const job = buildJob(project, s);
  if (isAudioOnly(s.container)) {
    const ac = new AbortController();
    current = { cancel: () => ac.abort() };
    try {
      const r = await run(job.ffmpeg, job.args, {
        signal: ac.signal,
        onStderr: (c) => {
          const m = /time=(\d+:\d{2}:\d{2}\.\d+)/.exec(c);
          if (m) onProgress(Math.min(1, ffTime(m[1]!) / job.duration), 'Mixing audio');
        }
      });
      if (r.code !== 0) throw new Error(r.stderr.trim().split(/\r?\n/).slice(-4).join('\n'));
      return s.outputPath;
    } finally {
      current = null;
    }
  }
  const win = new BrowserWindow({
    show: false,
    width: 400,
    height: 300,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false, webSecurity: false }
  });
  return new Promise<string>((resolve, reject) => {
    const cleanup = (): void => {
      ipcMain.removeHandler('export:job');
      ipcMain.removeAllListeners('export:progress');
      ipcMain.removeAllListeners('export:done');
      ipcMain.removeAllListeners('export:error');
      current = null;
      if (!win.isDestroyed()) win.destroy();
    };
    current = {
      cancel: () => {
        if (!win.isDestroyed()) win.webContents.send('export:cancel');
      }
    };
    ipcMain.handle('export:job', () => job);
    ipcMain.on('export:progress', (_e, f: number, detail?: string) => onProgress(f, detail));
    ipcMain.on('export:done', () => {
      cleanup();
      resolve(s.outputPath);
    });
    ipcMain.on('export:error', (_e, message: string) => {
      cleanup();
      reject(new Error(message));
    });
    win.webContents.on('console-message', (e) => console.log('[export]', (e as unknown as { message: string }).message));
    win.webContents.on('did-fail-load', (_e, code, desc) => console.log('[export] load failed', code, desc));
    win.webContents.on('render-process-gone', () => {
      cleanup();
      reject(new Error('The export renderer stopped unexpectedly.'));
    });
    if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/export.html`);
    else void win.loadFile(join(__dirname, '../renderer/export.html'));
  });
}
