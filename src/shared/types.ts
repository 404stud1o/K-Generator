// Shared data model for The K·Generator. All pixel values that describe the
// look of the overlay are stored "at 1080p" and scaled to the export size.

export type Hex = string; // always #RRGGBB

export interface TextLook {
  fill: Hex;
  outline: Hex;
  outlineWidth: number; // px at 1080p
}

export interface ShadowLook {
  enabled: boolean;
  color: Hex;
  blur: number; // px at 1080p
  offsetX: number;
  offsetY: number;
  opacity: number; // 0..1
}

export interface LyricsStyle {
  fontFamily: string;
  fontWeight: number;
  fontSize: number; // px at 1080p
  letterSpacing: number; // px at 1080p (horizontal spacing)
  lineGap: number; // px at 1080p between the two lines (vertical spacing)
  unsung: TextLook;
  sung: TextLook;
  opacity: number; // 0..1, whole lyric block
  shadow: ShadowLook;
  marginLeft: number; // % of width
  marginRight: number; // % of width
  linkMargins: boolean; // keep left and right margins equal
  marginBottom: number; // % of height
  leadIn: number; // seconds a line shows before it is sung
  hold: number; // seconds a line stays after it is sung
  blockGap: number; // seconds of silence that starts a new block (both lines reset)
}

export type CountdownMode = 'seconds' | 'beats';

export interface CountdownStyle {
  enabled: boolean;
  mode: CountdownMode;
  count: number; // number of dots
  interval: number; // seconds per dot in "seconds" mode
  minGap: number; // only show before lines that follow at least this much silence
  dotSize: number; // diameter, px at 1080p
  dotSpacing: number; // gap between dots, px at 1080p
  gapAboveLine: number; // px at 1080p between dots and the line below
  look: TextLook;
  opacity: number;
}

export type LogoTransition =
  | 'swing'
  | 'slide'
  | 'fade'
  | 'zoom'
  | 'flip'
  | 'drop'
  | 'spin'
  | 'blur'
  | 'none';

export type LogoExit = 'fade' | 'slide' | 'zoom' | 'swing' | 'cut';

export type Easing =
  | 'linear'
  | 'easeOutSine'
  | 'easeOutCubic'
  | 'easeOutQuint'
  | 'easeInOutCubic'
  | 'easeOutBack'
  | 'easeOutBounce';

export type Anchor = 'top-left' | 'top-centre' | 'top-right' | 'bottom-left' | 'bottom-right' | 'centre';

export type Side = 'left' | 'right' | 'top' | 'bottom';

/** One appearance of the logo: it starts entering at `in` and starts leaving at `out`. */
export interface LogoEntry {
  id: string;
  in: number; // s
  out: number | null; // s; null keeps the logo on screen until the end
}

export interface LogoStyle {
  enabled: boolean;
  imagePath: string | null;
  // entry and exit styles, shared by every entry
  transition: LogoTransition;
  from: Side;
  easing: Easing;
  duration: number; // s for the entry movement
  exit: LogoExit;
  exitDuration: number;
  entries: LogoEntry[];
  anchor: Anchor;
  marginX: number; // % of width
  marginY: number; // % of height
  height: number; // % of height
  opacity: number;
}

export interface StyleProfile {
  id: string;
  name: string;
  builtIn?: boolean;
  lyrics: LyricsStyle;
  countdown: CountdownStyle;
  logo: LogoStyle;
}

export interface Word {
  id: string;
  text: string; // may end with a space that separates it from the next word
  start: number; // s
  end: number; // s
}

export interface Line {
  id: string;
  words: Word[];
}

export type TrackKind = 'video' | 'file' | 'vocals' | 'instrumental';

export interface AudioTrack {
  id: string;
  name: string;
  kind: TrackKind;
  path: string; // original file
  previewPath: string | null; // decoded FLAC used for playback and export
  duration: number;
  gainDb: number;
  muted: boolean;
  solo: boolean;
  offset: number; // s, positive delays the track
}

export interface VideoSource {
  path: string;
  proxyPath: string | null; // H.264 copy for smooth preview when the original won't play
  width: number;
  height: number;
  fps: number;
  duration: number;
  hasAudio: boolean;
  /** width / height as seen, with non-square pixels and rotation applied (absent in older projects) */
  displayAspect?: number;
  /** the picture inside any black bars, in the video's own pixels; null when there are none,
   *  absent when not checked yet */
  picture?: { x: number; y: number; w: number; h: number } | null;
}

export interface Tempo {
  bpm: number;
  beats: number[]; // s
}

export interface Background {
  color: Hex;
  imagePath: string | null;
  width: number;
  height: number;
  fps: number;
}

export interface Project {
  format: 'k-generator-project';
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  video: VideoSource | null;
  background: Background;
  tracks: AudioTrack[];
  masterGainDb: number;
  lyrics: Line[];
  /** the tempo found by Analyse */
  tempo: Tempo | null;
  /** 'manual' uses manualTempo instead of the detected tempo (absent in older projects: detected) */
  tempoMode?: 'detected' | 'manual';
  manualTempo?: { bpm: number; firstBeat: number } | null;
  /** output frame shape (absent in older projects: original) */
  frame?: 'original' | '16:9' | '4:3';
  style: StyleProfile;
  duration: number;
}

export type ContainerId = 'mp4' | 'mov' | 'mkv' | 'webm' | 'm4a' | 'mp3' | 'flac' | 'wav' | 'ogg' | 'mka';
export type VideoCodecId = 'h264' | 'hevc' | 'av1' | 'vp9' | 'prores' | 'prores4444';
export type AudioCodecId = 'aac' | 'flac' | 'alac' | 'opus' | 'mp3' | 'pcm16' | 'pcm24' | 'ac3';

export interface ExportSettings {
  container: ContainerId;
  videoCodec: VideoCodecId;
  encoder: string; // ffmpeg encoder name, e.g. libx264 or h264_nvenc
  quality: number; // CRF / CQ style value, lower is better
  speed: 'fast' | 'balanced' | 'best';
  audioCodec: AudioCodecId;
  audioBitrate: number; // kbps, lossy codecs only
  sampleRate: 44100 | 48000;
  height: number; // output height; width keeps the aspect ratio
  fps: number;
  outputPath: string;
}

/** Export settings chosen in Settings; "source" and "auto" resolve per project. */
export interface ExportDefaults {
  container: ContainerId;
  videoCodec: VideoCodecId;
  encoder: 'auto' | string;
  quality: number;
  speed: ExportSettings['speed'];
  audioCodec: AudioCodecId;
  audioBitrate: number;
  sampleRate: 44100 | 48000;
  height: 'source' | number;
  fps: 'source' | number;
}

export interface EncoderInfo {
  name: string;
  codec: VideoCodecId;
  hardware: boolean;
  label: string;
}

export interface ToolStatus {
  ffmpeg: boolean;
  ffprobe: boolean;
  ytdlp: boolean;
  whisper: boolean;
  whisperModel: boolean;
  separationModel: boolean;
  onnxRuntime: boolean;
  platform: string;
  arch: string;
}

export interface Progress {
  stage: string;
  fraction: number; // 0..1, or -1 when unknown
  detail?: string;
}

export interface AnalysisOptions {
  language: string; // whisper language code or "auto"
  isolateVocals: boolean;
  useImportedLyrics: boolean;
  traditional: boolean; // convert recognised Chinese to Traditional (HK)
  detectTempo: boolean;
}

export interface AnalysisResult {
  lyrics: Line[];
  tempo: Tempo | null;
  vocalsPath: string | null;
  instrumentalPath: string | null;
  notes: string[];
}

export interface RecognisedChar {
  text: string;
  start: number;
  end: number;
}

export interface ExportJob {
  ffmpeg: string;
  args: string[];
  width: number;
  height: number;
  fps: number;
  duration: number;
  project: Project;
}

/** where the in-app updater is up to */
export type UpdateState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'none'; version: string }
  | { state: 'available'; version: string; notes?: string; canInstall: boolean; url: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };
