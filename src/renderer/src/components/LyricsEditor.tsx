import { useEffect, useRef, useState } from 'react';
import type { Line } from '@shared/types';
import { lineEnd, lineStart, lineText, makeLine, retimeLine, sanitiseLines } from '@shared/lyrics';
import { setLyrics, useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { fmtTime } from '../lib/api';
import { player } from '../lib/player';
import { exportLyrics, pickLyrics } from '../lib/actions';
import { Icon } from './controls';

/** Applies edited text while keeping as much timing as possible. */
function applyText(old: Line[], text: string): Line[] {
  const rows = text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  if (rows.length === old.length) {
    return rows.map((r, i) => {
      const prev = old[i]!;
      if (lineText(prev).trim() === r) return prev;
      return { ...retimeLine({ ...prev, words: makeLine(r, 0, 1).words }, lineStart(prev), lineEnd(prev)), id: prev.id };
    });
  }
  // different line count: keep the overall span, give each line an even share
  const start = old.length ? lineStart(old[0]!) : 0;
  const end = old.length ? lineEnd(old[old.length - 1]!) : rows.length * 3;
  const step = (end - start) / Math.max(1, rows.length);
  return rows.map((r, i) => makeLine(r, start + i * step, start + (i + 0.9) * step));
}

export function LyricsEditor() {
  const t = useT();
  const lines = useStore((s) => s.project.lyrics);
  const selected = useStore((s) => s.selectedLine);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!selected || editing) return;
    listRef.current?.querySelector(`[data-id="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected, editing]);

  if (editing) {
    return (
      <div className="lyrics-edit">
        <p className="hint clamp-2">{t('One lyric line per row. Lines you do not change keep their timing.')}</p>
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoFocus aria-label={t('Lyrics')} />
        <div className="row-actions">
          <button
            className="btn primary w-88"
            onClick={() => {
              setLyrics(sanitiseLines(applyText(lines, draft)));
              setEditing(false);
            }}
          >
            {t('Apply')}
          </button>
          <button className="btn ghost w-88" onClick={() => setEditing(false)}>
            {t('Cancel')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="lyrics-panel">
      <div className="lyrics-tools">
        <button className="btn small w-88" onClick={() => void pickLyrics()}>
          <Icon name="text" size={14} /> {t('Import')}
        </button>
        <button
          className="btn small w-104"
          onClick={() => {
            setDraft(lines.map(lineText).join('\n'));
            setEditing(true);
          }}
        >
          {t('Edit text')}
        </button>
        <button className="btn ghost small w-56" disabled={!lines.length} title={t('Save the lyrics as an LRC file')} onClick={() => void exportLyrics('lrc')}>
          LRC
        </button>
        <button className="btn ghost small w-56" disabled={!lines.length} title={t('Save the lyrics as an SRT file')} onClick={() => void exportLyrics('srt')}>
          SRT
        </button>
      </div>
      {lines.length === 0 ? (
        <div className="empty-state">
          <p>{t('No lyrics yet.')}</p>
          <p className="hint clamp-3">{t('Import a lyrics file, type them in with Edit text, or run Analyse to write them from the singing.')}</p>
        </div>
      ) : (
        <ol className="line-list" ref={listRef}>
          {lines.map((l, i) => (
            <li key={l.id} data-id={l.id} className={l.id === selected ? 'on' : ''}>
              <button
                className="line-main"
                onClick={() => {
                  useStore.getState().select(l.id);
                  player.seek(Math.max(0, lineStart(l) - 1));
                }}
              >
                <span className="line-no">{i + 1}</span>
                <span className="line-text">{lineText(l)}</span>
                <span className="line-time">{fmtTime(lineStart(l))}</span>
              </button>
              <span className="line-tools">
                <button
                  className="btn ghost small w-88"
                  title={t('Spread the words evenly across this line')}
                  onClick={() => setLyrics(lines.map((x) => (x.id === l.id ? retimeLine(x, lineStart(x), lineEnd(x)) : x)))}
                >
                  {t('Even out')}
                </button>
                <button className="btn ghost small icon-only" aria-label={t('Delete line')} onClick={() => setLyrics(lines.filter((x) => x.id !== l.id))}>
                  <Icon name="trash" size={14} />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
