import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { kg, errText } from '../lib/api';
import { DEFAULT_THEME, THEME_PRESETS, applyTheme, type Appearance, type Surface } from '../lib/theme';
import { ColorField, Icon, Segmented, Select, Slider, Toggle } from './controls';
import { checkNow, restartToUpdate, startDownload, useUpdate } from '../lib/updates';
import type { ExportDefaults } from '@shared/types';
import { AUDIO_CODECS, CONTAINERS, FPS_OPTIONS, HEIGHTS, VIDEO_CODECS, container, isAudioOnly } from '@shared/formats';
import { FACTORY_DEFAULTS, fixCombo } from '../lib/exportPrefs';
import studioLogo from '../../../../assets/brand/logo_v2_1x1_circled.png';

export function setThemeColor(hex: string): void {
  useStore.getState().set({ themeColor: hex });
  applyTheme(hex, useStore.getState().appearance, useStore.getState().surface);
  void kg.settings.set({ themeColor: hex });
}

export function setAppearance(a: Appearance): void {
  useStore.getState().set({ appearance: a });
  applyTheme(useStore.getState().themeColor, a, useStore.getState().surface);
  void kg.settings.set({ appearance: a });
}

export function setSurface(v: Surface): void {
  useStore.getState().set({ surface: v });
  applyTheme(useStore.getState().themeColor, useStore.getState().appearance, v);
  void kg.settings.set({ surface: v });
}

export function setLocale(l: 'en-GB' | 'zh-HK'): void {
  useStore.getState().set({ locale: l });
  document.documentElement.lang = l;
  void kg.settings.set({ locale: l });
}

export function SettingsDialog() {
  const t = useT();
  const open = useStore((s) => s.settingsOpen);
  const theme = useStore((s) => s.themeColor);
  const appearance = useStore((s) => s.appearance);
  const surface = useStore((s) => s.surface);
  const locale = useStore((s) => s.locale);
  const tools = useStore((s) => s.tools);
  const addonBusy = useStore((s) => !!s.tasks.addon);
  const dialog = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<{ version: string; platform: string; arch: string } | null>(null);
  const [ytMsg, setYtMsg] = useState('');

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    if (open) void kg.app.info().then(setInfo);
  }, [open]);

  const close = (): void => useStore.getState().set({ settingsOpen: false });

  const getAddon = async (): Promise<void> => {
    const st = useStore.getState();
    st.setTask('addon', { stage: t('Downloading the vocal isolation add-on'), fraction: -1 });
    try {
      await kg.addon.download();
      st.set({ tools: await kg.tools.status() });
      st.toast('done', t('Vocal isolation is ready.'));
    } catch (e) {
      st.toast('error', errText(e));
    } finally {
      st.setTask('addon', null);
    }
  };

  const rows: [string, boolean][] = tools
    ? [
        ['FFmpeg', tools.ffmpeg && tools.ffprobe],
        ['Whisper (tiny)', tools.whisper && tools.whisperModel],
        ['yt-dlp', tools.ytdlp],
        [t('Vocal Isolation Add-On'), tools.separationModel && tools.onnxRuntime]
      ]
    : [];

  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{t('Settings')}</h2>
        <button className="btn ghost icon-only" onClick={close} aria-label={t('Close')}>
          <Icon name="close" />
        </button>
      </header>
      <div className="settings-body">
        <section className="settings-section">
          <h3>{t('Appearance')}</h3>
          <Segmented
            label={t('Appearance')}
            value={appearance}
            options={[
              { value: 'light', label: t('Light') },
              { value: 'dark', label: t('Dark') },
              { value: 'system', label: t('Match System') }
            ]}
            onChange={setAppearance}
          />
          <Segmented
            label={t('Background')}
            value={surface}
            options={[
              { value: 'tinted', label: t('Tinted by Theme Colour') },
              { value: 'neutral', label: t('Neutral Grey') }
            ]}
            onChange={setSurface}
          />
        </section>

        <section className="settings-section">
          <h3>{t('Theme Colour')}</h3>
          <p className="hint one-line">{t('Used for buttons, sliders and highlights. Lyric colours are set per style.')}</p>
          <div className="swatches" role="radiogroup" aria-label={t('Theme Colour')}>
            {THEME_PRESETS.map((p) => (
              <button
                key={p.hex}
                role="radio"
                aria-checked={theme.toUpperCase() === p.hex}
                className={'swatch' + (theme.toUpperCase() === p.hex ? ' on' : '')}
                style={{ background: p.hex }}
                title={t(p.name)}
                aria-label={t(p.name)}
                onClick={() => setThemeColor(p.hex)}
              />
            ))}
          </div>
          <div className="settings-row">
            <ColorField label={t('Custom colour')} value={theme} onChange={setThemeColor} />
            <button className="btn small w-120" onClick={() => setThemeColor(DEFAULT_THEME)} disabled={theme.toUpperCase() === DEFAULT_THEME}>
              {t('Reset')}
            </button>
          </div>
        </section>

        <section className="settings-section">
          <h3>{t('Language')}</h3>
          <Segmented
            label={t('Language')}
            value={locale}
            options={[
              { value: 'en-GB', label: 'English (UK)' },
              { value: 'zh-HK', label: '繁體中文（香港）' }
            ]}
            onChange={setLocale}
          />
        </section>

        <ExportDefaultsSection />

        <section className="settings-section">
          <h3>{t('Tools')}</h3>
          <ul className="tool-list">
            {rows.map(([name, ok]) => (
              <li key={name}>
                <span className={'dot' + (ok ? ' ok' : '')} aria-hidden />
                <span className="tool-name">{name}</span>
                <span className="tool-state">{ok ? t('Ready') : t('Missing')}</span>
              </li>
            ))}
          </ul>
          <div className="settings-row">
            {tools && !tools.separationModel && tools.onnxRuntime && (
              <button className="btn small w-180" disabled={addonBusy} onClick={() => void getAddon()}>
                {t('Download Vocal Isolation')}
              </button>
            )}
            <button
              className="btn small w-180"
              onClick={() => {
                setYtMsg(t('Checking…'));
                void kg.tools
                  .updateYtDlp()
                  .then((m) => setYtMsg(m))
                  .catch((e) => setYtMsg(errText(e)));
              }}
            >
              {t('Update YouTube Downloader')}
            </button>
            <span className="hint one-line" title={ytMsg}>
              {ytMsg}
            </span>
          </div>
        </section>

        <UpdatesSection />

        <section className="settings-section about">
          <img
            className="studio-logo"
            src={studioLogo}
            alt="404 Studio"
            width={44}
            height={44}
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            onContextMenu={(e) => e.preventDefault()}
          />
          <div>
            <strong>The K·Generator</strong>
            <span className="hint one-line">
              {t('Version')} {info?.version ?? ''} · {info ? `${info.platform}-${info.arch}` : ''}
            </span>
            <span className="hint one-line">© 2026, 404 Studio.</span>
          </div>
        </section>
      </div>
      <footer>
        <button className="link status-link" onClick={() => void kg.shell.openExternal('https://github.com/404stud1o/K-Generator/issues')}>
          <Icon name="issue" size={14} /> {t('Report or Suggest an Issue')}
        </button>
      </footer>
    </dialog>
  );
}

function ExportDefaultsSection() {
  const t = useT();
  const encoders = useStore((s) => s.encoders);
  const [d, setD] = useState<ExportDefaults>(FACTORY_DEFAULTS);
  useEffect(() => {
    void kg.settings.get().then((st) => setD(fixCombo({ ...FACTORY_DEFAULTS, ...st.exportDefaults }, encoders, true)));
  }, [encoders]);
  const patch = (p: Partial<ExportDefaults>): void => {
    const next = fixCombo({ ...d, ...p }, encoders, true);
    setD(next);
    void kg.settings.set({ exportDefaults: next });
  };
  const c = container(d.container);
  const audioOnly = isAudioOnly(d.container);
  const encFor = encoders.filter((e) => e.codec === d.videoCodec);
  return (
    <section className="settings-section">
      <div className="block-head">
        <h3>{t('Export Defaults')}</h3>
        <button className="btn ghost small w-120" onClick={() => patch(FACTORY_DEFAULTS)}>
          {t('Reset')}
        </button>
      </div>
      <p className="hint one-line">{t('Every new export starts with these. You can still change them per export.')}</p>
      <div className="settings-grid">
        <Select label={t('Format')} value={d.container} options={CONTAINERS.map((x) => ({ value: x.id, label: x.label, group: x.video.length ? t('Video') : t('Audio Only') }))} onChange={(v) => patch({ container: v })} />
        <Select label={t('Audio codec')} value={d.audioCodec} options={c.audio.map((a) => ({ value: a, label: t(AUDIO_CODECS[a].label) }))} onChange={(v) => patch({ audioCodec: v })} />
        <Select
          label={t('Video codec')}
          value={d.videoCodec}
          disabled={audioOnly}
          options={(audioOnly ? CONTAINERS[0]!.video : c.video).map((v) => ({ value: v, label: t(VIDEO_CODECS[v]), disabled: !encoders.some((e) => e.codec === v) }))}
          onChange={(v) => patch({ videoCodec: v })}
        />
        <Select
          label={t('Audio bitrate')}
          value={d.audioBitrate}
          disabled={!AUDIO_CODECS[d.audioCodec].lossy}
          options={[128, 160, 192, 256, 320].map((b) => ({ value: b, label: `${b} kbps` }))}
          onChange={(v) => patch({ audioBitrate: v })}
        />
        <Select
          label={t('Encoder')}
          value={d.encoder}
          disabled={audioOnly}
          options={[{ value: 'auto', label: t('Automatic (GPU when available)') }, ...encFor.map((e) => ({ value: e.name, label: e.hardware ? `${e.label} · ${t('GPU')}` : e.label }))]}
          onChange={(v) => patch({ encoder: v })}
        />
        <Select
          label={t('Sample rate')}
          value={d.sampleRate}
          options={[
            { value: 44100, label: '44.1 kHz', disabled: d.audioCodec === 'opus' },
            { value: 48000, label: '48 kHz' }
          ]}
          onChange={(v) => patch({ sampleRate: v })}
        />
        <Select
          label={t('Resolution')}
          value={String(d.height)}
          disabled={audioOnly}
          options={[{ value: 'source', label: t('Match the video') }, ...HEIGHTS.map((h) => ({ value: String(h), label: `${h}p${h === 2160 ? ' (4K)' : h === 1440 ? ' (2K)' : ''}` }))]}
          onChange={(v) => patch({ height: v === 'source' ? 'source' : Number(v) })}
        />
        <Select
          label={t('Frame rate')}
          value={String(d.fps)}
          disabled={audioOnly}
          options={[{ value: 'source', label: t('Match the video') }, ...FPS_OPTIONS.map((f) => ({ value: String(f), label: `${f} fps` }))]}
          onChange={(v) => patch({ fps: v === 'source' ? 'source' : Number(v) })}
        />
      </div>
      <Slider label={t('Quality')} value={d.quality} min={10} max={36} onChange={(v) => patch({ quality: v })} hint={t('Lower numbers look better and make bigger files. 18 is visually lossless for most videos.')} />
      <Segmented
        label={t('Speed')}
        value={d.speed}
        options={[
          { value: 'fast', label: t('Faster') },
          { value: 'balanced', label: t('Balanced') },
          { value: 'best', label: t('Smaller file') }
        ]}
        onChange={(v) => patch({ speed: v })}
      />
    </section>
  );
}

function UpdatesSection() {
  const t = useT();
  const status = useUpdate((u) => u.status);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    void kg.settings.get().then((s) => setAuto(s.checkUpdates !== false));
  }, []);
  const line =
    status.state === 'checking'
      ? t('Checking for updates…')
      : status.state === 'none'
        ? t('You have the latest version.')
        : status.state === 'available'
          ? t('Version {v} is available.', { v: status.version })
          : status.state === 'downloading'
            ? t('Downloading version {v}: {p}%', { v: status.version, p: status.percent })
            : status.state === 'ready'
              ? t('Version {v} is ready to install.', { v: status.version })
              : status.state === 'error'
                ? t('Could not check for updates: {why}', { why: status.message })
                : '';
  return (
    <section className="settings-section">
      <h3>{t('Updates')}</h3>
      <Toggle
        label={t('Check for updates when the app starts')}
        checked={auto}
        onChange={(v) => {
          setAuto(v);
          void kg.settings.set({ checkUpdates: v });
        }}
      />
      <div className="settings-row">
        {status.state === 'available' ? (
          <button className="btn small primary w-180" onClick={() => void startDownload()}>
            {status.canInstall ? t('Download Update') : t('Open Download Page')}
          </button>
        ) : status.state === 'ready' ? (
          <button className="btn small primary w-180" onClick={() => void restartToUpdate()}>
            {t('Restart & Update')}
          </button>
        ) : (
          <button className="btn small w-180" disabled={status.state === 'checking' || status.state === 'downloading'} onClick={() => void checkNow()}>
            {t('Check for Updates')}
          </button>
        )}
        <span className="hint one-line" title={line}>
          {line}
        </span>
      </div>
    </section>
  );
}
