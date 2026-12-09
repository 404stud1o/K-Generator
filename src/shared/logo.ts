import type { LogoEntry, LogoExit, LogoStyle } from './types';

// Logo entries: the logo can appear several times in a song. Every entry uses
// the same entry and exit styles; each has its own In (when the entry movement
// starts) and Out (when the exit movement starts, or null to stay to the end).

function entryId(): string {
  return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function newEntry(at: number, out: number | null): LogoEntry {
  return { id: entryId(), in: round2(at), out: out === null ? null : round2(Math.max(at, out)) };
}

export function round2(v: number): number {
  return Math.round(Math.max(0, v) * 100) / 100;
}

/** Seconds the entry movement takes (none for a cut). */
export function entryLength(logo: Pick<LogoStyle, 'transition' | 'duration'>): number {
  return logo.transition === 'none' ? 0 : Math.max(0.01, logo.duration);
}

/** Seconds the exit movement takes (none for a cut). */
export function exitLength(logo: Pick<LogoStyle, 'exit' | 'exitDuration'>): number {
  return logo.exit === 'cut' ? 0 : Math.max(0.01, logo.exitDuration);
}

/** When an entry is on screen at all, from the start of its entry to the end of its exit. */
export function entryWindow(logo: LogoStyle, e: LogoEntry): [number, number] {
  return [e.in, e.out === null ? Infinity : Math.max(e.in, e.out) + exitLength(logo)];
}

/** Numbers (1-based) of entries that begin while the previous one is still on screen. */
export function overlappingEntries(logo: LogoStyle): number[] {
  const sorted = logo.entries.map((e, i) => ({ e, n: i + 1 })).sort((a, b) => a.e.in - b.e.in);
  const out: number[] = [];
  let end = -Infinity;
  for (const { e, n } of sorted) {
    if (e.in < end) out.push(n);
    end = Math.max(end, entryWindow(logo, e)[1]);
  }
  return out.sort((a, b) => a - b);
}

type LegacyLogo = Partial<Omit<LogoStyle, 'exit'>> & { exit?: LogoExit | 'stay'; start?: number; hold?: number };

/** Styles saved before entries existed had one start time, a hold and an optional "stay" exit. */
export function upgradeLogo(raw: LegacyLogo): LogoStyle {
  const legacy = raw as LegacyLogo;
  const stay = legacy.exit === 'stay';
  const exit: LogoExit = !legacy.exit || legacy.exit === 'stay' ? 'fade' : legacy.exit;
  const base = { ...legacy, exit } as LogoStyle & { start?: number; hold?: number };
  if (!Array.isArray(legacy.entries)) {
    const start = legacy.start ?? 0;
    const out = stay ? null : start + entryLength({ transition: base.transition ?? 'fade', duration: base.duration ?? 1 }) + (legacy.hold ?? 0);
    base.entries = [newEntry(start, out)];
  }
  delete base.start;
  delete base.hold;
  return base;
}

/** Reads a typed time: "83.4", "1:23.4" or "1:02:03". Returns undefined when it isn't a time. */
export function parseClock(text: string): number | undefined {
  const s = text.trim().replace(/,/g, '.');
  if (!/^\d+(\.\d*)?$|^\d+(:\d{1,2}(\.\d*)?){1,2}$/.test(s)) return undefined;
  return round2(s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0));
}

/** Shows a time as m:ss.ss (or h:mm:ss.ss past an hour). */
export function formatClock(t: number): string {
  const v = round2(t);
  const h = Math.floor(v / 3600);
  const m = Math.floor((v - h * 3600) / 60);
  const sec = (v - h * 3600 - m * 60).toFixed(2).padStart(5, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`;
}
