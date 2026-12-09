// Runs in a hidden window. Draws every overlay frame with the same renderer as
// the preview and streams raw RGBA frames into ffmpeg, which lays them over the
// source video and mixes the audio.
import './fonts';
import { MeasureCache, activeRanges, fontString, planLines, renderOverlay, type LogoImage } from '@shared/render';
import { lineText } from '@shared/lyrics';
import type { ExportJob } from '@shared/types';
import { activeTempo } from '@shared/tempo';

type NodeRequire = (m: string) => unknown;
const req = (window as unknown as { require: NodeRequire }).require;
const { ipcRenderer } = req('electron') as typeof import('electron');
const { spawn } = req('child_process') as typeof import('child_process');

function loadImage(path: string): Promise<LogoImage | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 512, height: img.naturalHeight || 512, source: img });
    img.onerror = () => resolve(null);
    // CORS mode, so frames drawn with the logo can still be read back for ffmpeg
    img.crossOrigin = 'anonymous';
    img.src = 'media://file/' + encodeURIComponent(path);
  });
}

async function main(): Promise<void> {
  const job = (await ipcRenderer.invoke('export:job')) as ExportJob;
  const { project, width: W, height: H, fps, duration } = job;
  const style = project.style;
  const text = Array.from(new Set(project.lyrics.map(lineText).join('') + '國Hg')).join('');
  await document.fonts.load(fontString(style.lyrics, 60), text);
  await document.fonts.ready;
  const logo = style.logo.enabled && style.logo.imagePath ? await loadImage(style.logo.imagePath) : null;
  const plan = planLines(project.lyrics, style, activeTempo(project));
  const ranges = activeRanges(plan, style.logo, !!logo, duration);
  const cache = new MeasureCache();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const empty = Buffer.alloc(W * H * 4);

  console.log('export start', W, H, fps, duration, job.args.join(' '));
  const proc = spawn(job.ffmpeg, job.args, { windowsHide: true });
  let stderr = '';
  let cancelled = false;
  proc.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-8000)));
  let exitCode: number | null = null;
  const exited = new Promise<number>((resolve) =>
    proc.on('close', (code) => {
      exitCode = code ?? -1;
      console.log('ffmpeg exited', exitCode, stderr.slice(-1500));
      resolve(exitCode);
    })
  );
  proc.stdin.on('error', () => undefined);
  ipcRenderer.on('export:cancel', () => {
    cancelled = true;
    proc.kill('SIGKILL');
  });

  const total = Math.ceil(duration * fps);
  const started = performance.now();
  let ri = 0;
  for (let i = 0; i < total; i++) {
    if (cancelled || exitCode !== null) break;
    const t = i / fps;
    while (ri < ranges.length && ranges[ri]![1] < t) ri++;
    let active = false;
    for (let k = ri; k < ranges.length && ranges[k]![0] <= t; k++) {
      if (t < ranges[k]![1]) {
        active = true;
        break;
      }
    }
    let frame = empty;
    if (active) {
      renderOverlay(ctx, W, H, t, { project, plan, logo, cache });
      const data = ctx.getImageData(0, 0, W, H).data;
      frame = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    }
    // if ffmpeg stops early, 'drain' never comes, so also wake up on exit
    if (!proc.stdin.write(frame)) await Promise.race([new Promise((r) => proc.stdin.once('drain', r)), exited]);
    if (i % 15 === 0) {
      const el = (performance.now() - started) / 1000;
      const rate = (i + 1) / Math.max(0.001, el);
      const left = (total - i) / Math.max(0.001, rate);
      ipcRenderer.send('export:progress', i / total, `Rendering frames · ${Math.round(rate)} fps · ${Math.ceil(left)} s left`);
    }
  }
  console.log('frames written');
  proc.stdin.end();
  ipcRenderer.send('export:progress', 1, 'Finishing the file');
  const code = await exited;
  if (cancelled) ipcRenderer.send('export:error', 'Cancelled');
  else if (code !== 0) ipcRenderer.send('export:error', 'ffmpeg could not write the video.\n' + stderr.trim().split(/\r?\n/).slice(-5).join('\n'));
  else ipcRenderer.send('export:done');
}

main().catch((e: unknown) => {
  console.log('export failed', e instanceof Error ? e.stack : String(e));
  ipcRenderer.send('export:error', e instanceof Error ? e.message : String(e));
});
