import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ColorPicker, normaliseHex } from './ColorPicker';
import { t } from '../lib/i18n';
import { formatClock, parseClock } from '@shared/logo';

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id} title={hint}>
        {label}
      </label>
      <div className="field-body" id={id}>
        {children}
      </div>
    </div>
  );
}

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  digits?: number;
  hint?: string;
  onChange: (v: number) => void;
}) {
  const { label, value, min, max, step = 1, unit = '', digits = 0, hint, onChange } = props;
  const [text, setText] = useState(value.toFixed(digits));
  useEffect(() => setText(value.toFixed(digits)), [value, digits]);
  const pct = ((value - min) / (max - min)) * 100;
  const commitText = (): void => {
    const v = Number(text);
    if (!Number.isFinite(v)) setText(value.toFixed(digits));
    else if (v !== value) onChange(Math.min(max * 4, Math.max(min, v)));
  };
  return (
    <div className="slider" title={hint}>
      <div className="slider-top">
        <span className="slider-label">{titleCase(label)}</span>
        <span className="slider-value">
          <input
            className="num"
            value={text}
            inputMode="decimal"
            onChange={(e) => setText(e.target.value)}
            onBlur={commitText}
            onKeyDown={(e) => {
              // Enter applies the number straight away, then leaves the box
              if (e.key === 'Enter') {
                commitText();
                (e.target as HTMLInputElement).blur();
              }
            }}
            aria-label={label}
          />
          <span className="unit">{unit}</span>
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        style={{ ['--fill' as string]: `${Math.min(100, Math.max(0, pct))}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
    </div>
  );
}

/** A typed time like the boxes in an editor's inspector: m:ss.ss, Enter to apply, Esc to undo,
 *  arrow keys nudge by a tenth of a second (Shift for a whole second). The diamond button takes the playhead time. */
export function TimeField(props: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  onPlayhead: () => void;
  emptyText?: string; // shown when the value is null; clearing the box is only allowed when set
}) {
  const { label, value, onChange, onPlayhead, emptyText } = props;
  const shown = value === null ? '' : formatClock(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const commit = (): void => {
    if (!text.trim() && emptyText !== undefined) {
      if (value !== null) onChange(null);
      return;
    }
    const v = parseClock(text);
    if (v === undefined) setText(shown);
    else if (v !== value) onChange(v);
    else setText(shown);
  };
  return (
    <div className="time-field">
      <span className="slider-label">{titleCase(label)}</span>
      <input
        className="num time-box"
        value={text}
        placeholder={emptyText}
        inputMode="decimal"
        spellCheck={false}
        aria-label={label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          const box = e.target as HTMLInputElement;
          if (e.key === 'Enter') {
            commit();
            box.blur();
          } else if (e.key === 'Escape') {
            setText(shown);
            e.stopPropagation();
            setTimeout(() => box.blur());
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const step = (e.shiftKey ? 1 : 0.1) * (e.key === 'ArrowUp' ? 1 : -1);
            const base = parseClock(text) ?? value ?? 0;
            onChange(Math.max(0, Math.round((base + step) * 100) / 100));
          }
        }}
      />
      <button className="btn ghost small icon-only" title={t('Set to the playhead position')} aria-label={t('Set {label} to the playhead position', { label })} onClick={onPlayhead}>
        <Icon name="keyframe" size={14} />
      </button>
    </div>
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value.toUpperCase());
  const [open, setOpen] = useState(false);
  const swatch = useRef<HTMLButtonElement>(null);
  useEffect(() => setText(value.toUpperCase()), [value]);
  return (
    <div className="color-field">
      <span className="slider-label">{titleCase(label)}</span>
      <span className="color-input">
        <button
          ref={swatch}
          type="button"
          className="color-swatch"
          style={{ background: value }}
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        />
        <input
          className="hex"
          value={text}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const v = normaliseHex(text);
            if (v) onChange(v);
            else setText(value.toUpperCase());
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          aria-label={label + ' hex'}
        />
      </span>
      {open && swatch.current && <ColorPicker value={value} label={label} anchor={swatch.current} onChange={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}

const MINOR = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'on', 'at', 'to', 'from', 'by', 'of', 'in', 'with', 'per', 'via', 'as']);
const UNIT = /^(\d[\d.,]*|kbps|fps|khz|px|ms|mb|\d+p|\d+k)$/i;

/** Title case for option labels; acronyms, units and Chinese text are left alone. */
export function titleCase(label: string): string {
  const words = label.split(/(\s+)/);
  const last = words.length - 1;
  return words
    .map((w, i) => {
      if (/^\s+$/.test(w) || !w) return w;
      const core = w.replace(/^[^\p{L}\p{N}]+/u, '');
      const lead = w.slice(0, w.length - core.length);
      if (!core || /[A-Z]/.test(core.slice(1)) || UNIT.test(core.replace(/[^\p{L}\p{N}.]/gu, ''))) return w;
      const bare = core.replace(/[^\p{L}]/gu, '').toLowerCase();
      if (i !== 0 && i !== last && MINOR.has(bare) && !/^\(/.test(w)) return lead + core.toLowerCase();
      // hyphenated words take a capital on every part: Add-On, Auto-Detect
      return lead + core.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('-');
    })
    .join('');
}

export interface Option<T> {
  value: T;
  label: string;
  disabled?: boolean;
  group?: string;
  font?: string; // render the label in this font (font picker)
}

/** App-styled dropdown (no native OS menu). Keyboard: arrows, Home/End, Enter, Escape, type to jump. */
export function Select<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  searchable,
  allowCustom
}: {
  label?: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
  disabled?: boolean;
  searchable?: boolean;
  allowCustom?: boolean; // searchable only: Enter on unmatched text uses the typed value
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean; max: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const id = useId();
  const current = options.find((o) => o.value === value);
  const shown = searchable && query ? options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase())) : options;

  const place = (): void => {
    const r = trigger.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 220 && above > below;
    setPos({ left: r.left, top: up ? r.top - 4 : r.bottom + 4, width: Math.max(r.width, 160), up, max: Math.min(320, up ? above : below) });
  };

  const openMenu = (): void => {
    if (disabled) return;
    place();
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };

  const choose = (o: Option<T> | undefined): void => {
    if (!o || o.disabled) return;
    onChange(o.value);
    setOpen(false);
    trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: Event): void => {
      if (list.current?.contains(e.target as Node) || trigger.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const reposition = (): void => place();
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const move = (dir: 1 | -1): void => {
    if (!shown.length) return;
    let i = active;
    for (let n = 0; n < shown.length; n++) {
      i = (i + dir + shown.length) % shown.length;
      if (!shown[i]!.disabled) break;
    }
    setActive(i);
  };

  const onKey = (e: React.KeyboardEvent): void => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(shown.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
      else if (allowCustom && query.trim()) {
        onChange(query.trim() as T);
        setOpen(false);
      }
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false);
    } else if (!searchable && e.key.length === 1) {
      const now = performance.now();
      typed.current = { text: (now - typed.current.at < 600 ? typed.current.text : '') + e.key.toLowerCase(), at: now };
      const i = shown.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  };

  let lastGroup: string | undefined;
  const menu =
    open && pos
      ? createPortal(
          <div
            ref={list}
            className={'dropdown' + (pos.up ? ' up' : '')}
            style={{ left: pos.left, width: pos.width, maxHeight: pos.max, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
            onKeyDown={onKey}
          >
            {searchable && (
              <input
                className="dropdown-search"
                autoFocus
                value={query}
                placeholder={allowCustom ? t('Search or type a name') : t('Search')}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                aria-controls={id}
              />
            )}
            <div className="dropdown-list" role="listbox" id={id} aria-label={label}>
              {shown.map((o, i) => {
                const head = o.group !== undefined && o.group !== lastGroup ? o.group : null;
                lastGroup = o.group;
                return (
                  <div key={String(o.value)}>
                    {head && <div className="dropdown-group">{titleCase(head)}</div>}
                    <div
                      role="option"
                      data-index={i}
                      aria-selected={o.value === value}
                      aria-disabled={o.disabled}
                      className={'dropdown-option' + (i === active ? ' active' : '') + (o.value === value ? ' selected' : '') + (o.disabled ? ' disabled' : '')}
                      style={o.font ? { fontFamily: `"${o.font}", var(--ui-font)` } : undefined}
                      onPointerEnter={() => setActive(i)}
                      onClick={() => choose(o)}
                    >
                      <span className="one-line">{o.font ? o.label : titleCase(o.label)}</span>
                      {o.value === value && <Icon name="check" size={16} />}
                    </div>
                  </div>
                );
              })}
              {!shown.length && <div className="dropdown-empty">{allowCustom && query.trim() ? t('Press Enter to use “{name}”', { name: query.trim() }) : t('No matches')}</div>}
            </div>
          </div>,
          // a modal <dialog> sits in the top layer, so menus opened inside one must live inside it
          trigger.current?.closest('dialog') ?? document.body
        )
      : null;

  const control = (
    <>
      <button
        ref={trigger}
        type="button"
        className={'select' + (open ? ' open' : '')}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        style={current?.font ? { fontFamily: `"${current.font}", var(--ui-font)` } : undefined}
      >
        <span className="one-line">{current ? (current.font ? current.label : titleCase(current.label)) : String(value)}</span>
        <Icon name="expand" size={18} />
      </button>
      {menu}
    </>
  );
  if (!label) return control;
  return (
    <div className="select-field">
      <span className="slider-label">{titleCase(label)}</span>
      {control}
    </div>
  );
}

export function Toggle({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className={'toggle' + (disabled ? ' is-disabled' : '')} title={hint}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden />
      <span>{label}</span>
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="segmented" role="radiogroup" aria-label={label} style={{ ['--n' as string]: options.length, ['--i' as string]: idx }}>
      <span className="segmented-thumb" aria-hidden />
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {titleCase(o.label)}
        </button>
      ))}
    </div>
  );
}

export function Group({ title, meta, children, defaultOpen = true, aside }: { title: string; meta?: string; children: ReactNode; defaultOpen?: boolean; aside?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={'group' + (open ? ' open' : '')}>
      <header className="group-head">
        <button className="group-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon name="chevron" size={16} />
          {title}
          {meta && <span className="group-meta">{meta}</span>}
        </button>
        {aside}
      </header>
      <div className="group-body">
        <div className="group-inner">{children}</div>
      </div>
    </section>
  );
}

/** A progress bar drawn like a karaoke lyric: white text wiped to the sung colour. */
export function WipeBar({ fraction, label }: { fraction: number; label: string }) {
  const known = fraction >= 0;
  const pct = known ? Math.round(Math.min(1, fraction) * 100) : 0;
  return (
    <div className={'wipebar' + (known ? '' : ' indeterminate')} role="progressbar" aria-valuenow={known ? pct : undefined} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <span className="wipe-text">{label}</span>
      <span className="wipe-text sung" style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }} aria-hidden>
        {label}
      </span>
      <span className="wipe-pct">{known ? `${pct}%` : ''}</span>
    </div>
  );
}

export function useRaf(cb: () => void, active = true): void {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!active) return;
    let id = 0;
    const loop = (): void => {
      ref.current();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active]);
}

// Material Symbols (Rounded) from google/material-design-icons, stored in assets/icons.
const ICONS = import.meta.glob('../../../../assets/icons/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const ICON_SVG: Record<string, string> = Object.fromEntries(
  Object.entries(ICONS).map(([path, svg]) => [
    path.split('/').pop()!.replace('.svg', ''),
    svg.replace(/<svg[^>]*>/, '').replace('</svg>', '')
  ])
);

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 -960 960 960" fill="currentColor" aria-hidden className="icon" dangerouslySetInnerHTML={{ __html: ICON_SVG[name] ?? '' }} />;
}
