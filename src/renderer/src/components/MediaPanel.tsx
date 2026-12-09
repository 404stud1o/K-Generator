import { useEffect, useState } from 'react';
import type { AnalysisOptions } from '@shared/types';
import { useStore } from '../lib/store';
import { trackLabel, useT } from '../lib/i18n';
import { fmtTime, kg } from '../lib/api';
import { addAudioFiles, setFrame, cancelTask, fetchYoutube, importLyricsFile, importVideoFile, pickAudio, pickLyrics, pickVideo, removeVideo, runAnalysis } from '../lib/actions';
import { Icon, Segmented, Select, Toggle, WipeBar } from './controls';
import { pictureAspect, ratioLabel, sourceAspect } from '@shared/frame';
import { Mixer } from './Mixer';

const VIDEO_RE = /\.(mp4|mkv|mov|webm|avi|m4v|mpe?g|ts|m2ts|mts|wmv|flv|3gp|ogv|vob|mxf)$/i;
const LYRIC_RE = /\.(txt|lrc|srt|vtt|ass|ssa)$/i;

export function MediaPanel() {
  const t = useT();
  const [tab, setTab] = useState<'media' | 'mixer'>('media');
  return (
    <aside className="sidebar">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'media'} className={tab === 'media' ? 'on' : ''} onClick={() => setTab('media')}>
          {t('Media')}
        </button>
        <button role="tab" aria-selected={tab === 'mixer'} className={tab === 'mixer' ? 'on' : ''} onClick={() => setTab('mixer')}>
          {t('Mixer')}
        </button>
      </div>
      <div className="sidebar-scroll">{tab === 'media' ? <MediaTab /> : <Mixer />}</div>
    </aside>
  );
}

function TaskBar({ name, label }: { name: 'import' | 'youtube' | 'analysis' | 'addon'; label: string }) {
  const t = useT();
  const p = useStore((s) => s.tasks[name]);
  if (!p) return null;
  return (
    <div className="task">
      <WipeBar fraction={p.fraction} label={p.detail ? t(p.detail) : label} />
      {name !== 'import' && (
        <button className="btn ghost small w-72" onClick={() => void cancelTask(name)}>
          {t('Cancel')}
        </button>
      )}
    </div>
  );
}

function MediaTab() {
  const t = useT();
  const video = useStore((s) => s.project.video);
  const tracks = useStore((s) => s.project.tracks);
  const tools = useStore((s) => s.tools);
  const busyYt = useStore((s) => !!s.tasks.youtube);
  const [url, setUrl] = useState('');
  const [drag, setDrag] = useState(false);

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault();
    setDrag(false);
    const files = Array.from(e.dataTransfer.files).map((f) => kg.file.pathFor(f));
    const vid = files.find((f) => VIDEO_RE.test(f));
    const lyr = files.find((f) => LYRIC_RE.test(f));
    const aud = files.filter((f) => f !== vid && f !== lyr);
    if (vid) void importVideoFile(vid);
    if (lyr) void importLyricsFile(lyr);
    if (aud.length) void addAudioFiles(aud);
  };

  return (
    <div
      className={'media-tab' + (drag ? ' dragging' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={onDrop}
    >
      <section className="block">
        <h3>{t('Video')}</h3>
        {video ? (
          <div className="asset">
            <Icon name="film" />
            <div className="asset-text">
              <span className="asset-name" title={video.path}>
                {video.path.split(/[\\/]/).pop()}
              </span>
              <span className="asset-meta">
                {video.width}×{video.height}, {Math.round(video.fps * 100) / 100} fps, {fmtTime(video.duration, false)}
              </span>
            </div>
            <button className="btn ghost icon-only small" onClick={removeVideo} aria-label={t('Remove video')}>
              <Icon name="close" size={14} />
            </button>
          </div>
        ) : (
          <button className="dropzone" onClick={() => void pickVideo()}>
            <Icon name="film" size={20} />
            <span>{t('Import a video')}</span>
            <small className="clamp-2">{t('Any common format. You can also drop files here.')}</small>
          </button>
        )}
        <FrameChoice />
        <form
          className="yt"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) void fetchYoutube(url.trim()).then(() => setUrl(''));
          }}
        >
          <Icon name="link" />
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t('YouTube link')} spellCheck={false} aria-label={t('YouTube link')} />
          <button className="btn small w-64" type="submit" disabled={busyYt || !url.trim() || !tools?.ytdlp}>
            {t('Fetch')}
          </button>
        </form>
        <TaskBar name="youtube" label={t('Downloading')} />
        <TaskBar name="import" label={t('Importing')} />
      </section>

      <section className="block">
        <div className="block-head">
          <h3>{t('Audio Tracks')}</h3>
          <button className="btn ghost small w-88" onClick={() => void pickAudio()}>
            <Icon name="plus" size={14} /> {t('Add')}
          </button>
        </div>
        {tracks.length === 0 && <p className="empty clamp-3">{t('Add a backing track or any audio file. The video’s own sound appears here too.')}</p>}
        <ul className="track-list">
          {tracks.map((tr) => (
            <li key={tr.id}>
              <Icon name="wave" />
              <span className="asset-name" title={tr.path}>
                {trackLabel(tr, t)}
              </span>
              <span className="asset-meta">{fmtTime(tr.duration, false)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="block">
        <div className="block-head">
          <h3>{t('Lyrics')}</h3>
          <button className="btn ghost small w-88" onClick={() => void pickLyrics()}>
            <Icon name="text" size={14} /> {t('Import')}
          </button>
        </div>
        <LyricsSummary />
      </section>

      <AnalysisBlock />
    </div>
  );
}

function LyricsSummary() {
  const t = useT();
  const n = useStore((s) => s.project.lyrics.length);
  const timed = useStore((s) => s.lyricsTimed);
  if (!n) return <p className="empty clamp-3">{t('Import TXT, LRC, SRT, VTT or ASS lyrics, or let Analyse write them from the singing.')}</p>;
  return <p className="empty one-line">{t('{n} lines', { n })} · {timed === 'word' ? t('timed per word') : timed === 'line' ? t('timed per line') : t('not timed yet')}</p>;
}

const LANGS = [
  { value: 'yue', label: 'Cantonese' },
  { value: 'zh', label: 'Mandarin' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: 'Japanese' },
  { value: 'ko', label: 'Korean' },
  { value: 'auto', label: 'Auto-Detect' }
];

function AnalysisBlock() {
  const t = useT();
  const tracks = useStore((s) => s.project.tracks);
  const hasLyrics = useStore((s) => s.project.lyrics.length > 0);
  const tools = useStore((s) => s.tools);
  const running = useStore((s) => !!s.tasks.analysis);
  const addonBusy = useStore((s) => !!s.tasks.addon);
  const [source, setSource] = useState<string>('');
  const [opts, setOpts] = useState<AnalysisOptions>({ language: 'yue', isolateVocals: true, useImportedLyrics: true, traditional: true, detectTempo: true });

  useEffect(() => {
    void kg.settings.get().then((s) => setOpts((o) => ({ ...o, language: s.analysisLanguage || o.language })));
  }, []);
  const usable = tracks.filter((tr) => tr.kind === 'video' || tr.kind === 'file');
  const src = usable.find((tr) => tr.id === source) ?? usable[0];
  const canSeparate = !!tools?.separationModel && !!tools?.onnxRuntime;

  const getAddon = async (): Promise<void> => {
    const st = useStore.getState();
    st.setTask('addon', { stage: t('Downloading the vocal isolation add-on'), fraction: -1 });
    try {
      await kg.addon.download();
      st.set({ tools: await kg.tools.status() });
      st.toast('done', t('Vocal isolation is ready.'));
    } catch (e) {
      st.toast('error', e instanceof Error ? e.message : String(e));
    } finally {
      st.setTask('addon', null);
    }
  };

  return (
    <section className="block analyse">
      <h3>{t('Analyse')}</h3>
      <p className="hint clamp-2">{hasLyrics ? t('Times each imported lyric to the singing and finds the beat.') : t('Writes lyrics from the singing, times every word and finds the beat.')}</p>
      <Select
        label={t('Listen to')}
        value={src?.id ?? ''}
        options={usable.length ? usable.map((tr) => ({ value: tr.id, label: trackLabel(tr, t) })) : [{ value: '', label: t('No audio yet') }]}
        onChange={setSource}
      />
      <Select
        label={t('Language')}
        value={opts.language}
        options={LANGS.map((l) => ({ value: l.value, label: t(l.label) }))}
        onChange={(v) => {
          setOpts({ ...opts, language: v });
          void kg.settings.set({ analysisLanguage: v });
        }}
      />
      <Toggle
        label={t('Isolate vocals first')}
        checked={opts.isolateVocals && canSeparate}
        disabled={!canSeparate}
        hint={t('More accurate timing on songs with a full band. Adds the vocals and instrumental as muted tracks.')}
        onChange={(v) => setOpts({ ...opts, isolateVocals: v })}
      />
      {!canSeparate && tools && (
        <div className="addon-note">
          {tools.onnxRuntime ? (
            <>
              <span className="clamp-2">{t('Vocal isolation add-on not installed (30 MB).')}</span>
              <button className="btn small w-88" disabled={addonBusy} onClick={() => void getAddon()}>
                {t('Download')}
              </button>
            </>
          ) : (
            <span className="clamp-2">{t('Vocal isolation is not available on this Mac.')}</span>
          )}
        </div>
      )}
      <TaskBar name="addon" label={t('Downloading the vocal isolation add-on')} />
      <Toggle label={t('Use my imported lyrics')} checked={opts.useImportedLyrics && hasLyrics} disabled={!hasLyrics} onChange={(v) => setOpts({ ...opts, useImportedLyrics: v })} />
      {(!hasLyrics || !opts.useImportedLyrics) && (opts.language === 'yue' || opts.language === 'zh') && (
        <Toggle label={t('Write in Traditional Chinese')} checked={opts.traditional} onChange={(v) => setOpts({ ...opts, traditional: v })} />
      )}
      <Toggle label={t('Detect tempo for beat countdowns')} checked={opts.detectTempo} onChange={(v) => setOpts({ ...opts, detectTempo: v })} />
      {running ? (
        <TaskBar name="analysis" label={t('Analysing')} />
      ) : (
        <button className="btn primary wide" disabled={!src || !tools?.whisper} onClick={() => src && void runAnalysis(src.id, { ...opts, isolateVocals: opts.isolateVocals && canSeparate, useImportedLyrics: opts.useImportedLyrics && hasLyrics })}>
          <Icon name="spark" /> {t('Analyse')}
        </button>
      )}
    </section>
  );
}

/** Output frame: the source's own shape, 16:9 or 4:3, with what the detector found. */
function FrameChoice() {
  const t = useT();
  const project = useStore((s) => s.project);
  const frame = project.frame ?? 'original';
  const own = ratioLabel(sourceAspect(project));
  const inner = pictureAspect(project);
  const checking = !!project.video && project.video.picture === undefined;
  const note = !project.video
    ? t('Sets the shape of the plain background.')
    : checking
      ? t('Checking the picture shape…')
      : inner
        ? t('Picture is {inner} inside a {own} frame. 16:9 and 4:3 trim the black bars and fit the picture.', { inner: ratioLabel(inner), own })
        : t('No black bars found. 16:9 and 4:3 fit the whole picture into the frame.');
  return (
    <div className="frame-choice">
      <div className="frame-choice-head">
        <span className="slider-label">{t('Frame')}</span>
        <span className="hint one-line">{project.video ? t('Video is {ratio}', { ratio: own }) : t('Background is {ratio}', { ratio: own })}</span>
      </div>
      <Segmented
        label={t('Frame')}
        value={frame}
        options={[
          { value: 'original', label: t('Original') },
          { value: '16:9', label: '16:9' },
          { value: '4:3', label: '4:3' }
        ]}
        onChange={setFrame}
      />
      <p className="hint clamp-2">{note}</p>
    </div>
  );
}
