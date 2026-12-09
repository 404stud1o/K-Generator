import type { Line, RecognisedChar, Word } from './types';
import { isCjk, lineEnd, lineStart, makeLine } from './lyrics';
import { newId } from './defaults';

// Aligns imported lyrics to what Whisper heard. Both sides are reduced to a
// stream of comparable characters, a global Needleman–Wunsch alignment pairs
// them up, matched characters donate their timestamps to the lyric units, and
// units with no match are spread between their timed neighbours.

export type Normaliser = (s: string) => string;

const STRIP = /[\s\p{P}\p{S}]/gu;

function comparable(s: string, norm: Normaliser): string[] {
  return Array.from(norm(s).toLowerCase().replace(STRIP, ''));
}

interface LyricChar {
  unit: number; // index into the flat unit list
  ch: string;
}

interface Anchor {
  start: number;
  end: number;
}

export interface AlignStats {
  matched: number;
  total: number;
}

export function alignLyrics(
  lines: Line[],
  heard: RecognisedChar[],
  norm: Normaliser,
  opts: { keepLineTimes: boolean; duration: number }
): { lines: Line[]; stats: AlignStats } {
  const units: { line: number; word: Word }[] = [];
  lines.forEach((l, li) => l.words.forEach((w) => units.push({ line: li, word: w })));

  const lyricChars: LyricChar[] = [];
  units.forEach((u, ui) => comparable(u.word.text, norm).forEach((ch) => lyricChars.push({ unit: ui, ch })));
  const heardChars: RecognisedChar[] = [];
  for (const h of heard) {
    const chars = comparable(h.text, norm);
    chars.forEach((ch, i) => {
      const d = (h.end - h.start) / chars.length;
      heardChars.push({ text: ch, start: h.start + i * d, end: h.start + (i + 1) * d });
    });
  }

  const pairs = needleman(lyricChars.map((c) => c.ch), heardChars.map((c) => c.text));
  const anchors: (Anchor | null)[] = units.map(() => null);
  let matched = 0;
  for (const [a, b] of pairs) {
    const lc = lyricChars[a]!;
    const hc = heardChars[b]!;
    if (lc.ch !== hc.text) continue;
    matched++;
    const cur = anchors[lc.unit];
    anchors[lc.unit] = cur ? { start: Math.min(cur.start, hc.start), end: Math.max(cur.end, hc.end) } : { start: hc.start, end: hc.end };
  }

  // Imported line times (LRC/SRT) are trusted: anchors that fall outside their line are dropped.
  if (opts.keepLineTimes) {
    units.forEach((u, ui) => {
      const a = anchors[ui];
      const l = lines[u.line]!;
      if (a && (a.start < lineStart(l) - 0.6 || a.start > lineEnd(l) + 0.6)) anchors[ui] = null;
    });
  }

  fillGaps(units.map((u) => u.word), anchors, lines, units.map((u) => u.line), opts);

  const out: Line[] = lines.map((l) => ({ id: l.id, words: [] as Word[] }));
  units.forEach((u, ui) => {
    const a = anchors[ui]!;
    out[u.line]!.words.push({ ...u.word, start: a.start, end: a.end });
  });
  return { lines: out.filter((l) => l.words.length), stats: { matched, total: lyricChars.length } };
}

function fillGaps(
  words: Word[],
  anchors: (Anchor | null)[],
  lines: Line[],
  lineOf: number[],
  opts: { keepLineTimes: boolean; duration: number }
): void {
  const n = words.length;
  // Enforce order: an anchor that starts before the previous anchor is discarded.
  let last = -Infinity;
  for (let i = 0; i < n; i++) {
    const a = anchors[i];
    if (!a) continue;
    if (a.start < last) anchors[i] = null;
    else last = a.start;
  }
  const weight = (w: Word): number => {
    const core = w.text.replace(STRIP, '');
    if (!core) return 0.3;
    return isCjk(core[0]!) ? 1 : Math.max(1, core.length * 0.45);
  };
  let i = 0;
  while (i < n) {
    if (anchors[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && !anchors[j]) j++;
    const prev = i > 0 ? anchors[i - 1]! : null;
    const next = j < n ? anchors[j]! : null;
    let from: number;
    let to: number;
    if (opts.keepLineTimes) {
      const l0 = lines[lineOf[i]!]!;
      const l1 = lines[lineOf[j - 1]!]!;
      from = Math.max(prev ? prev.end : 0, lineStart(l0));
      to = Math.min(next ? next.start : opts.duration, lineEnd(l1));
      if (to <= from) to = from + 0.25 * (j - i);
    } else {
      from = prev ? prev.end : next ? Math.max(0, next.start - 0.4 * (j - i)) : 0;
      to = next ? next.start : from + 0.4 * (j - i);
      // a long hole (instrumental break) should not stretch words across it
      const maxSpan = 0.6 * (j - i) + 0.5;
      if (to - from > maxSpan) {
        if (prev && !next) to = from + maxSpan;
        else if (next && lineOf[j] !== lineOf[i]) to = from + maxSpan;
        else from = to - maxSpan;
      }
    }
    const ws = words.slice(i, j);
    const total = ws.reduce((s, w) => s + weight(w), 0) || 1;
    let t = from;
    ws.forEach((w, k) => {
      const d = ((to - from) * weight(w)) / total;
      anchors[i + k] = { start: t, end: t + d };
      t += d;
    });
    i = j;
  }
  // close small gaps inside a line so the wipe flows, keep line breaks intact
  for (let k = 0; k < n - 1; k++) {
    const a = anchors[k]!;
    const b = anchors[k + 1]!;
    if (lineOf[k] === lineOf[k + 1] && b.start - a.end < 0.35) a.end = Math.max(a.start + 0.04, b.start);
    if (a.end > b.start) a.end = Math.max(a.start + 0.04, b.start);
  }
}

/** Global alignment returning matched/mismatched index pairs. Memory is O(n·m) bytes. */
export function needleman(a: string[], b: string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return [];
  const MATCH = 3;
  const MISMATCH = -1;
  const GAP = -1;
  const W = m + 1;
  const score = new Int32Array((n + 1) * W);
  const dir = new Uint8Array((n + 1) * W); // 0 diag, 1 up (gap in b), 2 left (gap in a)
  for (let i = 1; i <= n; i++) {
    score[i * W] = i * GAP;
    dir[i * W] = 1;
  }
  for (let j = 1; j <= m; j++) {
    score[j] = j * GAP;
    dir[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    const ai = a[i - 1];
    for (let j = 1; j <= m; j++) {
      const d = score[(i - 1) * W + j - 1]! + (ai === b[j - 1] ? MATCH : MISMATCH);
      const u = score[(i - 1) * W + j]! + GAP;
      const l = score[i * W + j - 1]! + GAP;
      let best = d;
      let k = 0;
      if (u > best) {
        best = u;
        k = 1;
      }
      if (l > best) {
        best = l;
        k = 2;
      }
      score[i * W + j] = best;
      dir[i * W + j] = k;
    }
  }
  const pairs: [number, number][] = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const k = dir[i * W + j];
    if (k === 0) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (k === 1) i--;
    else j--;
  }
  return pairs.reverse();
}

const BREAK = /[，,。.！!？?；;、]/u;
const MAX_UNITS = 14;

/** Splits a recognised segment into singable lines: at punctuation, then at the
 *  longest pause when a piece is still too long for one karaoke line. */
function splitSegment(chars: RecognisedChar[]): RecognisedChar[][] {
  const pieces: RecognisedChar[][] = [];
  let cur: RecognisedChar[] = [];
  for (const c of chars) {
    if (BREAK.test(c.text)) {
      if (cur.length) pieces.push(cur);
      cur = [];
    } else cur.push(c);
  }
  if (cur.length) pieces.push(cur);
  const out: RecognisedChar[][] = [];
  const split = (p: RecognisedChar[]): void => {
    if (p.length <= MAX_UNITS) {
      out.push(p);
      return;
    }
    let best = Math.floor(p.length / 2);
    let gap = -1;
    for (let i = Math.floor(p.length * 0.3); i < Math.ceil(p.length * 0.7); i++) {
      const g = p[i]!.start - p[i - 1]!.end;
      if (g > gap) {
        gap = g;
        best = i;
      }
    }
    split(p.slice(0, best));
    split(p.slice(best));
  };
  pieces.forEach(split);
  return out;
}

/** Turns Whisper output into lyric lines when no lyrics were imported. */
export function linesFromHeard(segments: { chars: RecognisedChar[] }[], norm: Normaliser): Line[] {
  const lines: Line[] = [];
  for (const seg of segments.flatMap((s) => splitSegment(s.chars).map((chars) => ({ chars })))) {
    const text = norm(seg.chars.map((c) => c.text).join('')).trim();
    if (!text) continue;
    const start = seg.chars[0]!.start;
    const end = seg.chars[seg.chars.length - 1]!.end;
    const line = makeLine(text, start, end);
    // take per-character times where the counts agree (common for CJK)
    const cjkChars = seg.chars.filter((c) => c.text.trim());
    if (cjkChars.length === line.words.length) {
      line.words.forEach((w, i) => {
        w.start = cjkChars[i]!.start;
        w.end = cjkChars[i]!.end;
      });
    }
    lines.push({ id: newId('l'), words: line.words });
  }
  return lines;
}
