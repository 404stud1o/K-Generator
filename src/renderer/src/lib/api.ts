import type { KgApi } from '../../../preload/index';

declare global {
  interface Window {
    kg: KgApi;
    queryLocalFonts?: () => Promise<{ family: string; fullName: string; style: string }[]>;
  }
}

export const kg = window.kg;

export function mediaUrl(path: string | null | undefined): string {
  if (!path) return '';
  return 'media://file/' + encodeURIComponent(path);
}

export function fmtTime(t: number, withMs = true): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return withMs ? `${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}` : `${String(m).padStart(2, '0')}:${String(Math.floor(sec)).padStart(2, '0')}`;
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
