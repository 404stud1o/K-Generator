import type { AudioTrack } from '@shared/types';
import { mediaUrl } from './api';

// Sample-accurate multitrack playback on the Web Audio clock. The video element
// is muted and follows the audio clock, nudged back whenever it drifts.

interface TrackNodes {
  gain: GainNode;
  analyser: AnalyserNode;
  source: AudioBufferSourceNode | null;
}

const dbToGain = (db: number): number => (db <= -60 ? 0 : Math.pow(10, db / 20));

class Player {
  readonly ctx = new AudioContext({ latencyHint: 'interactive' });
  private master = this.ctx.createGain();
  readonly masterAnalyser = this.ctx.createAnalyser();
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  private nodes = new Map<string, TrackNodes>();
  private tracks: AudioTrack[] = [];
  private startCtx = 0;
  private startPos = 0;
  private pos = 0;
  playing = false;
  duration = 0;
  video: HTMLVideoElement | null = null;
  private listeners = new Set<() => void>();

  constructor() {
    this.masterAnalyser.fftSize = 1024;
    this.master.connect(this.masterAnalyser);
    this.masterAnalyser.connect(this.ctx.destination);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.listeners.forEach((f) => f());
  }

  now(): number {
    if (!this.playing) return this.pos;
    const t = this.startPos + (this.ctx.currentTime - this.startCtx);
    if (this.duration > 0 && t >= this.duration) {
      this.pause();
      this.pos = this.duration;
      return this.duration;
    }
    return t;
  }

  buffer(path: string): AudioBuffer | undefined {
    return this.buffers.get(path);
  }

  async ensure(path: string): Promise<AudioBuffer | null> {
    const hit = this.buffers.get(path);
    if (hit) return hit;
    let p = this.loading.get(path);
    if (!p) {
      p = fetch(mediaUrl(path))
        .then((r) => r.arrayBuffer())
        .then((b) => this.ctx.decodeAudioData(b))
        .then((buf) => {
          this.buffers.set(path, buf);
          return buf;
        })
        .catch(() => null);
      this.loading.set(path, p);
    }
    return p;
  }

  /** Called whenever tracks, gains or the master change. */
  async setTracks(tracks: AudioTrack[], masterDb: number): Promise<void> {
    this.tracks = tracks;
    this.master.gain.setTargetAtTime(dbToGain(masterDb), this.ctx.currentTime, 0.01);
    const anySolo = tracks.some((t) => t.solo);
    for (const [id, n] of this.nodes) {
      if (!tracks.find((t) => t.id === id)) {
        n.source?.stop();
        n.gain.disconnect();
        this.nodes.delete(id);
      }
    }
    for (const t of tracks) {
      let n = this.nodes.get(t.id);
      if (!n) {
        const gain = this.ctx.createGain();
        const analyser = this.ctx.createAnalyser();
        analyser.fftSize = 512;
        gain.connect(analyser);
        analyser.connect(this.master);
        n = { gain, analyser, source: null };
        this.nodes.set(t.id, n);
      }
      const audible = anySolo ? t.solo : !t.muted;
      n.gain.gain.setTargetAtTime(audible ? dbToGain(t.gainDb) : 0, this.ctx.currentTime, 0.01);
    }
    const needs = tracks.filter((t) => t.previewPath && !this.buffers.has(t.previewPath));
    if (needs.length) {
      await Promise.all(needs.map((t) => this.ensure(t.previewPath!)));
      if (this.playing) this.restart();
      this.emit();
    }
  }

  level(trackId: string | 'master'): number {
    const a = trackId === 'master' ? this.masterAnalyser : this.nodes.get(trackId)?.analyser;
    if (!a) return 0;
    const data = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(data);
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v));
    return peak;
  }

  private startSources(at: number): void {
    for (const t of this.tracks) {
      const n = this.nodes.get(t.id);
      const buf = t.previewPath ? this.buffers.get(t.previewPath) : undefined;
      if (!n || !buf) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(n.gain);
      const local = at - t.offset; // position inside the file
      const when = this.ctx.currentTime + 0.03;
      if (local >= 0) {
        if (local < buf.duration) src.start(when, local);
      } else src.start(when - local, 0);
      n.source = src;
    }
    this.startCtx = this.ctx.currentTime + 0.03;
    this.startPos = at;
  }

  private stopSources(): void {
    for (const n of this.nodes.values()) {
      try {
        n.source?.stop();
      } catch {
        /* already stopped */
      }
      n.source?.disconnect();
      n.source = null;
    }
  }

  private restart(): void {
    const t = this.now();
    this.stopSources();
    this.startSources(t);
  }

  async play(): Promise<void> {
    if (this.playing) return;
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this.duration > 0 && this.pos >= this.duration - 0.05) this.pos = 0;
    this.startSources(this.pos);
    this.playing = true;
    if (this.video) {
      this.video.currentTime = this.pos;
      void this.video.play().catch(() => undefined);
    }
    this.emit();
  }

  pause(): void {
    if (!this.playing) return;
    this.pos = this.now();
    this.playing = false;
    this.stopSources();
    this.video?.pause();
    if (this.video) this.video.currentTime = this.pos;
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else void this.play();
  }

  seek(t: number): void {
    const clamped = Math.max(0, this.duration > 0 ? Math.min(t, this.duration) : t);
    if (this.playing) {
      this.stopSources();
      this.startSources(clamped);
    } else this.pos = clamped;
    if (this.video) this.video.currentTime = clamped;
    this.emit();
  }

  /** Keeps the muted video locked to the audio clock; call every animation frame. */
  syncVideo(): void {
    const v = this.video;
    if (!v || !this.playing || v.readyState < 2) return;
    const drift = v.currentTime - this.now();
    if (Math.abs(drift) > 0.12) v.currentTime = this.now();
    else v.playbackRate = drift > 0.03 ? 0.98 : drift < -0.03 ? 1.02 : 1;
    if (v.paused) void v.play().catch(() => undefined);
  }
}

export const player = new Player();

/** Peak envelope (min/max pairs) of an audio buffer at `perSecond` resolution. */
const peakCache = new WeakMap<AudioBuffer, Float32Array>();
export function peaks(buf: AudioBuffer, perSecond = 200): Float32Array {
  const hit = peakCache.get(buf);
  if (hit) return hit;
  const n = Math.ceil(buf.duration * perSecond);
  const out = new Float32Array(n);
  const step = buf.sampleRate / perSecond;
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let max = 0;
    const a = Math.floor(i * step);
    const b = Math.min(buf.length, Math.floor((i + 1) * step));
    for (const ch of chans) for (let k = a; k < b; k += 4) max = Math.max(max, Math.abs(ch[k]!));
    out[i] = max;
  }
  peakCache.set(buf, out);
  return out;
}
