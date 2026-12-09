import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../lib/i18n';

/*
 * KeyTips: tap Alt (Option on a Mac) on its own, or press F10, and every control you can reach
 * gets a letter badge. Type the letters to press that control; Esc steps back, a second tap of
 * Alt or a mouse click leaves. Tabs and menus keep KeyTips on so you can carry on into them.
 */

type Tip = { el: HTMLElement; code: string; x: number; y: number };

const SELECTOR = [
  'button:not(:disabled)',
  '[role="tab"]',
  '[role="option"]:not([aria-disabled="true"])',
  '[role="separator"][tabindex]',
  '[role="slider"][tabindex]',
  'label.toggle:not(.is-disabled)',
  'input[type="range"]:not(:disabled)',
  'input:not([type]):not(:disabled)',
  'input[type="text"]:not(:disabled)',
  'input[type="search"]:not(:disabled)',
  'textarea:not(:disabled)',
  'a[href]'
].join(',');

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** where KeyTips look: an open dropdown, else the topmost open dialog, else the whole app */
function scope(): HTMLElement {
  const dd = document.querySelector<HTMLElement>('.dropdown, .color-pop, .menu[role="menu"]');
  if (dd) return dd;
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')];
  return dialogs[dialogs.length - 1] ?? document.body;
}

function nameOf(el: HTMLElement): string {
  return (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim();
}

function visible(el: HTMLElement): { x: number; y: number } | null {
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return null;
  const cx = Math.min(window.innerWidth - 2, Math.max(1, r.left + r.width / 2));
  const cy = Math.min(window.innerHeight - 2, Math.max(1, r.top + r.height / 2));
  if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return null;
  // hidden behind a scroll edge or another layer?
  const hit = document.elementFromPoint(cx, cy);
  if (!hit || !(el === hit || el.contains(hit) || hit.contains(el))) return null;
  // keep the label readable: toggles get the badge on their switch, wide controls at their
  // right end (clear of the text), small ones on their bottom edge
  if (el.matches('label.toggle')) return { x: r.left + 15, y: r.top + r.height / 2 };
  if (r.width >= 120) return { x: r.right - 44, y: r.top + r.height / 2 };
  return { x: r.left + r.width / 2, y: r.bottom - 2 };
}

/** gives each control a code, preferring the first letter of its name */
function assign(els: HTMLElement[]): Map<HTMLElement, string> {
  const out = new Map<HTMLElement, string>();
  const used = new Set<string>();
  const initial = (el: HTMLElement): string => (nameOf(el).toUpperCase().match(/[A-Z]/)?.[0] ?? 'X');
  if (els.length <= LETTERS.length) {
    const rest: HTMLElement[] = [];
    for (const el of els) {
      const letters = [...new Set(nameOf(el).toUpperCase().replace(/[^A-Z]/g, ''))];
      const pick = letters.find((l) => !used.has(l));
      if (pick) {
        used.add(pick);
        out.set(el, pick);
      } else rest.push(el);
    }
    for (const el of rest) {
      const pick = [...LETTERS].find((l) => !used.has(l))!;
      used.add(pick);
      out.set(el, pick);
    }
    return out;
  }
  // more controls than letters: two letters each, the first from the name where possible
  const count = new Map<string, number>();
  for (const el of els) {
    let first = initial(el);
    let n = count.get(first) ?? 0;
    if (n >= LETTERS.length) {
      first = [...LETTERS].find((l) => (count.get(l) ?? 0) < LETTERS.length)!;
      n = count.get(first) ?? 0;
    }
    count.set(first, n + 1);
    out.set(el, first + LETTERS[n]);
  }
  return out;
}

function collect(): Tip[] {
  const root = scope();
  const els = [...root.querySelectorAll<HTMLElement>(SELECTOR)].filter((el) => !el.closest('.keytips, [inert], [aria-hidden="true"]') && !el.matches('.slider-value .num'));
  const shown: { el: HTMLElement; x: number; y: number }[] = [];
  for (const el of els) {
    const p = visible(el);
    if (p) shown.push({ el, ...p });
  }
  const codes = assign(shown.map((s) => s.el));
  return shown.map((s) => ({ ...s, code: codes.get(s.el)! }));
}

function press(el: HTMLElement): 'stay' | 'leave' | 'maybe' {
  if (el.matches('label.toggle')) {
    el.querySelector('input')?.click();
    return 'leave';
  }
  if (el.matches('input, textarea, [role="separator"], [role="slider"]')) {
    el.focus();
    if (el instanceof HTMLInputElement && el.type !== 'range') el.select();
    return 'leave';
  }
  el.focus();
  el.click();
  // tabs and menus keep KeyTips going; for other buttons it depends on whether a dialog opened
  return el.matches('[role="tab"], [aria-haspopup]') ? 'stay' : 'maybe';
}

export function KeyTips() {
  const t = useT();
  const [tips, setTips] = useState<Tip[] | null>(null);
  const [typed, setTyped] = useState('');
  const state = useRef({ altDown: false, combo: false, tips: null as Tip[] | null, typed: '' });
  state.current.tips = tips;
  state.current.typed = typed;

  useEffect(() => {
    const open = (): void => {
      setTyped('');
      setTips(collect());
    };
    const close = (): void => {
      setTips(null);
      setTyped('');
    };
    const rescan = (): void => {
      // let the tab switch or menu open before reading the screen again
      setTimeout(() => {
        if (state.current.tips) open();
      }, 160);
    };

    const down = (e: KeyboardEvent): void => {
      const s = state.current;
      if (e.key === 'Alt') {
        if (!e.repeat) {
          s.altDown = true;
          s.combo = false;
        }
        e.preventDefault();
        return;
      }
      if (s.altDown) s.combo = true;
      if (e.key === 'F10' && !e.shiftKey) {
        e.preventDefault();
        if (s.tips) close();
        else open();
        return;
      }
      if (!s.tips) return;
      // KeyTips are up: they get the keyboard
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        if (s.typed) setTyped('');
        else close();
        return;
      }
      if (e.key === 'Backspace') {
        setTyped(s.typed.slice(0, -1));
        return;
      }
      const ch = e.key.toUpperCase();
      if (!/^[A-Z]$/.test(ch)) return;
      const next = s.typed + ch;
      const matches = s.tips.filter((tip) => tip.code.startsWith(next));
      if (!matches.length) return;
      const exact = matches.find((tip) => tip.code === next);
      if (exact && matches.length === 1) {
        const before = scope();
        const result = press(exact.el);
        if (result === 'stay') {
          setTyped('');
          rescan();
        } else {
          close();
          if (result === 'maybe')
            setTimeout(() => {
              if (scope() !== before) open();
            }, 220);
        }
        return;
      }
      setTyped(next);
    };
    const up = (e: KeyboardEvent): void => {
      const s = state.current;
      if (e.key !== 'Alt') return;
      e.preventDefault();
      const tapped = s.altDown && !s.combo;
      s.altDown = false;
      if (!tapped) return;
      if (s.tips) close();
      else open();
    };
    const leave = (): void => {
      state.current.altDown = false;
      if (state.current.tips) close();
    };
    const onPointer = (e: PointerEvent): void => {
      if (state.current.altDown) state.current.combo = true;
      if (state.current.tips) leave();
      void e;
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('blur', leave);
    window.addEventListener('resize', leave);
    window.addEventListener('wheel', leave, { passive: true });
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('blur', leave);
      window.removeEventListener('resize', leave);
      window.removeEventListener('wheel', leave);
    };
  }, []);

  if (!tips) return null;
  const host = scope().closest('dialog') ?? document.body;
  const mac = navigator.platform.toLowerCase().includes('mac');
  return createPortal(
    <div className="keytips" aria-live="polite">
      {tips
        .filter((tip) => tip.code.startsWith(typed))
        .map((tip) => (
          <span key={tip.code} className="keytip" style={{ left: tip.x, top: tip.y }}>
            <b>{typed}</b>
            {tip.code.slice(typed.length)}
          </span>
        ))}
      <div className="keytips-hint">{t(mac ? 'Type the letters to choose. Esc goes back, Option leaves.' : 'Type the letters to choose. Esc goes back, Alt leaves.')}</div>
    </div>,
    host
  );
}
