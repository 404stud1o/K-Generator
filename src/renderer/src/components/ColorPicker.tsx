import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../lib/i18n';
import { THEME_PRESETS } from '../lib/theme';
import { Icon } from './controls';

// The app's own colour picker, used instead of the system colour dialog:
// a saturation/brightness square, a hue bar, a hex box, an eyedropper and quick swatches.

type HSV = { h: number; s: number; v: number };

function hexToHsv(hex: string): HSV {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

function hsvToHex({ h, s, v }: HSV): string {
  const f = (n: number): number => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return '#' + [f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function normaliseHex(text: string): string | null {
  const v = text.trim().replace(/^([^#])/, '#$1').toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(v)) return v;
  if (/^#[0-9A-F]{3}$/.test(v)) return '#' + v.slice(1).split('').map((c) => c + c).join('');
  return null;
}

const RECENT_KEY = 'kg.recentColours';

function readRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string' && !!normaliseHex(c)).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function remember(hex: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([hex, ...readRecent().filter((c) => c !== hex)].slice(0, 8)));
  } catch {
    // not fatal
  }
}

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };

const WIDTH = 248;

export function ColorPicker({ value, onChange, label, onClose, anchor }: { value: string; onChange: (hex: string) => void; label: string; onClose: () => void; anchor: HTMLElement }) {
  const t = useT();
  const [hsv, setHsv] = useState<HSV>(() => hexToHsv(value));
  const [text, setText] = useState(value.toUpperCase());
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const start = useRef(value.toUpperCase());
  const recent = useRef(readRecent());

  // follow outside changes (undo, another control) unless they are our own echo
  useEffect(() => {
    if (value.toUpperCase() !== hsvToHex(hsv)) setHsv(hexToHsv(value));
    setText(value.toUpperCase());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const h = box.current?.offsetHeight ?? 320;
    const left = Math.max(8, Math.min(window.innerWidth - WIDTH - 8, r.right - WIDTH));
    setPos(r.bottom + 6 + h > window.innerHeight - 8 ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
    area.current?.focus();
  }, [anchor]);

  useEffect(() => {
    const away = (e: PointerEvent): void => {
      if (box.current?.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  const set = (next: HSV): void => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex);
    onChange(hex);
  };
  const pick = (hex: string): void => {
    setHsv(hexToHsv(hex));
    setText(hex);
    onChange(hex);
  };
  const close = (): void => {
    const hex = hsvToHex(hsv);
    if (hex !== start.current) remember(hex);
    onClose();
    anchor.focus();
  };

  const drag = (el: HTMLElement, e: React.PointerEvent, apply: (x: number, y: number) => void): void => {
    el.setPointerCapture(e.pointerId);
    const move = (cx: number, cy: number): void => {
      const r = el.getBoundingClientRect();
      apply(Math.min(1, Math.max(0, (cx - r.left) / r.width)), Math.min(1, Math.max(0, (cy - r.top) / r.height)));
    };
    move(e.clientX, e.clientY);
    const onMove = (ev: PointerEvent): void => move(ev.clientX, ev.clientY);
    const onUp = (): void => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const Dropper = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
  const hue = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const current = hsvToHex(hsv);
  const quick = [...new Set(['#FFFFFF', '#000000', ...THEME_PRESETS.map((p) => p.hex)])];

  return createPortal(
    <div
      ref={box}
      className="color-pop"
      role="dialog"
      aria-label={label}
      style={{ left: pos?.left ?? -9999, top: pos?.top, bottom: pos?.bottom, width: WIDTH, visibility: pos ? 'visible' : 'hidden' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <div
        ref={area}
        className="cp-area"
        style={{ backgroundColor: hue }}
        role="slider"
        tabIndex={0}
        aria-label={t('Saturation and brightness')}
        aria-valuetext={current}
        onPointerDown={(e) => drag(e.currentTarget, e, (x, y) => set({ h: hsv.h, s: x, v: 1 - y }))}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02;
          const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
          if (!d) return;
          e.preventDefault();
          set({ h: hsv.h, s: Math.min(1, Math.max(0, hsv.s + d[0]!)), v: Math.min(1, Math.max(0, hsv.v + d[1]!)) });
        }}
      >
        <span className="cp-thumb" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: current }} />
      </div>
      <div
        className="cp-hue"
        role="slider"
        tabIndex={0}
        aria-label={t('Hue')}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        onPointerDown={(e) => drag(e.currentTarget, e, (x) => set({ ...hsv, h: Math.min(359.9, x * 360) }))}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
          if (!d) return;
          e.preventDefault();
          set({ ...hsv, h: (hsv.h + d * (e.shiftKey ? 15 : 3) + 360) % 360 });
        }}
      >
        <span className="cp-thumb" style={{ left: `${(hsv.h / 360) * 100}%`, top: '50%', background: hue }} />
      </div>
      <div className="cp-row">
        <span className="cp-compare" aria-hidden>
          <span style={{ background: start.current }} title={t('Before')} />
          <span style={{ background: current }} />
        </span>
        <input
          className="cp-hex"
          value={text}
          maxLength={7}
          spellCheck={false}
          aria-label={t('Hex colour')}
          onChange={(e) => {
            setText(e.target.value);
            const hex = normaliseHex(e.target.value);
            if (hex && e.target.value.replace('#', '').length === 6) pick(hex);
          }}
          onBlur={() => {
            const hex = normaliseHex(text);
            if (hex) pick(hex);
            else setText(current);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const hex = normaliseHex(text);
              if (hex) pick(hex);
              close();
            }
          }}
        />
        {Dropper && (
          <button
            className="btn ghost icon-only small"
            aria-label={t('Pick a colour from the screen')}
            title={t('Pick a colour from the screen')}
            onClick={() => {
              void new Dropper()
                .open()
                .then((r) => pick(r.sRGBHex.toUpperCase()))
                .catch(() => undefined);
            }}
          >
            <Icon name="colorize" size={16} />
          </button>
        )}
      </div>
      <div className="cp-swatches" role="group" aria-label={t('Swatches')}>
        {[...quick, ...recent.current.filter((c) => !quick.includes(c))].slice(0, 16).map((c) => (
          <button key={c} className={'cp-swatch' + (c === current ? ' on' : '')} style={{ background: c }} title={c} aria-label={c} onClick={() => pick(c)} />
        ))}
      </div>
    </div>,
    anchor.closest('dialog') ?? document.body
  );
}
