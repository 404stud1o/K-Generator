import { useEffect, useState } from 'react';
import type { Anchor, Easing, LogoEntry, LogoExit, LogoTransition, Side, StyleProfile, TextLook } from '@shared/types';
import { entryLength, entryWindow, newEntry, overlappingEntries, round2 } from '@shared/logo';
import { BUILT_IN_STYLES, cloneStyle } from '@shared/defaults';
import { updateStyle, useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { kg } from '../lib/api';
import { player } from '../lib/player';
import { deleteStyle, exportStyle, importStyle, saveStyleAs, updateSavedStyle } from '../lib/actions';
import { ColorField, Group, Icon, Segmented, Select, Slider, TimeField, Toggle } from './controls';
import { LyricsEditor } from './LyricsEditor';
import { MAX_BPM, MIN_BPM } from '@shared/tempo';

const BUNDLED_FONTS = ['Noto Serif HK', 'Noto Sans HK', 'Outfit'];

function useFontFamilies(): string[] {
  const [fams, setFams] = useState<string[]>(BUNDLED_FONTS);
  useEffect(() => {
    if (!window.queryLocalFonts) return;
    window
      .queryLocalFonts()
      .then((list) => {
        const set = new Set(list.map((f) => f.family));
        setFams([...BUNDLED_FONTS, ...[...set].filter((f) => !BUNDLED_FONTS.includes(f)).sort((a, b) => a.localeCompare(b))]);
      })
      .catch(() => undefined);
  }, []);
  return fams;
}

export function Inspector() {
  const t = useT();
  const tab = useStore((s) => s.inspectorTab);
  const set = (v: typeof tab): void => useStore.getState().set({ inspectorTab: v });
  // the name being typed for Save as…; the style picker stays pinned, its buttons scroll with the settings
  const [naming, setNaming] = useState<string | null>(null);
  return (
    <aside className="inspector">
      <div className="tabs" role="tablist">
        {(
          [
            ['style', 'Styles'],
            ['countdown', 'Countdown'],
            ['logo', 'Logo'],
            ['lyrics', 'Lyrics']
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => set(id)}>
            {t(label)}
          </button>
        ))}
      </div>
      {tab !== 'lyrics' && <ProfileBar naming={naming} setNaming={setNaming} />}
      <div className="inspector-scroll">
        {tab !== 'lyrics' && <ProfileActions onSaveAs={setNaming} />}
        {tab === 'style' && <LyricsLook />}
        {tab === 'countdown' && <CountdownPanel />}
        {tab === 'logo' && <LogoPanel />}
        {tab === 'lyrics' && <LyricsEditor />}
      </div>
    </aside>
  );
}

function useProfiles() {
  const style = useStore((s) => s.project.style);
  const users = useStore((s) => s.userStyles);
  return { style, users, all: [...BUILT_IN_STYLES, ...users] as StyleProfile[], isUser: users.some((u) => u.id === style.id) };
}

/** The pinned style picker (or the name box while saving a new style). */
function ProfileBar({ naming, setNaming }: { naming: string | null; setNaming: (v: string | null) => void }) {
  const t = useT();
  const { style, users, all } = useProfiles();
  const apply = (id: string): void => {
    const s = all.find((x) => x.id === id);
    if (!s) return;
    // keep the project's logo image and its entry times (they belong to the song) when switching looks
    const current = useStore.getState().project.style.logo;
    const next = cloneStyle(s);
    if (!next.logo.imagePath && current.imagePath) next.logo = { ...next.logo, imagePath: current.imagePath, enabled: true };
    next.logo.entries = current.entries.map((e) => ({ ...e }));
    useStore.getState().commit((p) => ({ ...p, style: next }));
  };
  return (
    <div className="profile-bar">
      {naming === null ? (
        <Select
          label={t('Style profile')}
          value={all.some((s) => s.id === style.id) ? style.id : ''}
          options={[
            ...(all.some((s) => s.id === style.id) ? [] : [{ value: '', label: t('Custom (not saved)') }]),
            ...BUILT_IN_STYLES.map((s) => ({ value: s.id, label: t(s.name) })),
            ...users.map((s) => ({ value: s.id, label: s.name }))
          ]}
          onChange={apply}
        />
      ) : (
        <form
          className="naming"
          onSubmit={(e) => {
            e.preventDefault();
            if (naming.trim()) void saveStyleAs(naming.trim()).then(() => setNaming(null));
          }}
        >
          <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} aria-label={t('Style name')} />
          <button className="btn small primary w-64" type="submit">
            {t('Save')}
          </button>
          <button className="btn small ghost w-64" type="button" onClick={() => setNaming(null)}>
            {t('Cancel')}
          </button>
        </form>
      )}
    </div>
  );
}

/** Save as…, Update, Delete, Import and Share: at the top of the settings, scrolling with them. */
function ProfileActions({ onSaveAs }: { onSaveAs: (name: string) => void }) {
  const t = useT();
  const { style, isUser } = useProfiles();
  return (
    <div className="profile-actions scrolling">
      <button className="btn small w-88" onClick={() => onSaveAs(isUser ? style.name + ' 2' : t('My style'))}>
        {t('Save as…')}
      </button>
      {isUser && (
        <>
          <button className="btn small w-72" onClick={() => void updateSavedStyle()}>
            {t('Update')}
          </button>
          <button className="btn ghost small icon-only" aria-label={t('Delete style')} onClick={() => void deleteStyle(style.id, style.name)}>
            <Icon name="trash" size={14} />
          </button>
        </>
      )}
      <button className="btn small w-72" onClick={() => void importStyle()}>
        {t('Import')}
      </button>
      <button className="btn small w-72" onClick={() => void exportStyle()}>
        {t('Share')}
      </button>
    </div>
  );
}

function LookFields({ look, onChange, prefix, showOutline = true }: { look: TextLook; onChange: (l: TextLook) => void; prefix: string; showOutline?: boolean }) {
  const t = useT();
  return (
    <div className="look">
      <ColorField label={t('Fill')} value={look.fill} onChange={(v) => onChange({ ...look, fill: v })} />
      {showOutline && <ColorField label={t('Outline')} value={look.outline} onChange={(v) => onChange({ ...look, outline: v })} />}
      {showOutline && <Slider label={t('Outline width')} value={look.outlineWidth} min={0} max={14} step={0.5} digits={1} unit="px" onChange={(v) => onChange({ ...look, outlineWidth: v })} hint={prefix} />}
    </div>
  );
}

function LyricsLook() {
  const t = useT();
  const L = useStore((s) => s.project.style.lyrics);
  const fams = useFontFamilies();
  const up = (patch: Partial<typeof L>, key: string): void => updateStyle((s) => ({ ...s, lyrics: { ...s.lyrics, ...patch } }), 'ly-' + key);
  return (
    <>
      <Group title={t('Font')}>
        <Select
          label={t('Typeface')}
          value={L.fontFamily}
          searchable
          allowCustom
          options={(fams.includes(L.fontFamily) ? fams : [L.fontFamily, ...fams]).map((f) => ({ value: f, label: f, font: f }))}
          onChange={(v) => up({ fontFamily: v }, 'font')}
        />
        <Select
          label={t('Weight')}
          value={L.fontWeight}
          options={[300, 400, 500, 600, 700, 800, 900].map((w) => ({ value: w, label: String(w) }))}
          onChange={(v) => up({ fontWeight: v }, 'weight')}
        />
        <Slider label={t('Size')} value={L.fontSize} min={30} max={200} unit="px" onChange={(v) => up({ fontSize: v }, 'size')} hint={t('Measured on a 1080p frame and scaled to the export size.')} />
        <Slider label={t('Letter spacing')} value={L.letterSpacing} min={-10} max={40} step={0.5} digits={1} unit="px" onChange={(v) => up({ letterSpacing: v }, 'ls')} />
        <Slider label={t('Gap between lines')} value={L.lineGap} min={0} max={240} unit="px" onChange={(v) => up({ lineGap: v }, 'gap')} />
      </Group>
      <Group title={t('Colours')}>
        <h4 className="sub-head">{t('Before It Is Sung')}</h4>
        <LookFields look={L.unsung} onChange={(l) => up({ unsung: l }, 'unsung')} prefix="unsung" />
        <h4 className="sub-head">{t('Sung')}</h4>
        <LookFields look={L.sung} onChange={(l) => up({ sung: l }, 'sung')} prefix="sung" />
        <Slider label={t('Text opacity')} value={Math.round(L.opacity * 100)} min={0} max={100} unit="%" onChange={(v) => up({ opacity: v / 100 }, 'op')} />
      </Group>
      <Group title={t('Shadow')} defaultOpen={false}>
        <Toggle label={t('Drop shadow or glow')} checked={L.shadow.enabled} onChange={(v) => up({ shadow: { ...L.shadow, enabled: v } }, 'sh-on')} />
        {L.shadow.enabled && (
          <>
            <ColorField label={t('Colour')} value={L.shadow.color} onChange={(v) => up({ shadow: { ...L.shadow, color: v } }, 'sh-c')} />
            <Slider label={t('Blur')} value={L.shadow.blur} min={0} max={60} unit="px" onChange={(v) => up({ shadow: { ...L.shadow, blur: v } }, 'sh-b')} />
            <Slider label={t('Offset X')} value={L.shadow.offsetX} min={-30} max={30} unit="px" onChange={(v) => up({ shadow: { ...L.shadow, offsetX: v } }, 'sh-x')} />
            <Slider label={t('Offset Y')} value={L.shadow.offsetY} min={-30} max={30} unit="px" onChange={(v) => up({ shadow: { ...L.shadow, offsetY: v } }, 'sh-y')} />
            <Slider label={t('Strength')} value={Math.round(L.shadow.opacity * 100)} min={0} max={100} unit="%" onChange={(v) => up({ shadow: { ...L.shadow, opacity: v / 100 } }, 'sh-o')} />
          </>
        )}
      </Group>
      <Group title={t('Position')}>
        <Toggle
          label={t('Same left and right margin')}
          checked={L.linkMargins !== false}
          onChange={(v) => up(v ? { linkMargins: true, marginRight: L.marginLeft } : { linkMargins: false }, 'link')}
        />
        {L.linkMargins !== false ? (
          <Slider label={t('Left and right margin')} value={L.marginLeft} min={0} max={30} step={0.1} digits={1} unit="%" onChange={(v) => up({ marginLeft: v, marginRight: v }, 'mlr')} hint={t('Where the upper line starts and the lower line ends.')} />
        ) : (
          <>
            <Slider label={t('Left margin')} value={L.marginLeft} min={0} max={30} step={0.1} digits={1} unit="%" onChange={(v) => up({ marginLeft: v }, 'ml')} hint={t('Where the upper line starts.')} />
            <Slider label={t('Right margin')} value={L.marginRight} min={0} max={30} step={0.1} digits={1} unit="%" onChange={(v) => up({ marginRight: v }, 'mr')} hint={t('Where the lower line ends.')} />
          </>
        )}
        <Slider label={t('Bottom margin')} value={L.marginBottom} min={0} max={60} step={0.1} digits={1} unit="%" onChange={(v) => up({ marginBottom: v }, 'mb')} />
      </Group>
      <Group title={t('Timing')} defaultOpen={false}>
        <Slider label={t('Show before singing')} value={L.leadIn} min={0} max={8} step={0.1} digits={1} unit="s" onChange={(v) => up({ leadIn: v }, 'li')} hint={t('For the first line of a verse when the countdown is off.')} />
        <Slider label={t('Keep after singing')} value={L.hold} min={0} max={5} step={0.1} digits={1} unit="s" onChange={(v) => up({ hold: v }, 'ho')} />
        <Slider label={t('Pause that starts a new verse')} value={L.blockGap} min={1} max={20} step={0.5} digits={1} unit="s" onChange={(v) => up({ blockGap: v }, 'bg')} />
      </Group>
    </>
  );
}

function CountdownPanel() {
  const t = useT();
  const cd = useStore((s) => s.project.style.countdown);
  const up = (patch: Partial<typeof cd>, key: string): void => updateStyle((s) => ({ ...s, countdown: { ...s.countdown, ...patch } }), 'cd-' + key);
  return (
    <>
      <Group title={t('Countdown Dots')}>
        <Toggle label={t('Show a countdown before each verse')} checked={cd.enabled} onChange={(v) => up({ enabled: v }, 'on')} />
        <Segmented
          label={t('Count in')}
          value={cd.mode}
          options={[
            { value: 'beats', label: t('Beats') },
            { value: 'seconds', label: t('Seconds') }
          ]}
          onChange={(v) => up({ mode: v }, 'mode')}
        />
        {cd.mode === 'beats' && <TempoFields />}
        {cd.mode === 'seconds' && <Slider label={t('Seconds per dot')} value={cd.interval} min={0.25} max={3} step={0.05} digits={2} unit="s" onChange={(v) => up({ interval: v }, 'int')} />}
        <Slider label={t('Dots')} value={cd.count} min={1} max={8} onChange={(v) => up({ count: Math.round(v) }, 'n')} />
        <Slider label={t('Only after a pause of')} value={cd.minGap} min={1} max={20} step={0.5} digits={1} unit="s" onChange={(v) => up({ minGap: v }, 'gap')} />
      </Group>
      <Group title={t('Look')}>
        <LookFields look={cd.look} onChange={(l) => up({ look: l }, 'look')} prefix="countdown" />
        <Slider label={t('Opacity')} value={Math.round(cd.opacity * 100)} min={0} max={100} unit="%" onChange={(v) => up({ opacity: v / 100 }, 'op')} />
        <Slider label={t('Dot size')} value={cd.dotSize} min={8} max={140} unit="px" onChange={(v) => up({ dotSize: v }, 'size')} />
        <Slider label={t('Space between dots')} value={cd.dotSpacing} min={0} max={120} unit="px" onChange={(v) => up({ dotSpacing: v }, 'sp')} />
        <Slider label={t('Space above the line')} value={cd.gapAboveLine} min={0} max={200} unit="px" onChange={(v) => up({ gapAboveLine: v }, 'above')} />
      </Group>
    </>
  );
}

/** Where the beat count comes from: the tempo Analyse found, or one typed in. */
function TempoFields() {
  const t = useT();
  const detected = useStore((s) => s.project.tempo);
  const mode = useStore((s) => s.project.tempoMode ?? 'detected');
  const manual = useStore((s) => s.project.manualTempo);
  const commit = useStore((s) => s.commit);
  const current = manual ?? { bpm: detected?.bpm ?? 120, firstBeat: detected?.beats[0] ?? 0 };
  const setManual = (patch: Partial<typeof current>, key: string): void =>
    commit((p) => ({ ...p, tempoMode: 'manual', manualTempo: { ...current, ...patch } }), { key: 'tempo-' + key });
  return (
    <>
      <Segmented
        label={t('Tempo')}
        value={mode}
        options={[
          { value: 'detected', label: t('Auto-Detect') },
          { value: 'manual', label: t('Manual') }
        ]}
        onChange={(v) => commit((p) => ({ ...p, tempoMode: v, manualTempo: v === 'manual' ? current : p.manualTempo }), { key: 'tempo-mode' })}
      />
      {mode === 'detected' ? (
        <p className={detected ? 'hint one-line' : 'hint clamp-2'}>
          {detected ? t('Following the detected tempo, {bpm} BPM.', { bpm: detected.bpm }) : t('No tempo yet. Run Analyse, or the dots fall back to seconds.')}
        </p>
      ) : (
        <>
          <Slider label={t('Tempo (BPM)')} value={current.bpm} min={MIN_BPM} max={MAX_BPM} step={0.1} digits={1} onChange={(v) => setManual({ bpm: Math.min(MAX_BPM, Math.max(MIN_BPM, v)) }, 'bpm')} />
          <div className="first-beat">
            <Slider label={t('First Beat')} value={current.firstBeat} min={0} max={Math.max(10, Math.ceil(current.firstBeat))} step={0.01} digits={2} unit="s" onChange={(v) => setManual({ firstBeat: Math.max(0, v) }, 'first')} />
            <button className="btn small w-120" title={t('Use the playhead position as the first beat')} onClick={() => setManual({ firstBeat: Math.round(player.now() * 100) / 100 }, 'first')}>
              {t('Use Playhead')}
            </button>
          </div>
        </>
      )}
    </>
  );
}

const TRANSITIONS: { value: LogoTransition; label: string }[] = [
  { value: 'swing', label: 'Swing across' },
  { value: 'slide', label: 'Slide in' },
  { value: 'fade', label: 'Fade in' },
  { value: 'zoom', label: 'Zoom in' },
  { value: 'flip', label: 'Flip in' },
  { value: 'drop', label: 'Drop and bounce' },
  { value: 'spin', label: 'Spin in' },
  { value: 'blur', label: 'Blur in' },
  { value: 'none', label: 'Cut in' }
];
const EXITS: { value: LogoExit; label: string }[] = [
  { value: 'fade', label: 'Fade out' },
  { value: 'slide', label: 'Slide out' },
  { value: 'swing', label: 'Swing out' },
  { value: 'zoom', label: 'Zoom out' },
  { value: 'cut', label: 'Cut out' }
];
const EASINGS: { value: Easing; label: string }[] = [
  { value: 'linear', label: 'Steady' },
  { value: 'easeOutSine', label: 'Gentle stop' },
  { value: 'easeOutCubic', label: 'Smooth stop' },
  { value: 'easeOutQuint', label: 'Quick, then settle' },
  { value: 'easeInOutCubic', label: 'Ease in and out' },
  { value: 'easeOutBack', label: 'Overshoot' },
  { value: 'easeOutBounce', label: 'Bounce' }
];
const ANCHORS: { value: Anchor; label: string }[] = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-centre', label: 'Top centre' },
  { value: 'top-right', label: 'Top right' },
  { value: 'centre', label: 'Centre' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' }
];
const SIDES: { value: Side; label: string }[] = [
  { value: 'right', label: 'Right' },
  { value: 'left', label: 'Left' },
  { value: 'top', label: 'Top' },
  { value: 'bottom', label: 'Bottom' }
];

function LogoPanel() {
  const t = useT();
  const lg = useStore((s) => s.project.style.logo);
  const up = (patch: Partial<typeof lg>, key: string): void => updateStyle((s) => ({ ...s, logo: { ...s.logo, ...patch } }), 'lg-' + key);
  const pick = async (): Promise<void> => {
    const [p] = await kg.dialog.image();
    if (p) up({ imagePath: p, enabled: true }, 'img');
  };
  const entries = lg.entries;
  const overlaps = new Set(overlappingEntries(lg));
  const setEntry = (e: LogoEntry, patch: Partial<LogoEntry>, key: string): void =>
    up({ entries: entries.map((x) => (x.id === e.id ? { ...x, ...patch } : x)) }, `${key}-${e.id}`);
  // moving In past Out carries Out along, so the entry keeps its length
  const setIn = (e: LogoEntry, v: number): void => setEntry(e, { in: round2(v), out: e.out !== null && v > e.out ? round2(v + (e.out - e.in)) : e.out }, 'in');
  const setOut = (e: LogoEntry, v: number | null): void => setEntry(e, { out: v === null ? null : round2(Math.max(e.in, v)) }, 'out');
  const replay = (e: LogoEntry): void => {
    player.seek(Math.max(0, e.in - 0.3));
    void player.play();
  };
  const addEntry = (): void => {
    const now = round2(player.now());
    const ends = entries.map((e) => entryWindow(lg, e)[1]);
    const busy = entries.some((e) => {
      const [from, to] = entryWindow(lg, e);
      return now >= from && now < to;
    });
    const at = busy ? Math.max(0, ...ends.filter(Number.isFinite)) + 1 : now;
    up({ entries: [...entries, newEntry(at, at + entryLength(lg) + 5)] }, 'add');
  };
  const songLength = useStore((s) => s.project.duration);
  // how long the logo stays, from the typed In to the typed Out (or the end of the song)
  const entrySpan = (e: LogoEntry): string | undefined => {
    const end = e.out ?? (songLength > 0 ? songLength : null);
    return end === null ? undefined : `${Math.max(0, end - e.in).toFixed(1)} s`;
  };
  const removeEntry = (e: LogoEntry): void => up({ entries: entries.filter((x) => x.id !== e.id) }, 'remove');
  return (
    <>
      <Group title={t('Image')}>
        <div className="logo-pick">
          {lg.imagePath ? (
            <>
              <span className="asset-name" title={lg.imagePath}>
                {lg.imagePath.split(/[\\/]/).pop()}
              </span>
              <button className="btn small w-72" onClick={() => void pick()}>
                {t('Replace')}
              </button>
              <button className="btn ghost small icon-only" aria-label={t('Remove logo')} onClick={() => up({ imagePath: null, enabled: false }, 'img')}>
                <Icon name="close" size={14} />
              </button>
            </>
          ) : (
            <button className="dropzone small" onClick={() => void pick()}>
              <Icon name="image" size={18} />
              <span>{t('Choose a logo image')}</span>
              <small className="one-line">{t('PNG with transparency works best.')}</small>
            </button>
          )}
        </div>
        <Toggle label={t('Show logo')} checked={lg.enabled} disabled={!lg.imagePath} onChange={(v) => up({ enabled: v }, 'on')} />
      </Group>
      <Group title={t('Style')}>
        <div className="style-head">
          <Select label={t('Entry')} value={lg.transition} options={TRANSITIONS.map((o) => ({ ...o, label: t(o.label) }))} onChange={(v) => up({ transition: v }, 'tr')} />
        </div>
        {(lg.transition === 'swing' || lg.transition === 'slide') && (
          <Select label={t('Direction')} value={lg.from} options={SIDES.map((o) => ({ ...o, label: t(o.label) }))} onChange={(v) => up({ from: v }, 'from')} />
        )}
        {lg.transition !== 'none' && lg.transition !== 'drop' && <Select label={t('Motion')} value={lg.easing} options={EASINGS.map((o) => ({ ...o, label: t(o.label) }))} onChange={(v) => up({ easing: v }, 'ease')} />}
        {lg.transition !== 'none' && <Slider label={t('Entry length')} value={lg.duration} min={0.1} max={10} step={0.1} digits={1} unit="s" onChange={(v) => up({ duration: v }, 'dur')} />}
        <div className="style-head exit">
          <Select label={t('Exit')} value={lg.exit} options={EXITS.map((o) => ({ ...o, label: t(o.label) }))} onChange={(v) => up({ exit: v }, 'exit')} />
        </div>
        {lg.exit !== 'cut' && <Slider label={t('Exit length')} value={lg.exitDuration} min={0.1} max={5} step={0.1} digits={1} unit="s" onChange={(v) => up({ exitDuration: v }, 'exd')} />}
      </Group>
      {entries.map((e, i) => (
        <Group
          key={e.id}
          title={t('Entry {n}', { n: i + 1 })}
          meta={entrySpan(e)}
          aside={
            <span className="group-actions">
              {lg.imagePath && (
                <button className="btn ghost small w-72" onClick={() => replay(e)}>
                  {t('Replay')}
                </button>
              )}
              {entries.length > 1 && (
                <button className="btn ghost small icon-only" title={t('Remove Entry {n}', { n: i + 1 })} aria-label={t('Remove Entry {n}', { n: i + 1 })} onClick={() => removeEntry(e)}>
                  <Icon name="close" size={14} />
                </button>
              )}
            </span>
          }
        >
          <div className="time-pair">
            <TimeField label={t('Enters At')} value={e.in} onChange={(v) => setIn(e, v ?? 0)} onPlayhead={() => setIn(e, player.now())} />
            <TimeField label={t('Exits At')} value={e.out} emptyText={t('End')} onChange={(v) => setOut(e, v)} onPlayhead={() => setOut(e, player.now())} />
          </div>
          {overlaps.has(i + 1) && <p className="hint clamp-2">{t('Starts before the previous entry has left, so two logos show at once.')}</p>}
        </Group>
      ))}
      <div className="add-entry">
        <button className="btn small" onClick={addEntry}>
          <Icon name="plus" size={14} />
          {t('Add Entry')}
        </button>
        <p className="hint">
          {t('Type times as minutes:seconds.')}
          <br />
          {t('Clear Exits At to keep the logo on until the end.')}
        </p>
      </div>
      <Group title={t('Placement')}>
        <Select label={t('Corner')} value={lg.anchor} options={ANCHORS.map((o) => ({ ...o, label: t(o.label) }))} onChange={(v) => up({ anchor: v }, 'anchor')} />
        <Slider label={t('Height')} value={lg.height} min={2} max={60} step={0.1} digits={1} unit="%" onChange={(v) => up({ height: v }, 'h')} />
        <Slider label={t('Side margin')} value={lg.marginX} min={0} max={30} step={0.1} digits={1} unit="%" onChange={(v) => up({ marginX: v }, 'mx')} />
        <Slider label={t('Top or bottom margin')} value={lg.marginY} min={0} max={30} step={0.1} digits={1} unit="%" onChange={(v) => up({ marginY: v }, 'my')} />
        <Slider label={t('Opacity')} value={Math.round(lg.opacity * 100)} min={0} max={100} unit="%" onChange={(v) => up({ opacity: v / 100 }, 'op')} />
      </Group>
    </>
  );
}
