import { create } from 'zustand';

// Panel sizes the user drags to. Kept in localStorage so they survive a restart.

export type PanelSizes = { left: number; right: number; timeline: number };

export const DEFAULT_SIZES: PanelSizes = { left: 284, right: 340, timeline: 214 };

export const LIMITS = {
  left: { min: 240, max: 480 },
  right: { min: 320, max: 560 },
  timeline: { min: 150, max: 520 }
} as const;

/** the preview keeps at least this much room between the side panels */
const PREVIEW_MIN = 360;
/** the video area keeps at least this much height above the timeline */
const STAGE_MIN = 220;
const KEY = 'kg.panels';

function load(): PanelSizes {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PanelSizes> | null;
    if (raw && typeof raw === 'object') return { ...DEFAULT_SIZES, ...raw };
  } catch {
    // storage can be unavailable; the defaults are fine
  }
  return { ...DEFAULT_SIZES };
}

function clampAll(s: PanelSizes): PanelSizes {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const c = (v: number, lo: number, hi: number): number => Math.round(Math.min(hi, Math.max(lo, v)));
  const left = c(s.left, LIMITS.left.min, Math.max(LIMITS.left.min, Math.min(LIMITS.left.max, w - PREVIEW_MIN - LIMITS.right.min)));
  const right = c(s.right, LIMITS.right.min, Math.max(LIMITS.right.min, Math.min(LIMITS.right.max, w - PREVIEW_MIN - left)));
  // 48 px top bar, 26 px status bar
  const timeline = c(s.timeline, LIMITS.timeline.min, Math.max(LIMITS.timeline.min, Math.min(LIMITS.timeline.max, h - 48 - 26 - STAGE_MIN)));
  return { left, right, timeline };
}

export const useLayout = create<PanelSizes & { resize: (patch: Partial<PanelSizes>) => void; reset: (key: keyof PanelSizes) => void; refit: () => void }>((set, get) => ({
  ...clampAll(load()),
  resize: (patch) => {
    const next = clampAll({ left: get().left, right: get().right, timeline: get().timeline, ...patch });
    set(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // not fatal
    }
  },
  reset: (key) => get().resize({ [key]: DEFAULT_SIZES[key] }),
  refit: () => set(clampAll({ left: get().left, right: get().right, timeline: get().timeline }))
}));
