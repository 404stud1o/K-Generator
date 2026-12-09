import FFT from 'fft.js';

// Complex FFT for sizes 2^k and 3·2^k (MDX-Net uses n_fft = 6144 = 3·2048).
export class MixedFFT {
  readonly n: number;
  private readonly m: number;
  private readonly radix: 1 | 3;
  private readonly sub: FFT;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly bufIn: number[][];
  private readonly bufOut: number[][];

  constructor(n: number) {
    this.n = n;
    if ((n & (n - 1)) === 0) {
      this.radix = 1;
      this.m = n;
    } else if (n % 3 === 0 && ((n / 3) & (n / 3 - 1)) === 0) {
      this.radix = 3;
      this.m = n / 3;
    } else throw new Error('Unsupported FFT size ' + n);
    this.sub = new FFT(this.m);
    this.cos = new Float64Array(n);
    this.sin = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      this.cos[k] = Math.cos((2 * Math.PI * k) / n);
      this.sin[k] = Math.sin((2 * Math.PI * k) / n);
    }
    this.bufIn = [0, 1, 2].map(() => this.sub.createComplexArray() as number[]);
    this.bufOut = [0, 1, 2].map(() => this.sub.createComplexArray() as number[]);
  }

  /** Forward (sign -1) or inverse-without-scaling (sign +1) transform of interleaved complex data. */
  transform(input: Float64Array, output: Float64Array, inverse = false): void {
    const { n, m } = this;
    const sgn = inverse ? 1 : -1;
    if (this.radix === 1) {
      const a = this.bufIn[0]!;
      for (let i = 0; i < 2 * n; i++) a[i] = inverse && i % 2 ? -input[i]! : input[i]!;
      const o = this.bufOut[0]!;
      this.sub.transform(o, a);
      for (let i = 0; i < 2 * n; i++) output[i] = inverse && i % 2 ? -o[i]! : o[i]!;
      return;
    }
    for (let r = 0; r < 3; r++) {
      const a = this.bufIn[r]!;
      for (let q = 0; q < m; q++) {
        const src = 2 * (3 * q + r);
        a[2 * q] = input[src]!;
        a[2 * q + 1] = inverse ? -input[src + 1]! : input[src + 1]!; // conj trick for inverse
      }
      this.sub.transform(this.bufOut[r]!, a);
      if (inverse) {
        const o = this.bufOut[r]!;
        for (let q = 0; q < m; q++) o[2 * q + 1] = -o[2 * q + 1]!;
      }
    }
    const [f0, f1, f2] = this.bufOut as [number[], number[], number[]];
    for (let k = 0; k < n; k++) {
      const km = k % m;
      const c1 = this.cos[k]!;
      const s1 = sgn * this.sin[k]!;
      const k2 = (2 * k) % n;
      const c2 = this.cos[k2]!;
      const s2 = sgn * this.sin[k2]!;
      const r0 = f0[2 * km]!;
      const i0 = f0[2 * km + 1]!;
      const r1 = f1[2 * km]!;
      const i1 = f1[2 * km + 1]!;
      const r2 = f2[2 * km]!;
      const i2 = f2[2 * km + 1]!;
      output[2 * k] = r0 + (r1 * c1 - i1 * s1) + (r2 * c2 - i2 * s2);
      output[2 * k + 1] = i0 + (r1 * s1 + i1 * c1) + (r2 * s2 + i2 * c2);
    }
  }
}

export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); // periodic, like torch
  return w;
}

function reflect(i: number, len: number): number {
  if (len === 1) return 0;
  while (i < 0 || i >= len) {
    if (i < 0) i = -i;
    if (i >= len) i = 2 * (len - 1) - i;
  }
  return i;
}

/** torch.stft(center=True, reflect pad) for one channel; returns [bins][frames] as re/im planes. */
export function stft(x: Float32Array, nfft: number, hop: number, bins: number, fft: MixedFFT, win: Float64Array): { re: Float32Array; im: Float32Array; frames: number } {
  const frames = 1 + Math.floor(x.length / hop);
  const re = new Float32Array(bins * frames);
  const im = new Float32Array(bins * frames);
  const inp = new Float64Array(2 * nfft);
  const out = new Float64Array(2 * nfft);
  const pad = nfft / 2;
  for (let t = 0; t < frames; t++) {
    const off = t * hop - pad;
    for (let i = 0; i < nfft; i++) {
      inp[2 * i] = x[reflect(off + i, x.length)]! * win[i]!;
      inp[2 * i + 1] = 0;
    }
    fft.transform(inp, out, false);
    for (let k = 0; k < bins; k++) {
      re[k * frames + t] = out[2 * k]!;
      im[k * frames + t] = out[2 * k + 1]!;
    }
  }
  return { re, im, frames };
}

/** torch.istft(center=True) from the first `bins` bins (the rest treated as zero). */
export function istft(re: Float32Array, im: Float32Array, bins: number, frames: number, nfft: number, hop: number, fft: MixedFFT, win: Float64Array, length: number): Float32Array {
  const full = nfft + hop * (frames - 1);
  const acc = new Float64Array(full);
  const norm = new Float64Array(full);
  const inp = new Float64Array(2 * nfft);
  const out = new Float64Array(2 * nfft);
  for (let t = 0; t < frames; t++) {
    inp.fill(0);
    for (let k = 0; k < bins && k <= nfft / 2; k++) {
      const r = re[k * frames + t]!;
      const i = im[k * frames + t]!;
      inp[2 * k] = r;
      inp[2 * k + 1] = i;
      if (k > 0 && k < nfft / 2) {
        inp[2 * (nfft - k)] = r;
        inp[2 * (nfft - k) + 1] = -i;
      }
    }
    fft.transform(inp, out, true);
    const off = t * hop;
    for (let n = 0; n < nfft; n++) {
      acc[off + n]! += (out[2 * n]! / nfft) * win[n]!;
      norm[off + n]! += win[n]! * win[n]!;
    }
  }
  const pad = nfft / 2;
  const y = new Float32Array(length);
  for (let n = 0; n < length; n++) {
    const d = norm[n + pad]!;
    y[n] = d > 1e-11 ? acc[n + pad]! / d : 0;
  }
  return y;
}

// ---------- tempo and beats ----------

/** Spectral-flux onset envelope at ~86 frames per second from 22.05 kHz mono audio. */
export function onsetEnvelope(mono: Float32Array, rate = 22050): { env: Float32Array; fps: number } {
  const nfft = 1024;
  const hop = 256;
  const fft = new FFT(nfft);
  const frames = Math.max(1, Math.floor((mono.length - nfft) / hop));
  const win = hann(nfft);
  const inp = fft.createComplexArray() as number[];
  const out = fft.createComplexArray() as number[];
  const bins = nfft / 2;
  let prev = new Float32Array(bins);
  const env = new Float32Array(frames);
  for (let t = 0; t < frames; t++) {
    const cur = new Float32Array(bins);
    for (let i = 0; i < nfft; i++) {
      inp[2 * i] = mono[t * hop + i]! * win[i]!;
      inp[2 * i + 1] = 0;
    }
    fft.transform(out, inp);
    let flux = 0;
    for (let k = 1; k < bins; k++) {
      const mag = Math.log1p(100 * Math.hypot(out[2 * k]!, out[2 * k + 1]!));
      cur[k] = mag;
      const d = mag - prev[k]!;
      if (d > 0) flux += d;
    }
    env[t] = flux;
    prev = cur;
  }
  // remove the slow trend and normalise
  const w = 16;
  const sm = new Float32Array(frames);
  let sum = 0;
  for (let t = 0; t < frames; t++) {
    sum += env[t]!;
    if (t >= w) sum -= env[t - w]!;
    sm[t] = sum / Math.min(t + 1, w);
  }
  let max = 1e-9;
  for (let t = 0; t < frames; t++) {
    env[t] = Math.max(0, env[t]! - sm[t]!);
    if (env[t]! > max) max = env[t]!;
  }
  for (let t = 0; t < frames; t++) env[t]! /= max;
  return { env, fps: rate / hop };
}

export function estimateTempo(env: Float32Array, fps: number): number {
  const minLag = Math.floor((60 / 200) * fps);
  const maxLag = Math.ceil((60 / 55) * fps);
  let best = 0;
  let bestLag = minLag;
  const n = env.length;
  const scores: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += env[i]! * env[i - lag]!;
    s /= n - lag;
    const bpm = (60 * fps) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110) / 0.9, 2)); // favour 80–150 BPM
    const v = s * prior;
    scores.push(v);
    if (v > best) {
      best = v;
      bestLag = lag;
    }
  }
  // parabolic refinement
  const i = bestLag - minLag;
  const a = scores[i - 1] ?? scores[i]!;
  const b = scores[i]!;
  const c = scores[i + 1] ?? scores[i]!;
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  return (60 * fps) / (bestLag + Math.max(-0.5, Math.min(0.5, shift)));
}

/** Ellis (2007) dynamic-programming beat tracker. */
export function trackBeats(env: Float32Array, fps: number, bpm: number, tightness = 100): number[] {
  const period = (60 * fps) / bpm;
  const n = env.length;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(period / 2);
  const hi = Math.round(period * 2);
  for (let t = 0; t < n; t++) {
    let best = -Infinity;
    let arg = -1;
    for (let d = lo; d <= hi; d++) {
      const p = t - d;
      if (p < 0) break;
      const v = score[p]! - tightness * Math.pow(Math.log(d / period), 2);
      if (v > best) {
        best = v;
        arg = p;
      }
    }
    score[t] = env[t]! + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = best > 0 ? arg : -1;
  }
  // start from the best-scoring frame in the last period
  let t = n - 1;
  let bestEnd = -Infinity;
  for (let i = Math.max(0, n - Math.round(period)); i < n; i++) {
    if (score[i]! > bestEnd) {
      bestEnd = score[i]!;
      t = i;
    }
  }
  const beats: number[] = [];
  while (t >= 0) {
    beats.push(t / fps);
    t = back[t]!;
  }
  return beats.reverse();
}
