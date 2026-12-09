import { useRef } from 'react';
import { LIMITS, useLayout, type PanelSizes } from '../lib/layout';
import { useT } from '../lib/i18n';

/**
 * A drag handle on a panel edge. `which` names the size it changes;
 * `sign` is +1 when dragging right/down grows the panel and -1 when it shrinks it.
 * Double-click puts the size back to its default. Arrow keys move it in 16 px steps.
 */
export function Splitter({ which, sign, label }: { which: keyof PanelSizes; sign: 1 | -1; label: string }) {
  const t = useT();
  const size = useLayout((s) => s[which]);
  const start = useRef<{ at: number; size: number } | null>(null);
  const vertical = which !== 'timeline';
  const pos = (e: React.PointerEvent): number => (vertical ? e.clientX : e.clientY);

  return (
    <div
      className={'splitter ' + (vertical ? 'splitter-x' : 'splitter-y') + ' splitter-' + which}
      role="separator"
      tabIndex={0}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={t(label)}
      aria-valuenow={size}
      aria-valuemin={LIMITS[which].min}
      aria-valuemax={LIMITS[which].max}
      title={t('Drag to resize. Double-click to reset.')}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { at: pos(e), size };
        document.documentElement.dataset.resizing = vertical ? 'x' : 'y';
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        useLayout.getState().resize({ [which]: start.current.size + sign * (pos(e) - start.current.at) });
      }}
      onPointerUp={() => {
        start.current = null;
        delete document.documentElement.dataset.resizing;
      }}
      onPointerCancel={() => {
        start.current = null;
        delete document.documentElement.dataset.resizing;
      }}
      onDoubleClick={() => useLayout.getState().reset(which)}
      onKeyDown={(e) => {
        const grow = vertical ? (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) : e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (!grow) return;
        e.preventDefault();
        e.stopPropagation();
        useLayout.getState().resize({ [which]: size + grow * sign * 16 });
      }}
    />
  );
}
