import { readFileSync, rmSync } from 'node:fs';
import { cpus } from 'node:os';
import type { RecognisedChar } from '../../shared/types';
import { tool, whisperModel } from '../paths';
import { runOk } from '../proc';
import type { ProgressFn } from '../media';

interface JsonToken {
  text: string;
  offsets?: { from: number; to: number };
  t_dtw?: number;
  p?: number;
}

interface JsonSegment {
  offsets: { from: number; to: number };
  text: string;
  tokens?: JsonToken[];
}

// Whisper writes things like (music) or （背景音樂） for parts without singing.
const NON_SPEECH = /^[(\[（【♪*].*[)\]）】♪*]$|^[♪\s]*$/u;

export interface HeardSegment {
  start: number;
  end: number;
  chars: RecognisedChar[];
}

/** Runs whisper.cpp (tiny model) on a 16 kHz mono WAV and returns per-character timings. */
export async function transcribe(
  wavPath: string,
  outBase: string,
  opts: { language: string; prompt?: string },
  onProgress: ProgressFn,
  signal?: AbortSignal
): Promise<HeardSegment[]> {
  const threads = Math.max(2, Math.min(8, cpus().length - 1));
  const args = ['-m', whisperModel(), '-f', wavPath, '-ojf', '-of', outBase, '-t', String(threads), '-pp', '--dtw', 'tiny', '-nfa', '-mc', '0', '-sns'];
  // -nfa: DTW timings need flash attention off. -mc 0: no text carry-over, which stops tiny from looping on one phrase.
  if (opts.language && opts.language !== 'auto') args.push('-l', opts.language);
  else args.push('-l', 'auto');
  if (opts.prompt) args.push('--prompt', opts.prompt.slice(0, 220));
  await runOk(tool('whisper-cli'), args, {
    signal,
    onStderr: (s) => {
      const m = /progress\s*=\s*(\d+)%/.exec(s);
      if (m) onProgress(Number(m[1]) / 100);
    }
  });
  const jsonPath = outBase + '.json';
  // whisper.cpp writes token text as raw bytes; a CJK character can be split
  // across tokens, so read bytes (latin1) and rebuild UTF-8 per character.
  const raw = readFileSync(jsonPath).toString('latin1');
  rmSync(jsonPath, { force: true });
  const data = JSON.parse(raw) as { transcription?: JsonSegment[] };
  return (data.transcription ?? [])
    .filter((seg) => !NON_SPEECH.test(Buffer.from(seg.text, 'latin1').toString('utf8').trim()))
    .map(segmentChars)
    .filter((s) => s.chars.length);
}

function segmentChars(seg: JsonSegment): HeardSegment {
  const bytes: number[] = [];
  const times: { start: number; end: number }[] = [];
  const tokens = (seg.tokens ?? []).filter((t) => !t.text.startsWith('[_') && !/^\[.*\]$/.test(t.text));
  tokens.forEach((tok, i) => {
    const b = Buffer.from(tok.text, 'latin1');
    const useDtw = typeof tok.t_dtw === 'number' && tok.t_dtw >= 0;
    const start = useDtw ? tok.t_dtw! / 100 : (tok.offsets?.from ?? seg.offsets.from) / 1000;
    const nextTok = tokens[i + 1];
    const nextStart = nextTok
      ? typeof nextTok.t_dtw === 'number' && nextTok.t_dtw >= 0
        ? nextTok.t_dtw / 100
        : (nextTok.offsets?.from ?? seg.offsets.to) / 1000
      : (tok.offsets?.to ?? seg.offsets.to) / 1000;
    const end = Math.max(start + 0.05, Math.min(nextStart, start + 1.5));
    for (const byte of b) {
      bytes.push(byte);
      times.push({ start, end });
    }
  });
  const chars: RecognisedChar[] = [];
  let i = 0;
  while (i < bytes.length) {
    const lead = bytes[i]!;
    const len = lead < 0x80 ? 1 : lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    const slice = Buffer.from(bytes.slice(i, i + len));
    const text = slice.toString('utf8');
    if (!text.includes('�')) chars.push({ text, start: times[i]!.start, end: times[i + len - 1]?.end ?? times[i]!.end });
    i += len;
  }
  // characters inside one token share its span: split it evenly
  const out: RecognisedChar[] = [];
  let k = 0;
  while (k < chars.length) {
    let j = k;
    while (j + 1 < chars.length && chars[j + 1]!.start === chars[k]!.start) j++;
    const n = j - k + 1;
    const s = chars[k]!.start;
    const e = chars[j]!.end;
    for (let q = 0; q < n; q++) out.push({ text: chars[k + q]!.text, start: s + ((e - s) * q) / n, end: s + ((e - s) * (q + 1)) / n });
    k = j + 1;
  }
  const segEnd = seg.offsets.to / 1000;
  const last = out[out.length - 1];
  if (last && last.end - last.start < 0.25) last.end = Math.max(last.end, Math.min(segEnd, last.start + 0.8), last.start + 0.25);
  return { start: seg.offsets.from / 1000, end: segEnd, chars: dropLoops(out.filter((c) => c.text.trim().length)) };
}

/** The tiny model sometimes gets stuck repeating one character; keep at most two in a row
 *  and drop a segment that is mostly repetition. */
function dropLoops(chars: RecognisedChar[]): RecognisedChar[] {
  const out: RecognisedChar[] = [];
  let run = 0;
  for (const c of chars) {
    const prev = out[out.length - 1];
    run = prev && prev.text === c.text ? run + 1 : 0;
    if (run < 2) out.push(c);
  }
  const unique = new Set(chars.map((c) => c.text)).size;
  if (chars.length > 12 && unique / chars.length < 0.25) return [];
  return out;
}
