import type { AudioCodecId, ContainerId, EncoderInfo, ExportDefaults, ExportSettings, Project, VideoCodecId } from '@shared/types';
import { DEFAULT_EXPORT } from '@shared/defaults';
import { container } from '@shared/formats';

export type { ExportDefaults };

export const FACTORY_DEFAULTS: ExportDefaults = {
  container: DEFAULT_EXPORT.container,
  videoCodec: DEFAULT_EXPORT.videoCodec,
  encoder: 'auto',
  quality: DEFAULT_EXPORT.quality,
  speed: DEFAULT_EXPORT.speed,
  audioCodec: DEFAULT_EXPORT.audioCodec,
  audioBitrate: DEFAULT_EXPORT.audioBitrate,
  sampleRate: DEFAULT_EXPORT.sampleRate,
  height: 'source',
  fps: 'source'
};

/** GPU encoder first when one works on this computer, otherwise the CPU one. */
export function autoEncoder(codec: VideoCodecId, encoders: EncoderInfo[]): string {
  const list = encoders.filter((e) => e.codec === codec);
  return (list.find((e) => e.hardware) ?? list[0])?.name ?? '';
}

/** Keeps codec choices valid for the container (shared by Settings and the Export window). */
export function fixCombo<T extends { container: ContainerId; videoCodec: VideoCodecId; audioCodec: AudioCodecId; sampleRate: 44100 | 48000; encoder: string }>(
  s: T,
  encoders: EncoderInfo[],
  allowAuto: boolean
): T {
  const next = { ...s };
  const c = container(next.container);
  if (c.video.length && !c.video.includes(next.videoCodec)) next.videoCodec = c.video[0]!;
  if (!c.audio.includes(next.audioCodec)) next.audioCodec = c.audio[0]!;
  if (next.audioCodec === 'opus') next.sampleRate = 48000;
  const valid = encoders.some((e) => e.codec === next.videoCodec && e.name === next.encoder);
  if (!valid && !(allowAuto && next.encoder === 'auto')) next.encoder = allowAuto ? 'auto' : autoEncoder(next.videoCodec, encoders);
  return next;
}

export function resolveDefaults(d: ExportDefaults, project: Project, encoders: EncoderInfo[]): Omit<ExportSettings, 'outputPath'> {
  const srcH = project.video ? project.video.height : project.background.height;
  const srcFps = project.video ? project.video.fps : project.background.fps;
  const base = {
    ...d,
    height: d.height === 'source' ? Math.min(2160, srcH) : d.height,
    fps: d.fps === 'source' ? Math.round(srcFps * 1000) / 1000 : d.fps,
    encoder: d.encoder === 'auto' ? autoEncoder(d.videoCodec, encoders) : d.encoder
  };
  return fixCombo(base, encoders, false);
}
