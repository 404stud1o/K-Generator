import type { Project } from './types';

// The output frame: the source's own shape ("original"), or standard 16:9 / 4:3.
// For 16:9 and 4:3 the picture the detector found (the video without its black bars)
// is fitted inside the new frame, centred, with black filling the rest.

export type FrameChoice = 'original' | '16:9' | '4:3';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type FrameInput = Pick<Project, 'video' | 'background' | 'frame'>;

/** width / height of the source as it is meant to be seen (non-square pixels and rotation applied) */
export function sourceAspect(p: FrameInput): number {
  if (p.video) return p.video.displayAspect ?? p.video.width / p.video.height;
  return p.background.width / p.background.height;
}

export function frameAspect(p: FrameInput): number {
  const choice = p.frame ?? 'original';
  if (choice === '16:9') return 16 / 9;
  if (choice === '4:3') return 4 / 3;
  return sourceAspect(p);
}

/** The part of the video to show, in its own pixels: all of it for Original, the detected picture otherwise. */
export function pictureRect(p: FrameInput): Rect | null {
  const v = p.video;
  if (!v) return null;
  const full = { x: 0, y: 0, w: v.width, h: v.height };
  if ((p.frame ?? 'original') === 'original' || !v.picture) return full;
  return v.picture;
}

/** Shape of the detected picture as seen (pixel aspect applied), or null when the video has no bars. */
export function pictureAspect(p: FrameInput): number | null {
  const v = p.video;
  if (!v?.picture) return null;
  const pixel = (v.displayAspect ?? v.width / v.height) / (v.width / v.height);
  return (v.picture.w * pixel) / v.picture.h;
}

const NAMED: [number, string][] = [
  [16 / 9, '16:9'],
  [4 / 3, '4:3'],
  [21 / 9, '21:9'],
  [2.39, '2.39:1'],
  [2.35, '2.35:1'],
  [1.85, '1.85:1'],
  [3 / 2, '3:2'],
  [5 / 4, '5:4'],
  [1, '1:1'],
  [9 / 16, '9:16'],
  [3 / 4, '3:4']
];

/** A readable name for a shape: the nearest common ratio within 2%, otherwise "N.NN:1". */
export function ratioLabel(aspect: number): string {
  let best: [number, string] | null = null;
  for (const n of NAMED) {
    const off = Math.abs(n[0] - aspect) / n[0];
    if (off <= 0.02 && (!best || off < Math.abs(best[0] - aspect) / best[0])) best = n;
  }
  return best ? best[1] : `${aspect.toFixed(2)}:1`;
}
