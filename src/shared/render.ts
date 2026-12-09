import { entryLength, entryWindow, exitLength } from './logo';
import type { CountdownStyle, Easing, Line, LogoEntry, LogoStyle, LyricsStyle, Project, StyleProfile, Tempo, TextLook } from './types';
import { lineEnd, lineStart, lineText } from './lyrics';

// One renderer for both the live preview and the exported video, so what you
// see is what you export. It draws the overlay (lyrics, countdown, logo) on a
// transparent canvas of the output size.

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface PlannedLine {
  line: Line;
  index: number;
  slot: 0 | 1;
  showFrom: number;
  showTo: number;
  countdown: { appear: number; vanish: number[] } | null; // vanish[j] for dot j, left to right
}

export interface Plan {
  lines: PlannedLine[];
}

// ---------- easing ----------

export const EASINGS: Record<Easing, (x: number) => number> = {
  linear: (x) => x,
  easeOutSine: (x) => Math.sin((x * Math.PI) / 2),
  easeOutCubic: (x) => 1 - Math.pow(1 - x, 3),
  easeOutQuint: (x) => 1 - Math.pow(1 - x, 5),
  easeInOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  easeOutBack: (x) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  },
  easeOutBounce: (x) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (x < 1 / d1) return n1 * x * x;
    if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
    if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
    return n1 * (x -= 2.625 / d1) * x + 0.984375;
  }
};

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// ---------- planning ----------

function countdownTimes(start: number, cd: CountdownStyle, tempo: Tempo | null): { appear: number; vanish: number[] } {
  const n = Math.max(1, Math.round(cd.count));
  let times: number[] = [];
  let interval = cd.interval;
  if (cd.mode === 'beats' && tempo && tempo.beats.length > n) {
    interval = 60 / tempo.bpm;
    // the beat closest to the line start anchors the last dot
    let k = 0;
    let best = Infinity;
    tempo.beats.forEach((b, i) => {
      const d = Math.abs(b - start);
      if (d < best) {
        best = d;
        k = i;
      }
    });
    if (best < interval * 0.6 && k >= n - 1) times = tempo.beats.slice(k - n + 1, k + 1);
    else times = Array.from({ length: n }, (_, i) => start - (n - 1 - i) * interval);
  } else {
    if (cd.mode === 'beats' && tempo) interval = 60 / tempo.bpm;
    times = Array.from({ length: n }, (_, i) => start - (n - 1 - i) * interval);
  }
  // times ascending; the rightmost dot goes first, the leftmost goes on the line start
  const vanish = Array.from({ length: n }, (_, j) => times[n - 1 - j]!);
  return { appear: times[0]! - interval, vanish };
}

export function planLines(lines: Line[], style: StyleProfile, tempo: Tempo | null): Plan {
  const L = style.lyrics;
  const cd = style.countdown;
  const sorted = lines.filter((l) => l.words.length).slice().sort((a, b) => lineStart(a) - lineStart(b));
  const planned: PlannedLine[] = [];
  let blockFirst = 0;
  const blockOf: number[] = [];
  sorted.forEach((l, i) => {
    if (i > 0 && lineStart(l) - lineEnd(sorted[i - 1]!) >= L.blockGap) blockFirst = i;
    blockOf.push(blockFirst);
  });
  const blockLast = new Map<number, number>();
  blockOf.forEach((b, i) => blockLast.set(b, i));

  sorted.forEach((line, i) => {
    const bf = blockOf[i]!;
    const k = i - bf;
    const slot = (k % 2) as 0 | 1;
    const start = lineStart(line);
    let showFrom: number;
    let countdown: PlannedLine['countdown'] = null;
    if (k === 0) {
      const gapBefore = i === 0 ? Infinity : start - lineEnd(sorted[i - 1]!);
      if (cd.enabled && gapBefore >= cd.minGap) {
        countdown = countdownTimes(start, cd, tempo);
        showFrom = Math.min(countdown.appear, start - 0.3);
      } else showFrom = start - L.leadIn;
    } else if (k === 1) {
      showFrom = planned[i - 1]!.showFrom;
    } else {
      showFrom = Math.min(start - 0.2, lineEnd(sorted[i - 2]!) + 0.15);
    }
    planned.push({ line, index: i, slot, showFrom: Math.max(0, showFrom), showTo: 0, countdown });
  });
  planned.forEach((p, i) => {
    const bf = blockOf[i]!;
    const last = blockLast.get(bf)!;
    const sameSlotNext = i + 2 <= last ? planned[i + 2] : undefined;
    p.showTo = sameSlotNext ? sameSlotNext.showFrom : Math.max(lineEnd(p.line), lineEnd(sorted[last]!)) + L.hold;
  });
  return { lines: planned };
}

// ---------- measurement ----------

export interface Metrics {
  ascent: number;
  descent: number;
}

interface LineMeasure {
  width: number;
  wordStarts: number[]; // x of each word start
  wordEnds: number[]; // x where each word's glyphs end (trailing space excluded)
}

export class MeasureCache {
  private lines = new Map<string, LineMeasure>();
  private metrics = new Map<string, Metrics>();

  clear(): void {
    this.lines.clear();
    this.metrics.clear();
  }

  fontMetrics(ctx: Ctx, font: string): Metrics {
    const hit = this.metrics.get(font);
    if (hit) return hit;
    ctx.font = font;
    const m = ctx.measureText('國Hg');
    const res = { ascent: m.actualBoundingBoxAscent, descent: m.actualBoundingBoxDescent };
    this.metrics.set(font, res);
    return res;
  }

  line(ctx: Ctx, font: string, spacing: string, line: Line): LineMeasure {
    const key = font + '|' + spacing + '|' + line.words.map((w) => w.text).join('\u0001');
    const hit = this.lines.get(key);
    if (hit) return hit;
    ctx.font = font;
    setSpacing(ctx, spacing);
    let prefix = '';
    const wordStarts: number[] = [];
    const wordEnds: number[] = [];
    for (const w of line.words) {
      wordStarts.push(prefix ? ctx.measureText(prefix).width : 0);
      wordEnds.push(ctx.measureText(prefix + w.text.trimEnd()).width);
      prefix += w.text;
    }
    const res = { width: ctx.measureText(prefix.trimEnd()).width, wordStarts, wordEnds };
    this.lines.set(key, res);
    return res;
  }
}

function setSpacing(ctx: Ctx, spacing: string): void {
  const c = ctx as unknown as { letterSpacing?: string };
  if ('letterSpacing' in c) c.letterSpacing = spacing;
}

export function fontString(L: LyricsStyle, px: number): string {
  const fam = L.fontFamily.includes(' ') ? `"${L.fontFamily}"` : L.fontFamily;
  return `${L.fontWeight} ${px.toFixed(2)}px ${fam}, "Noto Serif HK", "Noto Sans HK", serif`;
}

// ---------- drawing ----------

function drawText(ctx: Ctx, text: string, x: number, y: number, look: TextLook, s: number): void {
  if (look.outlineWidth > 0) {
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = look.outlineWidth * 2 * s;
    ctx.strokeStyle = look.outline;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = look.fill;
  ctx.fillText(text, x, y);
}

function wipeX(line: Line, m: LineMeasure, t: number): number {
  let x = 0;
  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i]!;
    if (t < w.start) break;
    const a = m.wordStarts[i]!;
    const b = m.wordEnds[i]!;
    if (t >= w.end) {
      x = b;
      continue;
    }
    x = a + (b - a) * clamp01((t - w.start) / Math.max(0.001, w.end - w.start));
    break;
  }
  return x;
}

interface Placed {
  x: number;
  baseline: number;
  font: string;
  s: number;
  measure: LineMeasure;
  metrics: Metrics;
}

function placeLine(ctx: Ctx, p: PlannedLine, L: LyricsStyle, W: number, H: number, cache: MeasureCache): Placed {
  const s = H / 1080;
  const spacing = `${(L.letterSpacing * s).toFixed(2)}px`;
  let px = L.fontSize * s;
  let font = fontString(L, px);
  let measure = cache.line(ctx, font, spacing, p.line);
  const avail = W * (1 - (L.marginLeft + L.marginRight) / 100);
  if (measure.width > avail) {
    px = (px * avail) / measure.width;
    font = fontString(L, px);
    measure = cache.line(ctx, font, spacing, p.line);
  }
  // both slots share the reference metrics of the full-size font so the layout never jumps
  const ref = cache.fontMetrics(ctx, fontString(L, L.fontSize * s));
  const lowerBaseline = H - (L.marginBottom / 100) * H - ref.descent;
  const upperBaseline = lowerBaseline - ref.ascent - L.lineGap * s - ref.descent;
  const baseline = p.slot === 1 ? lowerBaseline : upperBaseline;
  const x = p.slot === 1 ? W - (L.marginRight / 100) * W - measure.width : (L.marginLeft / 100) * W;
  return { x, baseline, font, s, measure, metrics: ref };
}

function drawLine(ctx: Ctx, p: PlannedLine, L: LyricsStyle, placed: Placed, t: number): void {
  const { x, baseline, font, s, measure, metrics } = placed;
  const text = lineText(p.line).trimEnd();
  ctx.font = font;
  setSpacing(ctx, `${(L.letterSpacing * s).toFixed(2)}px`);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  if (L.shadow.enabled) {
    ctx.save();
    ctx.shadowColor = hexA(L.shadow.color, L.shadow.opacity);
    ctx.shadowBlur = L.shadow.blur * s;
    ctx.shadowOffsetX = L.shadow.offsetX * s;
    ctx.shadowOffsetY = L.shadow.offsetY * s;
    drawText(ctx, text, x, baseline, L.unsung, s);
    ctx.restore();
  }
  drawText(ctx, text, x, baseline, L.unsung, s);
  const wx = wipeX(p.line, measure, t);
  if (wx > 0) {
    const pad = Math.max(L.unsung.outlineWidth, L.sung.outlineWidth) * 2 * s + 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - pad, baseline - metrics.ascent * 1.6 - pad, wx + pad, (metrics.ascent + metrics.descent) * 1.6 + pad * 2 + metrics.ascent);
    ctx.clip();
    drawText(ctx, text, x, baseline, L.sung, s);
    ctx.restore();
  }
}

function drawCountdown(ctx: Ctx, p: PlannedLine, cd: CountdownStyle, placed: Placed, t: number): void {
  if (!p.countdown || t < p.countdown.appear) return;
  const s = placed.s;
  const r = (cd.dotSize * s) / 2;
  const cy = placed.baseline - placed.metrics.ascent - cd.gapAboveLine * s - r;
  ctx.save();
  ctx.globalAlpha *= cd.opacity;
  p.countdown.vanish.forEach((v, j) => {
    if (t >= v) return;
    const cx = placed.x + r + j * (cd.dotSize + cd.dotSpacing) * s;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    if (cd.look.outlineWidth > 0) {
      ctx.lineWidth = cd.look.outlineWidth * 2 * s;
      ctx.strokeStyle = cd.look.outline;
      ctx.stroke();
    }
    ctx.fillStyle = cd.look.fill;
    ctx.fill();
  });
  ctx.restore();
}

export function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// ---------- logo ----------

export interface LogoImage {
  width: number;
  height: number;
  source: CanvasImageSource;
}

function logoTarget(logo: LogoStyle, img: LogoImage, W: number, H: number): { x: number; y: number; w: number; h: number } {
  const h = (logo.height / 100) * H;
  const w = (img.width / img.height) * h;
  const mx = (logo.marginX / 100) * W;
  const my = (logo.marginY / 100) * H;
  let x = mx;
  let y = my;
  if (logo.anchor.endsWith('right')) x = W - mx - w;
  if (logo.anchor === 'top-centre' || logo.anchor === 'centre') x = (W - w) / 2;
  if (logo.anchor.startsWith('bottom')) y = H - my - h;
  if (logo.anchor === 'centre') y = (H - h) / 2;
  return { x, y, w, h };
}

function offscreen(side: string, tx: number, ty: number, w: number, h: number, W: number, H: number): [number, number] {
  if (side === 'left') return [-w * 1.05, ty];
  if (side === 'right') return [W + w * 0.05, ty];
  if (side === 'top') return [tx, -h * 1.05];
  return [tx, H + h * 0.05];
}

const OPPOSITE: Record<string, string> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/** Draws every entry of the logo that is on screen at time t. Returns true when one is. */
export function drawLogo(ctx: Ctx, logo: LogoStyle, img: LogoImage | null, W: number, H: number, t: number): boolean {
  if (!logo.enabled || !img) return false;
  let shown = false;
  for (const entry of logo.entries ?? []) {
    const [from, to] = entryWindow(logo, entry);
    if (t < from || t >= to) continue;
    drawLogoEntry(ctx, logo, entry, img, W, H, t);
    shown = true;
  }
  return shown;
}

function drawLogoEntry(ctx: Ctx, logo: LogoStyle, entry: LogoEntry, img: LogoImage, W: number, H: number, t: number): void {
  const target = logoTarget(logo, img, W, H);
  const ease = EASINGS[logo.easing] ?? EASINGS.linear;
  const p = logo.transition === 'none' ? 1 : clamp01((t - entry.in) / entryLength(logo));
  const e = ease(p);
  let x = target.x;
  let y = target.y;
  let sx = 1;
  let sy = 1;
  let rot = 0;
  let alpha = logo.opacity;
  let blur = 0;
  switch (logo.transition) {
    case 'swing': {
      const [ox, oy] = offscreen(logo.from, target.x, target.y, target.w, target.h, W, H);
      x = lerp(ox, target.x, e);
      y = lerp(oy, target.y, e);
      if (logo.from === 'left' || logo.from === 'right') sx = lerp(0.12, 1, e);
      else sy = lerp(0.12, 1, e);
      break;
    }
    case 'slide': {
      const [ox, oy] = offscreen(logo.from, target.x, target.y, target.w, target.h, W, H);
      x = lerp(ox, target.x, e);
      y = lerp(oy, target.y, e);
      break;
    }
    case 'fade':
      alpha *= e;
      break;
    case 'zoom':
      sx = sy = Math.max(0, e);
      alpha *= clamp01(p * 3);
      break;
    case 'flip':
      sx = Math.max(0.001, e);
      alpha *= clamp01(p * 4);
      break;
    case 'drop':
      y = lerp(-target.h * 1.1, target.y, EASINGS.easeOutBounce(p));
      break;
    case 'spin':
      rot = (1 - e) * Math.PI * 2;
      sx = sy = Math.max(0, e);
      alpha *= clamp01(p * 3);
      break;
    case 'blur':
      blur = (1 - e) * 30 * (H / 1080);
      alpha *= e;
      break;
    default:
      break;
  }
  const exitAt = entry.out === null ? Infinity : Math.max(entry.in, entry.out);
  if (t >= exitAt) {
    const q = logo.exit === 'cut' ? 1 : clamp01((t - exitAt) / exitLength(logo));
    if (q >= 1 && logo.exit !== 'swing' && logo.exit !== 'slide') return;
    const qi = q * q; // ease in for exits
    if (logo.exit === 'fade') alpha *= 1 - q;
    if (logo.exit === 'zoom') {
      sx *= 1 - qi;
      sy *= 1 - qi;
    }
    if (logo.exit === 'slide' || logo.exit === 'swing') {
      const side = logo.exit === 'swing' ? OPPOSITE[logo.from] ?? 'left' : logo.from;
      const [ox, oy] = offscreen(side, target.x, target.y, target.w, target.h, W, H);
      x = lerp(target.x, ox, qi);
      y = lerp(target.y, oy, qi);
      if (logo.exit === 'swing') sx *= lerp(1, 0.12, qi);
      if (q >= 1) return;
    }
  }
  if (alpha <= 0.001 || sx <= 0.0005 || sy <= 0.0005) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (blur > 0.2) ctx.filter = `blur(${blur.toFixed(1)}px)`;
  ctx.translate(x + target.w / 2, y + target.h / 2);
  if (rot) ctx.rotate(rot);
  ctx.scale(sx, sy);
  ctx.drawImage(img.source, -target.w / 2, -target.h / 2, target.w, target.h);
  ctx.restore();
}

// ---------- frame ----------

export interface RenderInput {
  project: Pick<Project, 'lyrics' | 'style' | 'tempo'>;
  plan: Plan;
  logo: LogoImage | null;
  cache: MeasureCache;
}

/** Returns true when something was drawn, so exports can skip empty frames. */
export function renderOverlay(ctx: Ctx, W: number, H: number, t: number, input: RenderInput, clear = true): boolean {
  if (clear) ctx.clearRect(0, 0, W, H);
  const { style } = input.project;
  const L = style.lyrics;
  let drew = false;
  ctx.save();
  ctx.globalAlpha = L.opacity;
  for (const p of input.plan.lines) {
    if (t < p.showFrom || t >= p.showTo) continue;
    const placed = placeLine(ctx, p, L, W, H, input.cache);
    drawLine(ctx, p, L, placed, t);
    if (style.countdown.enabled && p.countdown) drawCountdown(ctx, p, style.countdown, placed, t);
    drew = true;
  }
  ctx.restore();
  if (drawLogo(ctx, style.logo, input.logo, W, H, t)) drew = true;
  return drew;
}

/** Time ranges where the overlay is guaranteed empty (used to speed up export). */
export function activeRanges(plan: Plan, logo: LogoStyle, hasLogo: boolean, duration: number): [number, number][] {
  const r: [number, number][] = plan.lines.map((p) => [p.showFrom, p.showTo]);
  if (logo.enabled && hasLogo) {
    for (const e of logo.entries ?? []) {
      const [from, to] = entryWindow(logo, e);
      r.push([from, Math.min(duration, to + 0.05)]);
    }
  }
  return r.sort((a, b) => a[0] - b[0]);
}
