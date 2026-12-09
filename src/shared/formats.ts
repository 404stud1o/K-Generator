import type { AudioCodecId, ContainerId, VideoCodecId } from './types';

export interface ContainerInfo {
  id: ContainerId;
  label: string;
  ext: string;
  video: VideoCodecId[]; // empty = audio only
  audio: AudioCodecId[];
  muxer: string;
}

export const CONTAINERS: ContainerInfo[] = [
  { id: 'mp4', label: 'MP4', ext: 'mp4', video: ['h264', 'hevc', 'av1', 'vp9'], audio: ['aac', 'flac', 'alac', 'opus', 'mp3', 'ac3'], muxer: 'mp4' },
  { id: 'mov', label: 'MOV', ext: 'mov', video: ['h264', 'hevc', 'prores', 'prores4444'], audio: ['aac', 'alac', 'pcm16', 'pcm24', 'mp3', 'ac3'], muxer: 'mov' },
  { id: 'mkv', label: 'MKV', ext: 'mkv', video: ['h264', 'hevc', 'av1', 'vp9', 'prores', 'prores4444'], audio: ['aac', 'flac', 'alac', 'opus', 'mp3', 'pcm16', 'pcm24', 'ac3'], muxer: 'matroska' },
  { id: 'webm', label: 'WEBM', ext: 'webm', video: ['vp9', 'av1'], audio: ['opus'], muxer: 'webm' },
  { id: 'm4a', label: 'M4A', ext: 'm4a', video: [], audio: ['aac', 'alac'], muxer: 'ipod' },
  { id: 'mp3', label: 'MP3', ext: 'mp3', video: [], audio: ['mp3'], muxer: 'mp3' },
  { id: 'flac', label: 'FLAC', ext: 'flac', video: [], audio: ['flac'], muxer: 'flac' },
  { id: 'wav', label: 'WAV', ext: 'wav', video: [], audio: ['pcm16', 'pcm24'], muxer: 'wav' },
  { id: 'ogg', label: 'OGG', ext: 'ogg', video: [], audio: ['opus'], muxer: 'ogg' },
  { id: 'mka', label: 'MKA', ext: 'mka', video: [], audio: ['aac', 'flac', 'alac', 'opus', 'mp3', 'pcm16', 'pcm24', 'ac3'], muxer: 'matroska' }
];

export const VIDEO_CODECS: Record<VideoCodecId, string> = {
  h264: 'H.264',
  hevc: 'H.265 / HEVC',
  av1: 'AV1',
  vp9: 'VP9',
  prores: 'ProRes 422 HQ',
  prores4444: 'ProRes 4444 (keeps transparency)'
};

export const AUDIO_CODECS: Record<AudioCodecId, { label: string; lossy: boolean }> = {
  aac: { label: 'AAC', lossy: true },
  flac: { label: 'FLAC (lossless)', lossy: false },
  alac: { label: 'ALAC (lossless)', lossy: false },
  opus: { label: 'Opus', lossy: true },
  mp3: { label: 'MP3', lossy: true },
  pcm16: { label: 'PCM 16-bit', lossy: false },
  pcm24: { label: 'PCM 24-bit', lossy: false },
  ac3: { label: 'Dolby Digital (AC-3)', lossy: true }
};

export function container(id: ContainerId): ContainerInfo {
  return CONTAINERS.find((c) => c.id === id) ?? CONTAINERS[0]!;
}

export function isAudioOnly(id: ContainerId): boolean {
  return container(id).video.length === 0;
}

export const HEIGHTS = [480, 720, 1080, 1440, 2160];
export const FPS_OPTIONS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
