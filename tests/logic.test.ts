import { compareVersions } from '../src/shared/version';
import { parseChangelog } from '../src/shared/changelog';
import { frameAspect, pictureAspect, pictureRect, ratioLabel } from '../src/shared/frame';
import { readFileSync } from 'node:fs';
import { activeTempo, beatGrid } from '../src/shared/tempo';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MixedFFT, hann, stft, istft, onsetEnvelope, estimateTempo, trackBeats } from '../src/main/analysis/dsp';
import { parseLyricsFile, tokenise, toLrc, lineText } from '../src/shared/lyrics';
import { alignLyrics, needleman } from '../src/shared/align';
import { planLines } from '../src/shared/render';
import { BUILT_IN_STYLES, emptyProject, safeFileName, upgradeStyle, withCurrentName } from '../src/shared/defaults';
import { activeRanges, drawLogo } from '../src/shared/render';
import { entryWindow, formatClock, overlappingEntries, parseClock, upgradeLogo } from '../src/shared/logo';

function naiveDft(re: number[], im: number[], inverse: boolean): [number[], number[]] {
  const n = re.length;
  const or: number[] = [];
  const oi: number[] = [];
  const s = inverse ? 1 : -1;
  for (let k = 0; k < n; k++) {
    let a = 0;
    let b = 0;
    for (let t = 0; t < n; t++) {
      const ang = (s * 2 * Math.PI * k * t) / n;
      a += re[t]! * Math.cos(ang) - im[t]! * Math.sin(ang);
      b += re[t]! * Math.sin(ang) + im[t]! * Math.cos(ang);
    }
    or.push(a);
    oi.push(b);
  }
  return [or, oi];
}

for (const n of [16, 48, 96]) {
  for (const inverse of [false, true]) {
    test(`MixedFFT n=${n} ${inverse ? 'inverse' : 'forward'} matches the naive DFT`, () => {
      const re = Array.from({ length: n }, () => Math.random() - 0.5);
      const im = Array.from({ length: n }, () => Math.random() - 0.5);
      const inp = new Float64Array(2 * n);
      re.forEach((v, i) => {
        inp[2 * i] = v;
        inp[2 * i + 1] = im[i]!;
      });
      const out = new Float64Array(2 * n);
      new MixedFFT(n).transform(inp, out, inverse);
      const [er, ei] = naiveDft(re, im, inverse);
      for (let k = 0; k < n; k++) {
        assert.ok(Math.abs(out[2 * k]! - er[k]!) < 1e-9, `re ${k}`);
        assert.ok(Math.abs(out[2 * k + 1]! - ei[k]!) < 1e-9, `im ${k}`);
      }
    });
  }
}

test('STFT then iSTFT reconstructs the signal (n_fft 6144, all bins)', () => {
  const nfft = 6144;
  const hop = 1024;
  const len = hop * 31;
  const x = new Float32Array(len).map((_, i) => Math.sin(i * 0.01) * 0.5 + Math.sin(i * 0.37) * 0.2);
  const fft = new MixedFFT(nfft);
  const win = hann(nfft);
  const bins = nfft / 2 + 1;
  const s = stft(x, nfft, hop, bins, fft, win);
  assert.equal(s.frames, 32);
  const y = istft(s.re, s.im, bins, s.frames, nfft, hop, fft, win, len);
  let err = 0;
  for (let i = 0; i < len; i++) err = Math.max(err, Math.abs(y[i]! - x[i]!));
  assert.ok(err < 1e-4, 'max error ' + err);
});

test('tempo of a 120 BPM click track', () => {
  const rate = 22050;
  const secs = 20;
  const x = new Float32Array(rate * secs);
  for (let b = 0; b < secs * 2; b++) {
    const at = Math.round(b * 0.5 * rate);
    for (let i = 0; i < 400; i++) x[at + i] = Math.sin(i * 0.9) * Math.exp(-i / 80);
  }
  const { env, fps } = onsetEnvelope(x, rate);
  const bpm = estimateTempo(env, fps);
  assert.ok(Math.abs(bpm - 120) < 2, 'bpm ' + bpm);
  const beats = trackBeats(env, fps, bpm);
  assert.ok(beats.length > 30, 'beats ' + beats.length);
  const gaps = beats.slice(1).map((b, i) => b - beats[i]!);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  assert.ok(Math.abs(mean - 0.5) < 0.02, 'mean gap ' + mean);
});

test('tokenise splits CJK per character and Latin per word', () => {
  assert.deepEqual(tokenise('除非 將畢生所信'), ['除', '非 ', '將', '畢', '生', '所', '信']);
  assert.deepEqual(tokenise('Let it go, let it go!'), ['Let ', 'it ', 'go, ', 'let ', 'it ', 'go!']);
  assert.deepEqual(tokenise('我愛 you'), ['我', '愛 ', 'you']);
});

test('LRC with word tags parses into word timings', () => {
  const lrc = '[ti:Test]\n[00:10.00]<00:10.00>除<00:10.50>非 <00:11.00>將<00:11.40>畢<00:12.00>\n[00:13.00]下一句\n';
  const p = parseLyricsFile('a.lrc', lrc);
  assert.equal(p.timed, 'word');
  assert.equal(p.lines.length, 2);
  assert.equal(lineText(p.lines[0]!), '除非 將畢');
  assert.equal(p.lines[0]!.words[1]!.start, 10.5);
  assert.ok(toLrc(p.lines).includes('<00:10.50>非'));
});

test('SRT and ASS karaoke parse', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello world\n\n2\n00:00:04,000 --> 00:00:05,500\n第二句\n';
  const s = parseLyricsFile('a.srt', srt);
  assert.equal(s.lines.length, 2);
  assert.equal(s.lines[1]!.words[0]!.start, 4);
  const ass = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,{\\k50}我{\\k50}們{\\k100}走\n';
  const a = parseLyricsFile('a.ass', ass);
  assert.equal(a.timed, 'word');
  assert.equal(a.lines[0]!.words.length, 3);
  assert.equal(a.lines[0]!.words[2]!.start, 3);
});

test('alignment copies timings from recognised characters', () => {
  const lines = parseLyricsFile('a.txt', '除非將畢生所信\n也推翻').lines;
  const heard = '除非将毕生所信也推翻'.split('').map((ch, i) => ({ text: ch, start: 5 + i * 0.5, end: 5.4 + i * 0.5 }));
  // a tiny simplified/traditional normaliser for the test
  const map: Record<string, string> = { 將: '将', 畢: '毕' };
  const norm = (s: string): string => s.split('').map((c) => map[c] ?? c).join('');
  const { lines: out, stats } = alignLyrics(lines, heard, norm, { keepLineTimes: false, duration: 30 });
  assert.equal(stats.matched, 10);
  assert.equal(out[0]!.words[0]!.start, 5);
  assert.equal(out[1]!.words[2]!.start, 9.5);
});

test('alignment fills unmatched words between anchors', () => {
  const lines = parseLyricsFile('a.txt', '一二三四五').lines;
  const heard = [
    { text: '一', start: 1, end: 1.5 },
    { text: '五', start: 3, end: 3.5 }
  ];
  const { lines: out } = alignLyrics(lines, heard, (s) => s, { keepLineTimes: false, duration: 10 });
  const w = out[0]!.words;
  assert.equal(w[0]!.start, 1);
  assert.ok(w[2]!.start > 1.4 && w[2]!.start < 3);
  for (let i = 1; i < w.length; i++) assert.ok(w[i]!.start >= w[i - 1]!.start);
});

test('needleman pairs identical sequences fully', () => {
  assert.equal(needleman(['a', 'b', 'c'], ['a', 'b', 'c']).length, 3);
});

test('planLines alternates slots and adds a countdown to the first line', () => {
  const lines = parseLyricsFile('a.lrc', '[00:10.00]第一句\n[00:12.00]第二句\n[00:14.00]第三句\n[00:16.00]第四句\n[00:30.00]新段落\n').lines;
  const plan = planLines(lines, BUILT_IN_STYLES.find((s) => s.id === 'builtin-fitto')!, { bpm: 120, beats: Array.from({ length: 80 }, (_, i) => i * 0.5) });
  assert.deepEqual(plan.lines.map((p) => p.slot), [0, 1, 0, 1, 0]);
  const first = plan.lines[0]!;
  assert.ok(first.countdown);
  assert.equal(first.countdown!.vanish.length, 4);
  assert.equal(first.countdown!.vanish[0], 10); // leftmost dot goes on the line start
  assert.equal(first.countdown!.vanish[3], 8.5); // rightmost goes first
  assert.ok(plan.lines[4]!.countdown, 'new verse after a long gap gets a countdown');
  assert.equal(plan.lines[1]!.showFrom, first.showFrom, 'second line appears with the first');
});

test('compareVersions orders release tags', () => {
  assert.equal(compareVersions('v0.0.2', '0.0.1'), 1);
  assert.equal(compareVersions('0.1.0', '0.0.9'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.0.1', 'v0.0.10'), -1);
});

test('manual tempo builds a beat grid through the first beat', () => {
  const g = beatGrid(120, 1.25, 4);
  assert.deepEqual(g, [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75]);
  const p = { tempo: { bpm: 99, beats: [1] }, tempoMode: 'manual' as const, manualTempo: { bpm: 60, firstBeat: 0.5 }, duration: 3 };
  assert.equal(activeTempo(p)!.bpm, 60);
  assert.deepEqual(activeTempo(p)!.beats.slice(0, 3), [0.5, 1.5, 2.5]);
  assert.equal(activeTempo({ ...p, tempoMode: 'detected' })!.bpm, 99);
});

test('new projects start with the Default style', () => {
  assert.equal(emptyProject('Test').style.name, 'Default');
  assert.equal(emptyProject('Test').style.lyrics.fontFamily, 'Noto Sans HK');
});

test('older built-in style names are brought up to date', () => {
  const old = { ...BUILT_IN_STYLES.find((s) => s.id === 'builtin-fitto')!, name: 'FITTO classic' };
  assert.equal(withCurrentName(old).name, 'FITTO Karaoke Style');
  assert.equal(withCurrentName({ ...old, id: 'mine', name: 'My look' }).name, 'My look');
  assert.equal(safeFileName('A/B: C?'), 'A B C');
});

test('the changelog has an entry for the current version', () => {
  const log = parseChangelog(readFileSync('CHANGELOG.md', 'utf8'));
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version as string;
  const entry = log.find((e) => e.version === version);
  assert.ok(entry, `CHANGELOG.md needs a "## ${version} (date)" section`);
  assert.ok(entry!.items.length > 0);
});

test('frame shapes and the detected picture', () => {
  const background = { color: '#000000', imagePath: null, width: 1920, height: 1080, fps: 25 };
  const video = { path: 'a.mkv', proxyPath: null, width: 1920, height: 1080, fps: 25, duration: 10, hasAudio: true, picture: { x: 0, y: 132, w: 1920, h: 816 } };
  assert.equal(ratioLabel(frameAspect({ video, background, frame: 'original' })), '16:9');
  assert.equal(frameAspect({ video, background, frame: '4:3' }), 4 / 3);
  assert.equal(ratioLabel(pictureAspect({ video, background })!), '2.35:1');
  assert.deepEqual(pictureRect({ video, background, frame: 'original' }), { x: 0, y: 0, w: 1920, h: 1080 });
  assert.deepEqual(pictureRect({ video, background, frame: '16:9' }), video.picture);
  // anamorphic DVD: 720x480 shown as 16:9
  assert.equal(ratioLabel(frameAspect({ video: { ...video, width: 720, height: 480, displayAspect: 16 / 9, picture: null }, background })), '16:9');
  assert.equal(ratioLabel(1.5), '3:2');
  assert.equal(ratioLabel(2.1), '2.10:1');
});

test('logo entries: older styles, typed times and overlaps', () => {
  const fitto = BUILT_IN_STYLES.find((s) => s.id === 'builtin-fitto')!.logo;
  // a style saved before entries: one start time, a hold, and either an exit or "stay"
  const { entries: _e, ...rest } = fitto;
  const old = upgradeLogo({ ...rest, start: 2, hold: 3, exit: 'zoom' } as never);
  assert.equal(old.entries.length, 1);
  assert.equal(old.entries[0].in, 2);
  assert.equal(old.entries[0].out, 2 + 5.4 + 3);
  assert.equal(old.exit, 'zoom');
  assert.ok(!('start' in old) && !('hold' in old));
  const stays = upgradeLogo({ ...rest, start: 1, hold: 3, exit: 'stay' } as never);
  assert.equal(stays.entries[0].out, null);
  assert.equal(stays.exit, 'fade');
  assert.equal(entryWindow(stays, stays.entries[0])[1], Infinity);
  // current styles pass through untouched
  assert.deepEqual(upgradeLogo(fitto), fitto);
  assert.deepEqual(upgradeStyle(BUILT_IN_STYLES[0]).logo.entries, BUILT_IN_STYLES[0].logo.entries);

  assert.equal(parseClock('83.4'), 83.4);
  assert.equal(parseClock('1:23.4'), 83.4);
  assert.equal(parseClock('01:02:03'), 3723);
  assert.equal(parseClock('1,5'), 1.5);
  assert.equal(parseClock('abc'), undefined);
  assert.equal(parseClock('1:2:3:4'), undefined);
  assert.equal(formatClock(83.4), '01:23.40');
  assert.equal(formatClock(3723), '1:02:03.00');
  assert.equal(parseClock(formatClock(59.999)), 60);

  const logo = { ...fitto, enabled: true, exit: 'fade' as const, exitDuration: 1, entries: [
    { id: 'a', in: 1, out: 10 },
    { id: 'b', in: 30, out: 40 },
    { id: 'c', in: 40.5, out: null }
  ] };
  assert.deepEqual(overlappingEntries(logo), [3]);
  const plan = { lines: [] } as never;
  assert.deepEqual(activeRanges(plan, logo, true, 100), [[1, 11.05], [30, 41.05], [40.5, 100]]);
  // drawing: shown inside an entry, hidden between entries
  let draws = 0;
  const ctx = { save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage() { draws++; }, globalAlpha: 1, filter: 'none' } as never;
  const img = { width: 100, height: 100, source: {} as never };
  assert.equal(drawLogo(ctx, logo, img, 1920, 1080, 5), true);
  assert.equal(drawLogo(ctx, logo, img, 1920, 1080, 20), false);
  assert.equal(drawLogo(ctx, logo, img, 1920, 1080, 35), true);
  assert.equal(draws, 2);
});
