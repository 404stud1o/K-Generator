import { useEffect, useMemo, useRef, useState } from 'react';
import { frameAspect, ratioLabel } from '@shared/frame';
import { safeFileName } from '@shared/defaults';
import type { AudioCodecId, ContainerId, ExportSettings, VideoCodecId } from '@shared/types';
import { AUDIO_CODECS, CONTAINERS, FPS_OPTIONS, HEIGHTS, VIDEO_CODECS, container, isAudioOnly } from '@shared/formats';
import { DEFAULT_EXPORT } from '@shared/defaults';
import { FACTORY_DEFAULTS, fixCombo, resolveDefaults } from '../lib/exportPrefs';
import { useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { kg } from '../lib/api';
import { cancelTask, runExport } from '../lib/actions';
import { Icon, Segmented, Select, Slider, WipeBar, titleCase } from './controls';

export function ExportDialog() {
  const t = useT();
  const open = useStore((s) => s.exportOpen);
  const project = useStore((s) => s.project);
  const encoders = useStore((s) => s.encoders);
  const running = useStore((s) => s.tasks.export);
  const dialog = useRef<HTMLDialogElement>(null);
  const [s, setS] = useState<ExportSettings>({ ...DEFAULT_EXPORT, outputPath: '' });

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // every export starts from the defaults chosen in Settings
    void kg.settings.get().then((st) => {
      const d = { ...FACTORY_DEFAULTS, ...st.exportDefaults };
      setS({ ...resolveDefaults(d, project, encoders), outputPath: '' });
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const c = container(s.container);
  const audioOnly = isAudioOnly(s.container);
  const encFor = useMemo(() => encoders.filter((e) => e.codec === s.videoCodec), [encoders, s.videoCodec]);

  // keep codec choices valid for the chosen container
  const patch = (p: Partial<ExportSettings>): void => setS((cur) => fixCombo({ ...cur, ...p }, encoders, false));
  useEffect(() => patch({}), [encoders]); // eslint-disable-line react-hooks/exhaustive-deps

  const choosePath = async (): Promise<string | null> => {
    const p = await kg.dialog.save(`${safeFileName(project.name)}.${c.ext}`, c.ext, c.label);
    if (p) setS((cur) => ({ ...cur, outputPath: p }));
    return p;
  };

  const start = async (): Promise<void> => {
    let out = s.outputPath;
    if (!out || !out.toLowerCase().endsWith('.' + c.ext)) out = (await choosePath()) ?? '';
    if (!out) return;
    await runExport({ ...s, outputPath: out });
    useStore.getState().set({ exportOpen: false });
  };

  const close = (): void => {
    if (!running) useStore.getState().set({ exportOpen: false });
  };

  const srcH = project.video?.height ?? project.background.height;
  const lossy = AUDIO_CODECS[s.audioCodec].lossy;

  return (
    <dialog
      ref={dialog}
      className="export-dialog"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{t('Export')}</h2>
        <button className="btn ghost icon-only" onClick={close} disabled={!!running} aria-label={t('Close')}>
          <Icon name="close" />
        </button>
      </header>
      <div className="export-body">
        <div className="export-col">
          <Select label={t('Format')} value={s.container} options={CONTAINERS.map((x) => ({ value: x.id, label: x.label, group: x.video.length ? t('Video') : t('Audio Only') }))} onChange={(v: ContainerId) => patch({ container: v })} />
          {!audioOnly && (
            <>
              <Select label={t('Video codec')} value={s.videoCodec} options={c.video.map((v) => ({ value: v, label: t(VIDEO_CODECS[v]), disabled: !encoders.some((e) => e.codec === v) }))} onChange={(v: VideoCodecId) => patch({ videoCodec: v })} />
              <Select
                label={t('Encoder')}
                value={s.encoder}
                options={encFor.length ? encFor.map((e) => ({ value: e.name, label: e.hardware ? `${e.label} · ${t('GPU')}` : e.label })) : [{ value: '', label: t('Not available in this build') }]}
                onChange={(v) => patch({ encoder: v })}
              />
              {!s.videoCodec.startsWith('prores') && (
                <Slider label={t('Quality')} value={s.quality} min={10} max={36} onChange={(v) => patch({ quality: v })} hint={t('Lower numbers look better and make bigger files. 18 is visually lossless for most videos.')} />
              )}
              <Segmented
                label={t('Speed')}
                value={s.speed}
                options={[
                  { value: 'fast', label: t('Faster') },
                  { value: 'balanced', label: t('Balanced') },
                  { value: 'best', label: t('Smaller file') }
                ]}
                onChange={(v) => patch({ speed: v })}
              />
            </>
          )}
        </div>
        <div className="export-col">
          {!audioOnly && (
            <>
              <Select
                label={t('Resolution')}
                value={s.height}
                options={[...new Set([...HEIGHTS, srcH])].sort((a, b) => a - b).map((h) => ({ value: h, label: `${h}p${h === 2160 ? ' (4K)' : h === 1440 ? ' (2K)' : ''}${h === srcH ? ` (${t('source')})` : ''}` }))}
                onChange={(v) => patch({ height: v })}
              />
              <p className="hint one-line">
                {t('Output: {w} × {h}, {ratio}', { w: Math.round((s.height * frameAspect(project)) / 2) * 2, h: s.height, ratio: ratioLabel(frameAspect(project)) })}
              </p>
              <Select
                label={t('Frame rate')}
                value={s.fps}
                options={[...new Set([...FPS_OPTIONS, s.fps])].sort((a, b) => a - b).map((f) => ({ value: f, label: `${f} fps` }))}
                onChange={(v) => patch({ fps: v })}
              />
            </>
          )}
          <Select label={t('Audio codec')} value={s.audioCodec} options={c.audio.map((a) => ({ value: a, label: t(AUDIO_CODECS[a].label) }))} onChange={(v: AudioCodecId) => patch({ audioCodec: v })} />
          {lossy && <Select label={t('Audio bitrate')} value={s.audioBitrate} options={[128, 160, 192, 256, 320].map((b) => ({ value: b, label: `${b} kbps` }))} onChange={(v) => patch({ audioBitrate: v })} />}
          <Select
            label={t('Sample rate')}
            value={s.sampleRate}
            options={[
              { value: 44100, label: '44.1 kHz', disabled: s.audioCodec === 'opus' },
              { value: 48000, label: '48 kHz' }
            ]}
            onChange={(v) => patch({ sampleRate: v })}
          />
        </div>
      </div>
      <div className="export-path">
        <span className="slider-label">{titleCase(t('Save to'))}</span>
        <button className="path-btn" onClick={() => void choosePath()} title={s.outputPath}>
          {s.outputPath || t('Choose where to save…')}
        </button>
      </div>
      <footer>
        {running ? (
          <>
            <WipeBar fraction={running.fraction} label={running.detail ? t(running.detail) : t('Exporting')} />
            <button className="btn w-88" onClick={() => void cancelTask('export')}>
              {t('Stop')}
            </button>
          </>
        ) : (
          <>
            <span className="hint one-line">{audioOnly ? t('Exports the mixed audio only.') : t('Lyrics, countdown and logo are drawn into the video.')}</span>
            <button className="btn primary w-120" onClick={() => void start()} disabled={!audioOnly && !s.encoder}>
              <Icon name="export" /> {t('Export')}
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
