import { parentPort } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { MixedFFT, hann, stft, istft, onsetEnvelope, estimateTempo, trackBeats } from './dsp';

// Heavy audio work runs here so the window stays responsive.

type Msg =
  | { type: 'separate'; ffmpeg: string; mixPath: string; modelPath: string; vocalsOut: string; instrumentalOut: string; whisperWav: string; providers: string[] }
  | { type: 'tempo'; ffmpeg: string; path: string }
  | { type: 'wav16'; ffmpeg: string; path: string; out: string };

const post = (m: unknown): void => parentPort!.postMessage(m);
const progress = (fraction: number, stage: string): void => post({ type: 'progress', fraction, stage });

function decode(ffmpeg: string, path: string, rate: number, channels: number): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let err = '';
    const p = spawn(ffmpeg, ['-v', 'error', '-i', path, '-map', '0:a:0', '-ac', String(channels), '-ar', String(rate), '-f', 'f32le', '-'], { windowsHide: true });
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error('Could not decode audio. ' + err.slice(-300)));
      const buf = Buffer.concat(chunks);
      const out = new Float32Array(Math.floor(buf.byteLength / 4));
      new Uint8Array(out.buffer).set(buf.subarray(0, out.length * 4));
      resolve(out);
    });
  });
}

function encode(ffmpeg: string, data: Float32Array, rate: number, channels: number, outArgs: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    let err = '';
    const p = spawn(ffmpeg, ['-y', '-v', 'error', '-f', 'f32le', '-ar', String(rate), '-ac', String(channels), '-i', 'pipe:0', ...outArgs], { windowsHide: true });
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Could not write audio. ' + err.slice(-300)))));
    p.stdin.end(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  });
}

const MDX_SHAPES: Record<number, number> = { 2048: 6144, 2560: 5120, 3072: 7680 };

async function separate(m: Extract<Msg, { type: 'separate' }>): Promise<void> {
  progress(0, 'Loading the vocal model');
  const ort = await import('onnxruntime-node');
  let session: import('onnxruntime-node').InferenceSession | null = null;
  let usedProvider = 'cpu';
  for (const ep of [...m.providers, 'cpu']) {
    try {
      session = await ort.InferenceSession.create(m.modelPath, { executionProviders: [ep], graphOptimizationLevel: 'all' });
      usedProvider = ep;
      break;
    } catch {
      session = null;
    }
  }
  if (!session) throw new Error('The vocal model could not be loaded on this computer.');
  const inName = session.inputNames[0]!;
  const outName = session.outputNames[0]!;
  const meta = (session as unknown as { inputMetadata?: { shape?: (number | string)[] }[] }).inputMetadata?.[0]?.shape;
  const dimF = typeof meta?.[2] === 'number' ? meta[2] : 2048;
  const dimT = typeof meta?.[3] === 'number' ? meta[3] : 256;
  const nfft = MDX_SHAPES[dimF] ?? 6144;
  const hop = 1024;

  progress(0.02, 'Reading the song');
  const inter = await decode(m.ffmpeg, m.mixPath, 44100, 2);
  const n = inter.length / 2;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = inter[2 * i]!;
    R[i] = inter[2 * i + 1]!;
  }
  const chunk = hop * (dimT - 1);
  const trim = nfft / 2;
  const gen = chunk - 2 * trim;
  const pad = gen - (n % gen);
  const total = trim + n + pad + trim;
  const PL = new Float32Array(total);
  const PR = new Float32Array(total);
  PL.set(L, trim);
  PR.set(R, trim);
  const vocL = new Float32Array(n + pad);
  const vocR = new Float32Array(n + pad);
  const fft = new MixedFFT(nfft);
  const win = hann(nfft);
  const input = new Float32Array(4 * dimF * dimT);
  const steps = Math.ceil((n + pad) / gen);
  for (let s = 0, i = 0; i < n + pad; i += gen, s++) {
    const wl = PL.subarray(i, i + chunk);
    const wr = PR.subarray(i, i + chunk);
    const sl = stft(wl, nfft, hop, dimF, fft, win);
    const sr = stft(wr, nfft, hop, dimF, fft, win);
    const plane = dimF * dimT;
    input.set(sl.re, 0);
    input.set(sl.im, plane);
    input.set(sr.re, 2 * plane);
    input.set(sr.im, 3 * plane);
    const res = await session.run({ [inName]: new ort.Tensor('float32', input, [1, 4, dimF, dimT]) });
    const out = res[outName]!.data as Float32Array;
    const yl = istft(out.subarray(0, plane), out.subarray(plane, 2 * plane), dimF, dimT, nfft, hop, fft, win, chunk);
    const yr = istft(out.subarray(2 * plane, 3 * plane), out.subarray(3 * plane, 4 * plane), dimF, dimT, nfft, hop, fft, win, chunk);
    const len = Math.min(gen, n + pad - i);
    vocL.set(yl.subarray(trim, trim + len), i);
    vocR.set(yr.subarray(trim, trim + len), i);
    progress(0.05 + (0.85 * (s + 1)) / steps, `Isolating vocals (${usedProvider.toUpperCase()})`);
  }
  const vocals = new Float32Array(2 * n);
  const inst = new Float32Array(2 * n);
  const mono16src = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    vocals[2 * k] = vocL[k]!;
    vocals[2 * k + 1] = vocR[k]!;
    inst[2 * k] = L[k]! - vocL[k]!;
    inst[2 * k + 1] = R[k]! - vocR[k]!;
    mono16src[k] = 0.5 * (vocL[k]! + vocR[k]!);
  }
  progress(0.92, 'Saving stems');
  await encode(m.ffmpeg, vocals, 44100, 2, ['-ar', '48000', '-c:a', 'flac', m.vocalsOut]);
  await encode(m.ffmpeg, inst, 44100, 2, ['-ar', '48000', '-c:a', 'flac', m.instrumentalOut]);
  await encode(m.ffmpeg, mono16src, 44100, 1, ['-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', m.whisperWav]);
  post({ type: 'done', result: { provider: usedProvider } });
}

async function tempo(m: Extract<Msg, { type: 'tempo' }>): Promise<void> {
  progress(0, 'Finding the beat');
  const mono = await decode(m.ffmpeg, m.path, 22050, 1);
  const { env, fps } = onsetEnvelope(mono, 22050);
  const bpm = estimateTempo(env, fps);
  const beats = trackBeats(env, fps, bpm);
  post({ type: 'done', result: { bpm: Math.round(bpm * 10) / 10, beats } });
}

async function wav16(m: Extract<Msg, { type: 'wav16' }>): Promise<void> {
  const mono = await decode(m.ffmpeg, m.path, 16000, 1);
  await encode(m.ffmpeg, mono, 16000, 1, ['-c:a', 'pcm_s16le', m.out]);
  post({ type: 'done', result: {} });
}

parentPort!.on('message', (m: Msg) => {
  const job = m.type === 'separate' ? separate(m) : m.type === 'tempo' ? tempo(m) : wav16(m);
  job.catch((e: unknown) => post({ type: 'error', message: e instanceof Error ? e.message : String(e) }));
});
