import type { Project, Tempo } from './types';

/** Beats every 60/bpm seconds through `firstBeat`, from 0 up to `end`. */
export function beatGrid(bpm: number, firstBeat: number, end: number): number[] {
  if (!(bpm > 0) || !(end > 0)) return [];
  const step = 60 / bpm;
  // walk back from the first beat to the earliest one at or after 0
  let t = firstBeat - Math.floor(firstBeat / step) * step;
  const beats: number[] = [];
  for (; t <= end + 1e-9 && beats.length < 100000; t += step) beats.push(Math.round(t * 1000) / 1000);
  return beats;
}

export const MIN_BPM = 30;
export const MAX_BPM = 300;

/** The tempo in use: the detected one, or the user's own when they chose Manual. */
export function activeTempo(p: Pick<Project, 'tempo' | 'tempoMode' | 'manualTempo' | 'duration'>): Tempo | null {
  if (p.tempoMode === 'manual' && p.manualTempo) {
    const bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, p.manualTempo.bpm));
    const end = Math.max(p.duration, p.manualTempo.firstBeat) + 60 / bpm;
    return { bpm: Math.round(bpm * 10) / 10, beats: beatGrid(bpm, p.manualTempo.firstBeat, end) };
  }
  return p.tempo;
}
