import { useStore } from './store';
import { ZH_HK } from './zh-hk';

export type Locale = 'en-GB' | 'zh-HK';

// English text is the key. zh-HK strings live in zh-hk.ts; a missing entry falls back to English.
export function translate(locale: Locale, text: string, vars?: Record<string, string | number>): string {
  // house style for English UI text: "and" is written as "&"
  let out = locale === 'zh-HK' ? (ZH_HK[text] ?? text) : text.replace(/\band\b/g, '&');
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
  return out;
}

export function useT(): (text: string, vars?: Record<string, string | number>) => string {
  const locale = useStore((s) => s.locale);
  return (text, vars) => translate(locale, text, vars);
}

export function t(text: string, vars?: Record<string, string | number>): string {
  return translate(useStore.getState().locale, text, vars);
}

/** The name shown for an audio track: tracks the app made get a translated title-case name;
 *  tracks imported from a file keep the file's own name. */
export function trackLabel(track: { kind: string; name: string }, tr: (key: string) => string = t): string {
  if (track.kind === 'video') return tr('Video Audio');
  if (track.kind === 'instrumental') return tr('Instrumental (Isolated)');
  if (track.kind === 'vocals') return tr('Vocals (Isolated)');
  return track.name;
}
