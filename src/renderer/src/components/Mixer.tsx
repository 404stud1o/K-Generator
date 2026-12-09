import { useRef } from 'react';
import type { AudioTrack } from '@shared/types';
import { updateTrack, useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { player } from '../lib/player';
import { removeTrack } from '../lib/actions';
import { Icon, useRaf } from './controls';

const toDb = (peak: number): number => (peak <= 0.00001 ? -60 : Math.max(-60, 20 * Math.log10(peak)));
const meterPct = (db: number): number => Math.max(0, Math.min(100, ((db + 60) / 66) * 100));

function Meter({ id }: { id: string }) {
  const bar = useRef<HTMLSpanElement>(null);
  const hold = useRef(-60);
  useRaf(() => {
    const db = toDb(player.level(id));
    hold.current = Math.max(db, hold.current - 1.2);
    if (bar.current) bar.current.style.transform = `scaleX(${meterPct(hold.current) / 100})`;
  });
  return (
    <span className="meter" aria-hidden>
      <span ref={bar} className="meter-fill" />
    </span>
  );
}

function Fader({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="fader">
      <input
        type="range"
        min={-60}
        max={12}
        step={0.5}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(0)}
        aria-label={label}
        style={{ ['--fill' as string]: `${((value + 60) / 72) * 100}%` }}
      />
      <span className="fader-db">{value <= -60 ? '−∞' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`} dB</span>
    </div>
  );
}

function Strip({ track }: { track: AudioTrack }) {
  const t = useT();
  const key = 'trk-' + track.id;
  const commit = (patch: Partial<AudioTrack>): void => useStore.getState().commit((p) => ({ ...p, tracks: p.tracks.map((x) => (x.id === track.id ? { ...x, ...patch } : x)) }), { key: key + Object.keys(patch).join() });
  return (
    <div className={'strip' + (track.muted ? ' muted' : '')}>
      <div className="strip-head">
        <span className="strip-name" title={track.path}>
          {track.kind === 'video' ? t('Video audio') : t(track.name)}
        </span>
        <button className={'chip' + (track.muted ? ' on mute' : '')} onClick={() => updateTrack(track.id, { muted: !track.muted })} aria-pressed={track.muted} title={t('Mute')}>
          M
        </button>
        <button className={'chip' + (track.solo ? ' on solo' : '')} onClick={() => updateTrack(track.id, { solo: !track.solo })} aria-pressed={track.solo} title={t('Solo')}>
          S
        </button>
        {track.kind !== 'video' && (
          <button className="btn ghost icon-only small" onClick={() => removeTrack(track.id)} aria-label={t('Remove track')}>
            <Icon name="trash" size={14} />
          </button>
        )}
      </div>
      <Meter id={track.id} />
      <Fader value={track.gainDb} onChange={(v) => commit({ gainDb: v })} label={t('Volume')} />
      <label className="offset">
        <span className="offset-label">{t('Offset')}</span>
        <input
          type="number"
          step={10}
          value={Math.round(track.offset * 1000)}
          onChange={(e) => commit({ offset: Number(e.target.value) / 1000 })}
          aria-label={t('Offset in milliseconds')}
        />
        <span className="unit">ms</span>
      </label>
    </div>
  );
}

export function Mixer() {
  const t = useT();
  const tracks = useStore((s) => s.project.tracks);
  const master = useStore((s) => s.project.masterGainDb);
  return (
    <div className="mixer">
      {tracks.length === 0 && <p className="empty clamp-3">{t('Tracks you add appear here with their own fader.')}</p>}
      {tracks.map((tr) => (
        <Strip key={tr.id} track={tr} />
      ))}
      <div className="strip master">
        <div className="strip-head">
          <span className="strip-name">{t('Master')}</span>
        </div>
        <Meter id="master" />
        <Fader value={master} onChange={(v) => useStore.getState().commit((p) => ({ ...p, masterGainDb: v }), { key: 'master' })} label={t('Master volume')} />
      </div>
    </div>
  );
}
