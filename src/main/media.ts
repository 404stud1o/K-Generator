import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { AudioTrack, EncoderInfo, VideoCodecId, VideoSource } from '../shared/types';
import { newId } from '../shared/defaults';
import { tool, mediaDir } from './paths';
import { ffTime, run, runOk } from './proc';

export interface ProbeResult {
  duration: number;
  video: { width: number; height: number; fps: number; codec: string; pixFmt: string; displayAspect: number } | null;
  audioStreams: number;
}

/** width / height as the video is meant to be seen: non-square pixels and a 90° rotation applied */
function displayAspect(v: { width?: number; height?: number; sample_aspect_ratio?: string; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] }): number {
  const w = v.width ?? 1920;
  const h = v.height ?? 1080;
  const [sn, sd] = (v.sample_aspect_ratio ?? '1:1').split(':').map(Number);
  const sar = sn && sd ? sn / sd : 1;
  const rotation = Number(v.tags?.rotate ?? v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
  const aspect = (w * sar) / h;
  return Math.abs(rotation) % 180 === 90 ? 1 / aspect : aspect;
}

export async function probe(path: string): Promise<ProbeResult> {
  const r = await runOk(tool('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path]);
  const j = JSON.parse(r.stdout) as {
    format?: { duration?: string };
    streams?: { codec_type: string; codec_name: string; pix_fmt?: string; sample_aspect_ratio?: string; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[]; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; duration?: string; disposition?: { attached_pic?: number } }[];
  };
  const streams = j.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const rate = (s?: string): number => {
    if (!s) return 0;
    const [a, b] = s.split('/').map(Number);
    return b ? a! / b : a ?? 0;
  };
  let fps = v ? rate(v.avg_frame_rate) || rate(v.r_frame_rate) : 0;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) fps = 30;
  return {
    duration: Number(j.format?.duration ?? v?.duration ?? 0),
    video: v ? { width: v.width ?? 1920, height: v.height ?? 1080, fps: Math.round(fps * 1000) / 1000, codec: v.codec_name, pixFmt: v.pix_fmt ?? '', displayAspect: displayAspect(v) } : null,
    audioStreams: streams.filter((s) => s.codec_type === 'audio').length
  };
}

// What the preview (Chromium) plays straight from the original file, so no preview copy is needed.
// Electron 45 plays these in MP4, MOV, WebM and Matroska; H.264 only as 8-bit 4:2:0.
// If a file still will not play, the preview asks for a copy (see makePreviewCopy).
const PLAYABLE_CODECS = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1']);
const PLAYABLE_EXT = new Set(['.mp4', '.m4v', '.webm', '.mov', '.mkv']);
const PLAYABLE_PIX = /^(yuvj?420p|yuv420p10le|nv12)$/;

export function playsDirectly(path: string, video: { codec: string; pixFmt: string }): boolean {
  if (!PLAYABLE_CODECS.has(video.codec) || !PLAYABLE_EXT.has(extname(path).toLowerCase())) return false;
  if (video.codec === 'h264') return /^yuvj?420p$/.test(video.pixFmt) || !video.pixFmt;
  return PLAYABLE_PIX.test(video.pixFmt) || !video.pixFmt;
}

export type ProgressFn = (fraction: number, detail?: string) => void;

function ffProgress(duration: number, onProgress?: ProgressFn): (s: string) => void {
  return (chunk: string) => {
    const m = /time=(\d+:\d{2}:\d{2}\.\d+)/.exec(chunk);
    if (m && duration > 0) onProgress?.(Math.min(1, ffTime(m[1]!) / duration));
  };
}

/** Decodes an audio stream to 48 kHz stereo FLAC for playback and export. */
export async function decodeAudio(src: string, out: string, duration: number, onProgress?: ProgressFn): Promise<void> {
  await runOk(tool('ffmpeg'), ['-y', '-hide_banner', '-i', src, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'flac', '-compression_level', '3', out], {
    onStderr: ffProgress(duration, onProgress),
    keepOutput: true
  });
}

let hwH264: string | null | undefined;

async function proxyEncoder(): Promise<string[]> {
  if (hwH264 === undefined) {
    const enc = await detectEncoders();
    hwH264 = enc.find((e) => e.codec === 'h264' && e.hardware)?.name ?? null;
  }
  // A preview copy only has to look right on screen (exports use the original), so it is
  // encoded at a moderate fixed quality: about 5 MB per minute at 720p instead of ~90 MB.
  if (hwH264 === 'h264_nvenc') return ['-c:v', 'h264_nvenc', '-preset', 'p3', '-rc', 'vbr', '-cq', '27', '-b:v', '0', '-maxrate', '6M', '-bufsize', '12M'];
  if (hwH264 === 'h264_videotoolbox') return ['-c:v', 'h264_videotoolbox', '-q:v', '50', '-maxrate', '6M', '-bufsize', '12M'];
  if (hwH264 === 'h264_amf') return ['-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'cqp', '-qp_i', '24', '-qp_p', '26', '-qp_b', '28'];
  if (hwH264 === 'h264_qsv') return ['-c:v', 'h264_qsv', '-global_quality', '27'];
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-maxrate', '6M', '-bufsize', '12M'];
}

/** Makes a small 720p H.264 copy for the preview of a video the preview cannot play itself. */
export async function makePreviewCopy(path: string, projectId: string, onProgress?: ProgressFn): Promise<string> {
  const info = await probe(path);
  if (!info.video) throw new Error('This file has no video stream.');
  const out = join(mediaDir(projectId), newId('v') + '-proxy.mp4');
  const h = Math.min(720, info.video.height);
  await runOk(tool('ffmpeg'), [
    '-y', '-hide_banner', '-i', path, '-map', '0:v:0', '-an',
    '-vf', `scale=-2:${h - (h % 2)},format=yuv420p`,
    ...(await proxyEncoder()),
    '-g', String(Math.max(1, Math.round(info.video.fps))), '-movflags', '+faststart', out
  ], { onStderr: ffProgress(info.duration, (f) => onProgress?.(f, 'Making a preview copy')) });
  return out;
}

export async function importVideo(path: string, projectId: string, onProgress?: ProgressFn): Promise<{ video: VideoSource; track: AudioTrack | null }> {
  const info = await probe(path);
  if (!info.video) throw new Error('This file has no video stream. Add it as an audio track instead.');
  const dir = mediaDir(projectId);
  const stem = newId('v');
  const playable = playsDirectly(path, info.video);
  const total = (playable ? 0 : 1) + (info.audioStreams ? 1 : 0) || 1;
  let done = 0;
  let proxyPath: string | null = null;
  if (!playable) {
    proxyPath = await makePreviewCopy(path, projectId, (f) => onProgress?.((done + f) / total, 'Making a preview copy'));
    done++;
  }
  let track: AudioTrack | null = null;
  if (info.audioStreams) {
    const previewPath = join(dir, stem + '-audio.flac');
    await decodeAudio(path, previewPath, info.duration, (f) => onProgress?.((done + f) / total, 'Reading the audio'));
    track = {
      id: newId('t'), name: 'Video Audio', kind: 'video', path, previewPath, duration: info.duration,
      gainDb: 0, muted: false, solo: false, offset: 0
    };
  }
  onProgress?.(1, 'Checking the picture shape');
  const picture = await detectPicture(path, info).catch(() => null);
  onProgress?.(1);
  return {
    video: { path, proxyPath, width: info.video.width, height: info.video.height, fps: info.video.fps, duration: info.duration, hasAudio: info.audioStreams > 0, displayAspect: info.video.displayAspect, picture },
    track
  };
}

export async function importAudio(path: string, projectId: string, onProgress?: ProgressFn): Promise<AudioTrack> {
  const info = await probe(path);
  if (!info.audioStreams) throw new Error(`${basename(path)} has no audio stream.`);
  const previewPath = join(mediaDir(projectId), newId('a') + '.flac');
  await decodeAudio(path, previewPath, info.duration, onProgress);
  return {
    id: newId('t'), name: basename(path, extname(path)), kind: 'file', path, previewPath, duration: info.duration,
    gainDb: 0, muted: false, solo: false, offset: 0
  };
}

/** Decodes any media file to interleaved float PCM. */
export async function decodePcm(path: string, rate: number, channels: number): Promise<Float32Array> {
  const chunks: Buffer[] = [];
  const { spawn } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    const p = spawn(tool('ffmpeg'), ['-v', 'error', '-i', path, '-map', '0:a:0', '-ac', String(channels), '-ar', String(rate), '-f', 'f32le', '-'], { windowsHide: true });
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    let err = '';
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error('Could not decode audio: ' + err.slice(-400)));
      const buf = Buffer.concat(chunks);
      const out = new Float32Array(buf.byteLength / 4);
      new Uint8Array(out.buffer).set(buf.subarray(0, out.length * 4));
      resolve(out);
    });
  });
}

// ---------- encoders ----------

const CANDIDATES: { name: string; codec: VideoCodecId; hardware: boolean; label: string }[] = [
  { name: 'h264_nvenc', codec: 'h264', hardware: true, label: 'NVIDIA NVENC' },
  { name: 'h264_videotoolbox', codec: 'h264', hardware: true, label: 'Apple VideoToolbox' },
  { name: 'h264_amf', codec: 'h264', hardware: true, label: 'AMD AMF' },
  { name: 'h264_qsv', codec: 'h264', hardware: true, label: 'Intel Quick Sync' },
  { name: 'libx264', codec: 'h264', hardware: false, label: 'x264 (CPU)' },
  { name: 'hevc_nvenc', codec: 'hevc', hardware: true, label: 'NVIDIA NVENC' },
  { name: 'hevc_videotoolbox', codec: 'hevc', hardware: true, label: 'Apple VideoToolbox' },
  { name: 'hevc_amf', codec: 'hevc', hardware: true, label: 'AMD AMF' },
  { name: 'hevc_qsv', codec: 'hevc', hardware: true, label: 'Intel Quick Sync' },
  { name: 'libx265', codec: 'hevc', hardware: false, label: 'x265 (CPU)' },
  { name: 'av1_nvenc', codec: 'av1', hardware: true, label: 'NVIDIA NVENC' },
  { name: 'av1_amf', codec: 'av1', hardware: true, label: 'AMD AMF' },
  { name: 'av1_qsv', codec: 'av1', hardware: true, label: 'Intel Quick Sync' },
  { name: 'libsvtav1', codec: 'av1', hardware: false, label: 'SVT-AV1 (CPU)' },
  { name: 'libvpx-vp9', codec: 'vp9', hardware: false, label: 'libvpx (CPU)' },
  { name: 'prores_videotoolbox', codec: 'prores', hardware: true, label: 'Apple VideoToolbox' },
  { name: 'prores_ks', codec: 'prores', hardware: false, label: 'ProRes (CPU)' },
  { name: 'prores_ks', codec: 'prores4444', hardware: false, label: 'ProRes 4444 (CPU)' }
];

let encoderCache: EncoderInfo[] | null = null;

export async function detectEncoders(): Promise<EncoderInfo[]> {
  if (encoderCache) return encoderCache;
  if (!existsSync(tool('ffmpeg'))) return [];
  const list = (await run(tool('ffmpeg'), ['-hide_banner', '-encoders'])).stdout;
  const present = CANDIDATES.filter((c) => new RegExp(`\\s${c.name}\\s`).test(list));
  const results: EncoderInfo[] = [];
  for (const c of present) {
    if (!c.hardware) {
      results.push(c);
      continue;
    }
    // a hardware encoder is listed even when the GPU is missing, so try one tiny frame
    const r = await run(tool('ffmpeg'), ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1', '-frames:v', '1', '-c:v', c.name, '-f', 'null', '-']);
    if (r.code === 0) results.push(c);
  }
  encoderCache = results;
  return results;
}

/**
 * Finds the picture inside any black bars baked into the video (letterbox or pillarbox).
 * Samples five moments so a dark scene does not shrink the result, and keeps the union of
 * what each one found. Returns null when there are no bars worth trimming.
 */
export async function detectPicture(path: string, info?: ProbeResult): Promise<{ x: number; y: number; w: number; h: number } | null> {
  const p = info ?? (await probe(path));
  if (!p.video) return null;
  const { width: W, height: H } = p.video;
  // a video stored turned on its side: its bars would be measured in the turned picture
  if (p.video.displayAspect < 1 !== W / H < 1) return null;
  const dur = p.duration || 60;
  let x0 = W;
  let y0 = H;
  let x1 = 0;
  let y1 = 0;
  let found = 0;
  for (const f of [0.15, 0.3, 0.5, 0.7, 0.85]) {
    const r = await run(tool('ffmpeg'), [
      '-hide_banner', '-ss', (dur * f).toFixed(2), '-i', path, '-map', '0:v:0', '-t', '2',
      '-vf', 'cropdetect=limit=24:round=2:reset=0', '-an', '-f', 'null', '-'
    ]);
    const all = [...r.stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
    const m = all[all.length - 1];
    if (!m) continue;
    const [w, h, x, y] = m.slice(1, 5).map(Number) as [number, number, number, number];
    if (w < W * 0.2 || h < H * 0.2) continue; // a black frame, not bars
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + w);
    y1 = Math.max(y1, y + h);
    found++;
  }
  if (!found) return null;
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  // under 2% of the frame each way is not a bar
  if (rect.w >= W * 0.98 && rect.h >= H * 0.98) return null;
  return rect;
}
