import { useEffect, useMemo, useRef, useState } from 'react';
import type { Line, Word } from '@shared/types';
import { lineEnd, lineStart } from '@shared/lyrics';
import { activeTempo } from '@shared/tempo';
import { useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { fmtTime } from '../lib/api';
import { peaks, player } from '../lib/player';
import { Toggle, useRaf } from './controls';

const RULER = 22;
const LINEBAR = 16;
const WORDS = 40;
/** the waveform lane takes whatever height is left after the fixed lanes */
const MIN_WAVE = 24;
const BOTTOM_PAD = 10;
/** spare seconds past the end so the last words can be scrolled clear of the edge */
const TAIL = 4;

type Drag =
  | { kind: 'seek' }
  | { kind: 'start' | 'end' | 'move'; lineId: string; wordId: string; grab: number; orig: Word }
  | { kind: 'line'; lineId: string; grab: number; orig: Line };

const css = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888888';

export function Timeline() {
  const t = useT();
  const lines = useStore((s) => s.project.lyrics);
  const detected = useStore((s) => s.project.tempo);
  const tempoMode = useStore((s) => s.project.tempoMode);
  const manualTempo = useStore((s) => s.project.manualTempo);
  const duration = useStore((s) => s.project.duration);
  const tempo = useMemo(() => activeTempo({ tempo: detected, tempoMode, manualTempo, duration }), [detected, tempoMode, manualTempo, duration]);
  const tracks = useStore((s) => s.project.tracks);
  const selWord = useStore((s) => s.selectedWord);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [pps, setPps] = useState(80); // pixels per second
  const scroll = useRef(0); // seconds at left edge
  const [width, setWidth] = useState(800);
  const [height, setHeight] = useState(144);
  const bar = useRef<HTMLDivElement>(null);
  const syncing = useRef(false);
  const WAVE = Math.max(MIN_WAVE, height - RULER - LINEBAR - WORDS - BOTTOM_PAD);
  const HEIGHT = height;
  const [snap, setSnap] = useState(true);
  const [tap, setTap] = useState(false);
  const drag = useRef<Drag | null>(null);
  const hover = useRef<string>('');
  const [, force] = useState(0);

  const waveTrack = tracks.find((tr) => tr.kind === 'vocals') ?? tracks.find((tr) => tr.kind === 'video') ?? tracks[0];
  const [buf, setBuf] = useState<AudioBuffer | null>(null);
  useEffect(() => {
    let alive = true;
    setBuf(null);
    if (waveTrack?.previewPath) void player.ensure(waveTrack.previewPath).then((b) => alive && setBuf(b));
    return () => {
      alive = false;
    };
  }, [waveTrack?.previewPath]);
  const env = useMemo(() => (buf ? peaks(buf, 200) : null), [buf]);

  const flat = useMemo(() => lines.flatMap((l) => l.words.map((w, i) => ({ line: l, word: w, index: i }))), [lines]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      setHeight(Math.max(RULER + MIN_WAVE + LINEBAR + WORDS + BOTTOM_PAD, el.clientHeight));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const span = Math.max(duration, ...lines.map(lineEnd), 0) + TAIL;
  // read through a ref: listeners set up in effects outlive the render they were made in
  const live = useRef({ span, width, pps });
  live.current = { span, width, pps };
  const clampScroll = (v: number, at?: number): number => {
    const L = live.current;
    return Math.max(0, Math.min(v, Math.max(0, L.span - L.width / (at ?? L.pps))));
  };
  const x = (time: number): number => (time - scroll.current) * pps;
  const time = (px: number): number => px / pps + scroll.current;

  // ---------- drawing ----------
  useRaf(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(width * dpr) || c.height !== Math.round(HEIGHT * dpr)) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(HEIGHT * dpr);
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, HEIGHT);
    const now = player.now();
    // follow the playhead while playing
    if (player.playing && !drag.current) {
      const px = x(now);
      if (px > width * 0.8 || px < 0) scroll.current = clampScroll(now - (width * 0.2) / pps);
    }
    // keep the scrollbar in step with wheel scrolling, zoom and playhead following
    const sb = bar.current;
    if (sb && !syncing.current) {
      const want = Math.round(scroll.current * pps);
      if (Math.abs(sb.scrollLeft - want) > 1) {
        const before = sb.scrollLeft;
        syncing.current = true;
        sb.scrollLeft = want;
        // no scroll event comes when the position did not actually move
        if (sb.scrollLeft === before) syncing.current = false;
      }
    }
    const col = { ink: css('--ink'), ink2: css('--ink-2'), ink3: css('--ink-3'), line: css('--line'), raised: css('--raised'), sung: css('--sung'), sungHi: css('--sung-hi'), cue: css('--cue'), panel: css('--panel') };

    // ruler
    g.fillStyle = col.panel;
    g.fillRect(0, 0, width, RULER);
    const stepChoices = [0.5, 1, 2, 5, 10, 15, 30, 60];
    const step = stepChoices.find((s) => s * pps >= 70) ?? 60;
    g.font = '11px Outfit, "Noto Sans HK", sans-serif';
    g.textBaseline = 'middle';
    for (let s = Math.floor(scroll.current / step) * step; x(s) < width; s += step) {
      const px = Math.round(x(s)) + 0.5;
      g.fillStyle = col.line;
      g.fillRect(px, RULER - 6, 1, 6);
      g.fillStyle = col.ink3;
      g.fillText(fmtTime(s, step < 1), px + 4, RULER / 2);
    }
    // beats
    if (tempo) {
      g.fillStyle = col.line;
      for (const b of tempo.beats) {
        const px = x(b);
        if (px < 0 || px > width) continue;
        g.fillRect(Math.round(px), RULER, 1, HEIGHT - RULER);
      }
    }
    // waveform
    const wy = RULER + WAVE / 2;
    if (env) {
      g.fillStyle = col.ink3;
      const per = 200;
      for (let px = 0; px < width; px++) {
        const a = Math.floor((time(px) - (waveTrack?.offset ?? 0)) * per);
        const b = Math.floor((time(px + 1) - (waveTrack?.offset ?? 0)) * per);
        let m = 0;
        for (let i = Math.max(0, a); i <= b && i < env.length; i++) m = Math.max(m, env[i]!);
        const h = Math.max(1, m * (WAVE - 8));
        g.fillRect(px, wy - h / 2, 1, h);
      }
    }
    // lines and words
    const ly = RULER + WAVE;
    const wyTop = ly + LINEBAR;
    for (const l of lines) {
      const a = x(lineStart(l));
      const b = x(lineEnd(l));
      if (b < 0 || a > width) continue;
      g.fillStyle = col.raised;
      roundRect(g, a, ly + 3, Math.max(2, b - a), LINEBAR - 6, 3);
      g.fill();
      for (const w of l.words) {
        const wa = x(w.start);
        const wb = x(w.end);
        if (wb < 0 || wa > width) continue;
        const ww = Math.max(2, wb - wa - 1);
        const isSel = w.id === selWord;
        g.fillStyle = isSel ? col.sung : col.raised;
        roundRect(g, wa, wyTop + 2, ww, WORDS - 6, 4);
        g.fill();
        // the word being sung fills like a karaoke wipe
        if (now > w.start && !isSel) {
          const f = Math.min(1, (now - w.start) / Math.max(0.01, w.end - w.start));
          g.save();
          g.beginPath();
          g.rect(wa, wyTop, ww * f, WORDS);
          g.clip();
          g.fillStyle = now >= w.end ? col.line : col.sung;
          roundRect(g, wa, wyTop + 2, ww, WORDS - 6, 4);
          g.fill();
          g.restore();
        }
        if (hover.current === w.id) {
          g.strokeStyle = col.sungHi;
          g.lineWidth = 1;
          roundRect(g, wa + 0.5, wyTop + 2.5, ww - 1, WORDS - 7, 4);
          g.stroke();
        }
        if (ww > 12) {
          g.save();
          g.beginPath();
          g.rect(wa + 2, wyTop, ww - 4, WORDS);
          g.clip();
          g.fillStyle = col.ink;
          g.font = '13px Outfit, "Noto Sans HK", sans-serif';
          g.fillText(w.text.trim(), wa + 5, wyTop + WORDS / 2 - 1);
          g.restore();
        }
      }
    }
    // playhead
    const ph = Math.round(x(now)) + 0.5;
    if (ph >= 0 && ph <= width) {
      g.fillStyle = col.cue;
      g.fillRect(ph - 0.5, 0, 2, HEIGHT);
      g.beginPath();
      g.moveTo(ph - 5, 0);
      g.lineTo(ph + 6, 0);
      g.lineTo(ph + 0.5, 7);
      g.fill();
    }
  });

  // keep the playhead in view after a seek
  useEffect(
    () =>
      player.onChange(() => {
        const now = player.now();
        const px = (now - scroll.current) * pps;
        if (px < 0 || px > width - 20) {
          scroll.current = clampScroll(now - (width * 0.2) / pps);
          force((n) => n + 1);
        }
      }),
    [pps, width]
  );

  // ---------- interaction ----------
  const hit = (px: number, py: number): Drag | null => {
    const ly = RULER + WAVE;
    if (py < ly) return { kind: 'seek' };
    const tm = time(px);
    if (py < ly + LINEBAR) {
      const l = lines.find((q) => tm >= lineStart(q) && tm <= lineEnd(q));
      return l ? { kind: 'line', lineId: l.id, grab: tm, orig: l } : { kind: 'seek' };
    }
    for (const f of flat) {
      const a = x(f.word.start);
      const b = x(f.word.end);
      if (px < a - 4 || px > b + 4) continue;
      const kind = Math.abs(px - a) <= 6 ? 'start' : Math.abs(px - b) <= 6 ? 'end' : px > a && px < b ? 'move' : null;
      if (kind) return { kind, lineId: f.line.id, wordId: f.word.id, grab: tm, orig: f.word };
    }
    return { kind: 'seek' };
  };

  const snapTime = (tm: number): number => {
    if (!snap || !tempo) return tm;
    let best = tm;
    let bd = 8 / pps;
    for (const b of tempo.beats) {
      const d = Math.abs(b - tm);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    return best;
  };

  const applyDrag = (d: Drag, tm: number): void => {
    const st = useStore.getState();
    if (d.kind === 'seek') {
      player.seek(tm);
      return;
    }
    if (d.kind === 'line') {
      const dt = snapTime(lineStart(d.orig) + (tm - d.grab)) - lineStart(d.orig);
      st.commit((p) => ({ ...p, lyrics: p.lyrics.map((l) => (l.id === d.lineId ? { ...l, words: d.orig.words.map((w) => ({ ...w, start: w.start + dt, end: w.end + dt })) } : l)) }), { undoable: false });
      return;
    }
    st.commit(
      (p) => ({
        ...p,
        lyrics: p.lyrics.map((l) => {
          if (l.id !== d.lineId) return l;
          const i = l.words.findIndex((w) => w.id === d.wordId);
          const prev = l.words[i - 1];
          const next = l.words[i + 1];
          const lo = prev ? prev.end : 0;
          const hi = next ? next.start : Infinity;
          const o = d.orig;
          let start = o.start;
          let end = o.end;
          if (d.kind === 'start') start = Math.min(end - 0.04, Math.max(lo, snapTime(tm)));
          if (d.kind === 'end') end = Math.max(start + 0.04, Math.min(hi, snapTime(tm)));
          if (d.kind === 'move') {
            const len = o.end - o.start;
            start = Math.max(lo, Math.min(hi - len, snapTime(o.start + (tm - d.grab))));
            end = start + len;
          }
          return { ...l, words: l.words.map((w) => (w.id === d.wordId ? { ...w, start, end } : w)) };
        })
      }),
      { undoable: false }
    );
  };

  const onDown = (e: React.PointerEvent): void => {
    const r = canvas.current!.getBoundingClientRect();
    const d = hit(e.clientX - r.left, e.clientY - r.top);
    if (!d) return;
    canvas.current!.setPointerCapture(e.pointerId);
    drag.current = d;
    if (d.kind !== 'seek') {
      useStore.getState().commit((p) => ({ ...p }), { undoable: true }); // one undo step per drag
      useStore.getState().select(d.lineId, 'wordId' in d ? d.wordId : null);
    } else applyDrag(d, time(e.clientX - r.left));
  };
  const onMove = (e: React.PointerEvent): void => {
    const r = canvas.current!.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (drag.current) {
      applyDrag(drag.current, time(px));
      return;
    }
    const h = hit(px, e.clientY - r.top);
    hover.current = h && 'wordId' in h ? h.wordId : '';
    canvas.current!.style.cursor = !h || h.kind === 'seek' ? 'text' : h.kind === 'move' || h.kind === 'line' ? 'grab' : 'ew-resize';
  };
  const onUp = (): void => {
    drag.current = null;
  };
  const onWheel = (e: React.WheelEvent): void => {
    if (e.ctrlKey || e.metaKey) {
      const r = canvas.current!.getBoundingClientRect();
      const anchor = time(e.clientX - r.left);
      const next = Math.min(600, Math.max(8, pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      scroll.current = clampScroll(anchor - (e.clientX - r.left) / next, next);
      setPps(next);
    } else {
      scroll.current = clampScroll(scroll.current + (e.deltaY + e.deltaX) / pps);
      force((n) => n + 1);
    }
  };

  // ---------- keyboard: nudge, set to playhead, tap timing ----------
  useEffect(() => {
    let tapping: { lineId: string; wordId: string } | null = null;
    const target = (): { line: Line; word: Word } | null => {
      const st = useStore.getState();
      for (const l of st.project.lyrics) for (const w of l.words) if (w.id === st.selectedWord) return { line: l, word: w };
      return null;
    };
    const nextWord = (lineId: string, wordId: string): { line: Line; word: Word } | null => {
      const all = useStore.getState().project.lyrics.flatMap((l) => l.words.map((w) => ({ line: l, word: w })));
      const i = all.findIndex((f) => f.line.id === lineId && f.word.id === wordId);
      return all[i + 1] ?? null;
    };
    const set = (lineId: string, wordId: string, patch: Partial<Word>, undoable: boolean): void =>
      useStore.getState().commit((p) => ({ ...p, lyrics: p.lyrics.map((l) => (l.id === lineId ? { ...l, words: l.words.map((w) => (w.id === wordId ? { ...w, ...patch } : w)) } : l)) }), { undoable, key: 'kbd-' + wordId });
    const down = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      const tg = target();
      if (tap && e.key.toLowerCase() === 'k' && !e.repeat) {
        e.preventDefault();
        let cur = tg;
        if (!cur) {
          const now = player.now();
          const all = useStore.getState().project.lyrics.flatMap((l) => l.words.map((w) => ({ line: l, word: w })));
          cur = all.find((f) => f.word.end > now) ?? null;
        }
        if (!cur) return;
        const now = player.now();
        set(cur.line.id, cur.word.id, { start: now, end: Math.max(now + 0.05, cur.word.end) }, true);
        tapping = { lineId: cur.line.id, wordId: cur.word.id };
        useStore.getState().select(cur.line.id, cur.word.id);
        return;
      }
      if (!tg) return;
      const step = e.shiftKey ? 0.1 : 0.01;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const d = e.key === 'ArrowLeft' ? -step : step;
        if (e.altKey) set(tg.line.id, tg.word.id, { end: Math.max(tg.word.start + 0.04, tg.word.end + d) }, true);
        else set(tg.line.id, tg.word.id, { start: tg.word.start + d, end: tg.word.end + d }, true);
      }
      if (e.key === '[') set(tg.line.id, tg.word.id, { start: Math.min(player.now(), tg.word.end - 0.04) }, true);
      if (e.key === ']') set(tg.line.id, tg.word.id, { end: Math.max(player.now(), tg.word.start + 0.04) }, true);
      if (e.key === 'Tab') {
        e.preventDefault();
        const n = nextWord(tg.line.id, tg.word.id);
        if (n) useStore.getState().select(n.line.id, n.word.id);
      }
    };
    const up = (e: KeyboardEvent): void => {
      if (!tap || e.key.toLowerCase() !== 'k' || !tapping) return;
      const now = player.now();
      const cur = tapping;
      tapping = null;
      set(cur.lineId, cur.wordId, { end: now }, false);
      const n = nextWord(cur.lineId, cur.wordId);
      if (n) useStore.getState().select(n.line.id, n.word.id);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [tap]);

  return (
    <section className="timeline">
      <div className="timeline-bar">
        <span className="tl-title">{t('Timing')}</span>
        <span className="tl-toggle"><Toggle label={t('Snap to Beats')} checked={snap} disabled={!tempo} onChange={setSnap} /></span>
        <span className="tl-toggle"><Toggle label={t('Tap to Time')} checked={tap} onChange={setTap} hint={t('Play the song and hold K while each word is sung.')} /></span>
        <span className="hint keys one-line">{tap ? t('Hold K for each word while the song plays.') : t('Drag words to move them, drag their edges to resize. ← → nudge, Alt+← → change length, [ ] set to playhead.')}</span>
        <label className="zoom">
          <span className="zoom-label">{t('Zoom')}</span>
          <input type="range" min={8} max={600} value={pps} onChange={(e) => setPps(Number(e.target.value))} aria-label={t('Zoom')} style={{ ['--fill' as string]: `${((pps - 8) / 592) * 100}%` }} />
        </label>
        <span className="bpm">{tempo ? `${tempo.bpm} BPM` : ''}</span>
      </div>
      <div className="timeline-canvas" ref={wrap}>
        <canvas ref={canvas} style={{ width, height: HEIGHT }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} />
        {duration === 0 && <div className="timeline-empty">{t('The timeline fills in once you add a video or audio track.')}</div>}
      </div>
      <div
        className="timeline-scroll"
        ref={bar}
        aria-label={t('Scroll the timeline')}
        onScroll={(e) => {
          if (syncing.current) {
            syncing.current = false;
            return;
          }
          scroll.current = clampScroll(e.currentTarget.scrollLeft / pps);
          force((n) => n + 1);
        }}
      >
        <div style={{ width: Math.max(width, span * pps) }} />
      </div>
    </section>
  );
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}
