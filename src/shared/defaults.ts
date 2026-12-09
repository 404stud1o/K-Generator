import { upgradeLogo } from './logo';
import type { Background, CountdownStyle, ExportSettings, LogoStyle, LyricsStyle, Project, StyleProfile } from './types';

// Defaults measured from 張敬軒《俏郎君》[Official FITTO Karaoke] at 1920×1080:
// line 1 ink starts 123 px from the left, line 2 ink ends 117 px from the right
// (so both margins default to 6.3 %, about 121 px)
// and sits 22 px above the bottom edge, glyphs are ~81 px tall, the ink gap
// between the lines is 68 px. Countdown: four 54 px dots, 31 px apart, 57 px
// above line 1, the rightmost dot disappears first, one per beat.

export const FITTO_LYRICS: LyricsStyle = {
  fontFamily: 'Noto Serif HK',
  fontWeight: 500,
  fontSize: 90,
  letterSpacing: 0,
  lineGap: 68,
  unsung: { fill: '#FFFFFF', outline: '#000000', outlineWidth: 3 },
  sung: { fill: '#2B47EE', outline: '#000000', outlineWidth: 3 },
  opacity: 1,
  shadow: { enabled: false, color: '#000000', blur: 8, offsetX: 0, offsetY: 3, opacity: 0.6 },
  marginLeft: 6.3,
  marginRight: 6.3,
  linkMargins: true,
  marginBottom: 2.0,
  leadIn: 2.5,
  hold: 0.6,
  blockGap: 4
};

export const FITTO_COUNTDOWN: CountdownStyle = {
  enabled: true,
  mode: 'beats',
  count: 4,
  interval: 1,
  minGap: 4,
  dotSize: 54,
  dotSpacing: 31,
  gapAboveLine: 57,
  look: { fill: '#FFFFFF', outline: '#000000', outlineWidth: 3 },
  opacity: 1
};

// The entry measured from both reference videos: the logo enters at the right
// edge, travels along the top while it turns from edge-on to face-on, and
// lands in the top-left corner about 5.4 s later, then fades a second after.
export const FITTO_LOGO: LogoStyle = {
  enabled: false,
  imagePath: null,
  transition: 'swing',
  from: 'right',
  easing: 'easeOutSine',
  duration: 5.4,
  exit: 'fade',
  exitDuration: 1.5,
  entries: [{ id: 'entry-1', in: 0.9, out: 7.3 }],
  anchor: 'top-left',
  marginX: 1.9,
  marginY: 5,
  height: 15.6,
  opacity: 1
};

export const DEFAULT_STYLE_ID = 'builtin-gold';

export const BUILT_IN_STYLES: StyleProfile[] = [
  {
    // id kept from the old "Gold ballad" so projects that used it still match
    id: 'builtin-gold',
    name: 'Default',
    builtIn: true,
    lyrics: {
      ...FITTO_LYRICS,
      fontFamily: 'Noto Sans HK',
      fontWeight: 700,
      unsung: { fill: '#FFFFFF', outline: '#3B2400', outlineWidth: 4 },
      sung: { fill: '#F2B620', outline: '#3B2400', outlineWidth: 4 }
    },
    countdown: { ...FITTO_COUNTDOWN, mode: 'seconds', look: { fill: '#F2B620', outline: '#3B2400', outlineWidth: 3 } },
    logo: { ...FITTO_LOGO, transition: 'fade', duration: 1.2, exit: 'fade', entries: [{ id: 'entry-1', in: 0.9, out: 3.1 }] }
  },
  {
    id: 'builtin-fitto',
    name: 'FITTO Karaoke Style',
    builtIn: true,
    lyrics: FITTO_LYRICS,
    countdown: FITTO_COUNTDOWN,
    logo: FITTO_LOGO
  }
];

export const DEFAULT_BACKGROUND: Background = {
  color: '#000000',
  imagePath: null,
  width: 1920,
  height: 1080,
  fps: 30
};

export const DEFAULT_EXPORT: Omit<ExportSettings, 'outputPath'> = {
  container: 'mp4',
  videoCodec: 'h264',
  encoder: 'libx264',
  quality: 18,
  speed: 'balanced',
  audioCodec: 'aac',
  audioBitrate: 256,
  sampleRate: 48000,
  height: 1080,
  fps: 30
};

export function cloneStyle(style: StyleProfile): StyleProfile {
  return JSON.parse(JSON.stringify(style)) as StyleProfile;
}

export function newId(prefix = ''): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return prefix + Date.now().toString(36) + rand;
}

export function emptyProject(name: string): Project {
  const now = new Date().toISOString();
  // new projects start with the Default style
  const base = BUILT_IN_STYLES.find((st) => st.id === DEFAULT_STYLE_ID) ?? BUILT_IN_STYLES[0]!;
  return {
    format: 'k-generator-project',
    version: 1,
    id: newId('p'),
    name,
    createdAt: now,
    updatedAt: now,
    video: null,
    background: { ...DEFAULT_BACKGROUND },
    tracks: [],
    masterGainDb: 0,
    lyrics: [],
    tempo: null,
    style: { ...cloneStyle(base), id: base.id },
    duration: 0
  };
}

/** Built-in styles keep their current name even in projects saved under an older one
 *  (FITTO classic is now FITTO Karaoke Style, Gold ballad is now Default). */
export function withCurrentName(style: StyleProfile): StyleProfile {
  const builtIn = BUILT_IN_STYLES.find((b) => b.id === style.id);
  return builtIn && style.name !== builtIn.name ? { ...style, name: builtIn.name } : style;
}

/** Brings a style from any older version up to date: current built-in names and logo entries. */
export function upgradeStyle(style: StyleProfile): StyleProfile {
  return withCurrentName({ ...style, logo: upgradeLogo(style.logo) });
}

/** A name that is safe to use as a file name on Windows and macOS. */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
}
