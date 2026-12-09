import type { Line, Word } from './types';
import { newId } from './defaults';

// ---------- tokenising ----------

const CJK = /[぀-ヿ㄀-ㄯ㐀-䶿一-鿿豈-﫿가-힯\u{20000}-\u{2fa1f}]/u;
const SPACE = /\s/u;
const PUNCT = /[\p{P}\p{S}]/u;

export function isCjk(ch: string): boolean {
  return CJK.test(ch);
}

/** Splits a lyric line into singable units: one unit per CJK character, one per Latin word.
 *  A space that follows a unit stays on that unit so the line reads the same when joined. */
export function tokenise(text: string): string[] {
  const units: string[] = [];
  let cur = '';
  const flush = (): void => {
    if (cur) {
      units.push(cur);
      cur = '';
    }
  };
  for (const ch of text.replace(/\s+/gu, ' ').trim()) {
    if (SPACE.test(ch)) {
      flush();
      if (units.length && !units[units.length - 1]!.endsWith(' ')) units[units.length - 1] += ' ';
      continue;
    }
    if (isCjk(ch)) {
      flush();
      units.push(ch);
      continue;
    }
    if (PUNCT.test(ch) && cur === '' && units.length && !units[units.length - 1]!.endsWith(' ')) {
      units[units.length - 1] += ch; // closing punctuation stays with the unit before it
      continue;
    }
    cur += ch;
  }
  flush();
  if (units.length) units[units.length - 1] = units[units.length - 1]!.trimEnd();
  return units;
}

export function lineText(line: Line): string {
  return line.words.map((w) => w.text).join('');
}

export function lineStart(line: Line): number {
  return line.words.length ? line.words[0]!.start : 0;
}

export function lineEnd(line: Line): number {
  return line.words.length ? line.words[line.words.length - 1]!.end : 0;
}

function unitWeight(unit: string): number {
  const core = unit.replace(/[\s\p{P}\p{S}]/gu, '');
  if (!core) return 0.3;
  if (isCjk(core[0]!)) return 1;
  return Math.max(1, core.length * 0.45);
}

/** Builds a line whose words share [start, end] in proportion to how long each takes to sing. */
export function makeLine(text: string, start: number, end: number): Line {
  const units = tokenise(text);
  const weights = units.map(unitWeight);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const span = Math.max(0.1, end - start);
  let t = start;
  const words: Word[] = units.map((u, i) => {
    const d = (span * weights[i]!) / total;
    const w: Word = { id: newId('w'), text: u, start: t, end: t + d };
    t += d;
    return w;
  });
  return { id: newId('l'), words };
}

/** Re-times the words of a line evenly between new start and end, keeping text. */
export function retimeLine(line: Line, start: number, end: number): Line {
  const fresh = makeLine(lineText(line), start, end);
  return { id: line.id, words: fresh.words.map((w, i) => ({ ...w, id: line.words[i]?.id ?? w.id })) };
}

// ---------- parsing ----------

export interface ParsedLyrics {
  lines: Line[];
  timed: 'none' | 'line' | 'word';
  title?: string;
  artist?: string;
}

const LRC_TIME = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
const LRC_WORD = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g;

function lrcSeconds(min: string, sec: string): number {
  return Number(min) * 60 + Number(sec.replace(':', '.'));
}

function parseTxt(text: string): ParsedLyrics {
  const rows = text.split(/\r?\n/).map((r) => r.trim()).filter((r) => r.length > 0);
  // Untimed: give each line a placeholder 3 s slot so it can be seen and timed later.
  const lines = rows.map((r, i) => makeLine(r, i * 3, i * 3 + 2.6));
  return { lines, timed: 'none' };
}

function parseLrc(text: string): ParsedLyrics {
  let offset = 0;
  let title: string | undefined;
  let artist: string | undefined;
  const entries: { t: number; text: string; words: { t: number; text: string }[] | null }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const meta = /^\[(ti|ar|offset):(.*)\]$/i.exec(raw.trim());
    if (meta) {
      const key = meta[1]!.toLowerCase();
      if (key === 'offset') offset = Number(meta[2]) / 1000 || 0;
      if (key === 'ti') title = meta[2]!.trim();
      if (key === 'ar') artist = meta[2]!.trim();
      continue;
    }
    const times: number[] = [];
    let m: RegExpExecArray | null;
    LRC_TIME.lastIndex = 0;
    while ((m = LRC_TIME.exec(raw))) times.push(lrcSeconds(m[1]!, m[2]!));
    if (!times.length) continue;
    const body = raw.replace(LRC_TIME, '');
    let words: { t: number; text: string }[] | null = null;
    if (LRC_WORD.test(body)) {
      words = [];
      const parts = body.split(/(<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>)/);
      let cur = times[0]!;
      for (const part of parts) {
        const wm = /^<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>$/.exec(part);
        if (wm) cur = lrcSeconds(wm[1]!, wm[2]!);
        else if (part.length) words.push({ t: cur, text: part });
      }
    }
    const plain = body.replace(LRC_WORD, '').trim();
    for (const t of times) entries.push({ t: t - offset, text: plain, words: words && times.length === 1 ? words : null });
  }
  entries.sort((a, b) => a.t - b.t);
  const lines: Line[] = [];
  let wordTimed = false;
  entries.forEach((e, i) => {
    if (!e.text) return; // blank timestamp lines mark the end of the previous line
    const next = entries[i + 1];
    const end = next ? Math.min(next.t - 0.05, e.t + 10) : e.t + 4;
    if (e.words && e.words.length) {
      wordTimed = true;
      const words: Word[] = [];
      e.words.forEach((w, wi) => {
        const wEnd = e.words![wi + 1]?.t ?? end;
        const units = tokenise(w.text);
        const step = (wEnd - w.t) / Math.max(1, units.length);
        units.forEach((u, ui) => {
          words.push({ id: newId('w'), text: u, start: w.t + ui * step, end: w.t + (ui + 1) * step });
        });
        // keep the space between LRC word groups
        if (/\s$/.test(w.text) && words.length && !words[words.length - 1]!.text.endsWith(' ')) words[words.length - 1]!.text += ' ';
      });
      if (words.length) words[words.length - 1]!.text = words[words.length - 1]!.text.trimEnd();
      lines.push({ id: newId('l'), words });
    } else {
      lines.push(makeLine(e.text, e.t, Math.max(e.t + 0.5, end)));
    }
  });
  return { lines, timed: wordTimed ? 'word' : 'line', title, artist };
}

function cueSeconds(s: string): number {
  const m = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/.exec(s.trim());
  if (!m) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]!.padEnd(3, '0')) / 1000;
}

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').trim();
}

function parseCues(text: string): ParsedLyrics {
  const lines: Line[] = [];
  const blocks = text.replace(/\r/g, '').split(/\n{2,}/);
  for (const block of blocks) {
    const rows = block.split('\n');
    const ti = rows.findIndex((r) => r.includes('-->'));
    if (ti < 0) continue;
    const [a, b] = rows[ti]!.split('-->');
    const start = cueSeconds(a!);
    const end = cueSeconds(b!.trim().split(/\s+/)[0]!);
    const texts = rows.slice(ti + 1).map(stripTags).filter(Boolean);
    if (!texts.length) continue;
    // a two-row cue becomes two lyric lines sharing the cue time by length
    const total = texts.reduce((n, t) => n + t.length, 0) || 1;
    let t = start;
    for (const row of texts) {
      const d = ((end - start) * row.length) / total;
      lines.push(makeLine(row, t, t + d));
      t += d;
    }
  }
  return { lines, timed: 'line' };
}

function parseAss(text: string): ParsedLyrics {
  const lines: Line[] = [];
  let format: string[] = [];
  let wordTimed = false;
  for (const raw of text.split(/\r?\n/)) {
    if (/^Format:/i.test(raw) && raw.toLowerCase().includes('start')) {
      format = raw.slice(7).split(',').map((s) => s.trim().toLowerCase());
      continue;
    }
    if (!/^Dialogue:/i.test(raw) || !format.length) continue;
    const fields = raw.slice(9).split(',');
    const textIdx = format.indexOf('text');
    const startIdx = format.indexOf('start');
    const endIdx = format.indexOf('end');
    const body = fields.slice(textIdx).join(',');
    const start = cueSeconds(fields[startIdx]!.trim() + '0');
    const end = cueSeconds(fields[endIdx]!.trim() + '0');
    const kParts = body.split(/(\{[^}]*\})/);
    const words: Word[] = [];
    let t = start;
    let pendingDur = 0;
    let sawK = false;
    for (const part of kParts) {
      if (part.startsWith('{')) {
        const k = /\\k[fo]?(\d+)/i.exec(part);
        if (k) {
          pendingDur = Number(k[1]) / 100;
          sawK = true;
        }
        continue;
      }
      const txt = part.replace(/\\[Nn]/g, ' ');
      if (!txt) continue;
      const units = tokenise(txt);
      const step = pendingDur / Math.max(1, units.length);
      units.forEach((u) => {
        words.push({ id: newId('w'), text: u, start: t, end: t + step });
        t += step;
      });
      if (/\s$/.test(txt) && words.length && !words[words.length - 1]!.text.endsWith(' ')) words[words.length - 1]!.text += ' ';
      pendingDur = 0;
    }
    if (sawK && words.length) {
      wordTimed = true;
      words[words.length - 1]!.text = words[words.length - 1]!.text.trimEnd();
      lines.push({ id: newId('l'), words });
    } else {
      const plain = stripTags(body.replace(/\\[Nn]/g, ' '));
      if (plain) lines.push(makeLine(plain, start, end));
    }
  }
  lines.sort((a, b) => lineStart(a) - lineStart(b));
  return { lines, timed: wordTimed ? 'word' : 'line' };
}

export function parseLyricsFile(fileName: string, text: string): ParsedLyrics {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const clean = text.replace(/^﻿/, '');
  if (ext === 'lrc' || /^\[\d{1,3}:\d{2}/m.test(clean)) return parseLrc(clean);
  if (ext === 'srt' || ext === 'vtt' || /-->/.test(clean)) return parseCues(clean);
  if (ext === 'ass' || ext === 'ssa' || /^\[Events\]/m.test(clean)) return parseAss(clean);
  return parseTxt(clean);
}

// ---------- writing ----------

function lrcStamp(t: number, bracket: '[' | '<'): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  const close = bracket === '[' ? ']' : '>';
  return `${bracket}${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}${close}`;
}

/** Enhanced LRC: line stamps plus a stamp before every word. */
export function toLrc(lines: Line[], title?: string): string {
  const out: string[] = [];
  if (title) out.push(`[ti:${title}]`);
  out.push('[re:The K·Generator by 404 Studio]');
  for (const line of lines) {
    const parts = line.words.map((w) => lrcStamp(w.start, '<') + w.text);
    out.push(lrcStamp(lineStart(line), '[') + parts.join('') + lrcStamp(lineEnd(line), '<'));
  }
  return out.join('\n') + '\n';
}

function srtStamp(t: number): string {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

export function toSrt(lines: Line[]): string {
  return lines
    .map((l, i) => `${i + 1}\n${srtStamp(lineStart(l))} --> ${srtStamp(lineEnd(l))}\n${lineText(l)}\n`)
    .join('\n');
}

/** Keeps words ordered, non-overlapping and at least 40 ms long. */
export function sanitiseLines(lines: Line[]): Line[] {
  const out = lines
    .filter((l) => l.words.length)
    .map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) }))
    .sort((a, b) => lineStart(a) - lineStart(b));
  for (const line of out) {
    for (let i = 0; i < line.words.length; i++) {
      const w = line.words[i]!;
      const prev = line.words[i - 1];
      if (prev && w.start < prev.end) w.start = prev.end;
      if (w.end < w.start + 0.04) w.end = w.start + 0.04;
    }
  }
  return out;
}
