// The UI accent ("sung" colour) is user-selectable. Derived shades are computed
// here as hex so the canvas timeline can use them too.

// A fresh install starts in karaoke blue on neutral grey.
export const DEFAULT_THEME = '#2B47EE';

// In rainbow order (sky blue before the deeper karaoke blue). Orange, green and blue are taken from the 404 Studio logo.
export const THEME_PRESETS: { hex: string; name: string }[] = [
  { hex: '#E5383B', name: 'Red' },
  { hex: '#FF9F3C', name: 'Orange' },
  { hex: '#9CD435', name: 'Green' },
  { hex: '#7AC3EC', name: 'Blue' },
  { hex: '#2B47EE', name: 'Karaoke Blue' },
  { hex: '#8A5CFF', name: 'Purple' }
];

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export type Appearance = 'dark' | 'light' | 'system';
export type Surface = 'tinted' | 'neutral';

function hue(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 0;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

function hsl(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

// [saturation %, lightness %] for each surface; neutral drops the saturation to zero
const SURFACES: Record<'dark' | 'light', Record<string, [number, number]>> = {
  dark: { stage: [33, 12], well: [39, 9], panel: [33, 15], raised: [30, 21], line: [29, 26], ink: [40, 95], 'ink-2': [21, 71], 'ink-3': [16, 51] },
  light: { stage: [28, 94], well: [25, 90], panel: [30, 98], raised: [0, 100], line: [23, 85], ink: [33, 13], 'ink-2': [19, 35], 'ink-3': [13, 54] }
};

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
let current = { hex: DEFAULT_THEME, appearance: 'dark' as Appearance, surface: 'neutral' as Surface };

export function resolvedMode(appearance: Appearance): 'dark' | 'light' {
  return appearance === 'system' ? (systemDark.matches ? 'dark' : 'light') : appearance;
}

export function applyTheme(hex: string, appearance: Appearance = current.appearance, surface: Surface = current.surface): void {
  current = { hex, appearance, surface };
  const mode = resolvedMode(appearance);
  const base = /^#[0-9A-F]{6}$/i.test(hex) ? hex.toUpperCase() : DEFAULT_THEME;
  const lightAccent = luminance(base) > 0.4;
  const el = document.documentElement;
  el.dataset['mode'] = mode;
  const root = el.style;
  root.setProperty('--sung', base);
  // the "highlight" shade is used for text and focus rings, so it needs contrast with the panels
  const hi = mode === 'dark' ? (lightAccent ? base : mix(base, '#FFFFFF', 0.35)) : lightAccent ? mix(base, '#000000', 0.35) : base;
  root.setProperty('--sung-hi', hi);
  root.setProperty('--sung-hover', mix(base, mode === 'dark' ? '#FFFFFF' : '#000000', 0.12));
  root.setProperty('--on-sung', lightAccent ? '#141A28' : '#FFFFFF');
  const h = hue(base);
  for (const [name, [s, l]] of Object.entries(SURFACES[mode])) root.setProperty('--' + name, hsl(h, surface === 'tinted' ? s : 0, l));
}

systemDark.addEventListener('change', () => {
  if (current.appearance === 'system') applyTheme(current.hex, current.appearance, current.surface);
});
