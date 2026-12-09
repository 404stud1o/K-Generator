import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { AudioTrack, EncoderInfo, VideoCodecId, VideoSource } from '../shared/types';
import { newId } from '../shared/defaults';
import { tool, mediaDir } from './paths';
import { ffTime, run, runOk } from './proc';

export interface ProbeResult {
  duration: number;
  video: { width: number; height: number; fps: number; codec: string } | null;
  audioStreams: number;
}

export async function probe(path: string): Promise<ProbeResult> {
  const r = await runOk(tool('ffprobe'), ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path]);
  const j = JSON.parse(r.stdout) as {
    format?: { duration?: string };
    streams?: { codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; duration?: string; disposition?: { attached_pic?: number } }[];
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
    video: v ? { width: v.width ?? 1920, height: v.height ?? 1080, fps: Math.round(fps * 1000) / 1000, codec: v.codec_name } : null,
    audioStreams: streams.filter((s) => s.codec_type === 'audio').length
  };
}

const PLAYABLE_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1']);
const PLAYABLE_EXT = new Set(['.mp4', '.m4v', '.webm', '.mov']);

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
  if (hwH264 === 'h264_nvenc') return ['-c:v', 'h264_nvenc', '-preset', 'p3', '-cq', '24'];
  if (hwH264 === 'h264_videotoolbox') return ['-c:v', 'h264_videotoolbox', '-q:v', '60'];
  if (hwH264 === 'h264_amf') return ['-c:v', 'h264_amf', '-quality', 'speed'];
  if (hwH264 === 'h264_qsv') return ['-c:v', 'h264_qsv', '-global_quality', '25'];
  return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23'];
}

export async function importVideo(path: string, projectId: string, onProgress?: ProgressFn): Promise<{ video: VideoSource; track: AudioTrack | null }> {
  const info = await probe(path);
  if (!info.video) throw new Error('This file has no video stream. Add it as an audio track instead.');
  const dir = mediaDir(projectId);
  const stem = newId('v');
  let proxyPath: string | null = null;
  const playable = PLAYABLE_CODECS.has(info.video.codec) && PLAYABLE_EXT.has(extname(path).toLowerCase());
  const total = (playable ? 0 : 1) + (info.audioStreams ? 1 : 0) || 1;
  let done = 0;
  if (!playable) {
    proxyPath = join(dir, stem + '-proxy.mp4');
    const h = Math.min(720, info.video.height);
    await runOk(tool('ffmpeg'), [
      '-y', '-hide_banner', '-i', path, '-map', '0:v:0', '-an',
      '-vf', `scale=-2:${h - (h % 2)},format=yuv420p`,
      ...(await proxyEncoder()),
      '-g', String(Math.max(1, Math.round(info.video.fps))), '-movflags', '+faststart', proxyPath
    ], { onStderr: ffProgress(info.duration, (f) => onProgress?.((done + f) / total, 'Making a preview copy')) });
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
  onProgress?.(1);
  return {
    video: { path, proxyPath, width: info.video.width, height: info.video.height, fps: info.video.fps, duration: info.duration, hasAudio: info.audioStreams > 0 },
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
