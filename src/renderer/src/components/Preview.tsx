import { useEffect, useMemo, useRef, useState } from 'react';
import { activeTempo } from '@shared/tempo';
import { frameAspect, pictureRect } from '@shared/frame';
import { MeasureCache, planLines, renderOverlay, type LogoImage } from '@shared/render';
import { fontString } from '@shared/render';
import { lineText } from '@shared/lyrics';
import { useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { fmtTime, mediaUrl } from '../lib/api';
import { player } from '../lib/player';
import { makePreviewCopy } from '../lib/actions';
import { Icon, useRaf } from './controls';

export const sharedCache = new MeasureCache();

export function useLogoImage(path: string | null): LogoImage | null {
  const [img, setImg] = useState<LogoImage | null>(null);
  useEffect(() => {
    if (!path) {
      setImg(null);
      return;
    }
    const el = new Image();
    el.onload = () => setImg({ width: el.naturalWidth || 512, height: el.naturalHeight || 512, source: el });
    el.onerror = () => setImg(null);
    el.crossOrigin = 'anonymous';
    el.src = mediaUrl(path);
  }, [path]);
  return img;
}

/** Makes sure the lyric font (and the glyphs the lyrics need) is loaded before drawing. */
export function useLyricFont(): number {
  const style = useStore((s) => s.project.style.lyrics);
  const lyrics = useStore((s) => s.project.lyrics);
  const [ver, setVer] = useState(0);
  useEffect(() => {
    const text = Array.from(new Set(lyrics.map(lineText).join('') + '國Hg')).join('');
    const font = fontString(style, 60);
    let alive = true;
    void document.fonts.load(font, text).finally(() => {
      if (!alive) return;
      sharedCache.clear();
      setVer((v) => v + 1);
    });
    return () => {
      alive = false;
    };
  }, [style.fontFamily, style.fontWeight, lyrics, style]);
  return ver;
}

export function Preview() {
  const t = useT();
  const project = useStore((s) => s.project);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [box, setBox] = useState({ w: 640, h: 360 });
  const fontVer = useLyricFont();
  const logo = useLogoImage(project.style.logo.enabled ? project.style.logo.imagePath : null);
  const tempo = useMemo(() => activeTempo(project), [project.tempo, project.tempoMode, project.manualTempo, project.duration]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useMemo(() => planLines(project.lyrics, project.style, tempo), [project.lyrics, project.style, tempo]);
  const aspect = frameAspect(project);
  // Standard frames show only the detected picture (inside any black bars), fitted into the frame
  const pic = pictureRect(project);
  const viewBox =
    project.video && pic && (pic.w !== project.video.width || pic.h !== project.video.height)
      ? `inset(${(pic.y / project.video.height) * 100}% ${((project.video.width - pic.x - pic.w) / project.video.width) * 100}% ${((project.video.height - pic.y - pic.h) / project.video.height) * 100}% ${(pic.x / project.video.width) * 100}%)`
      : undefined;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const W = entry!.contentRect.width;
      const H = entry!.contentRect.height;
      const w = Math.min(W, H * aspect);
      setBox({ w: Math.floor(w), h: Math.floor(w / aspect) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspect]);

  useEffect(() => {
    player.video = video.current;
    return () => {
      player.video = null;
    };
  }, [project.video?.path]);

  useEffect(() => {
    sharedCache.clear();
  }, [box.w, box.h, fontVer]);

  useRaf(() => {
    player.syncVideo();
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(box.w * dpr);
    const H = Math.round(box.h * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    renderOverlay(ctx, W, H, player.now(), { project, plan, logo, cache: sharedCache });
  });

  const src = project.video ? mediaUrl(project.video.proxyPath ?? project.video.path) : '';
  const bgImg = !project.video && project.background.imagePath ? mediaUrl(project.background.imagePath) : '';

  return (
    <div className="preview">
      <div className="stage" ref={wrap}>
        <div className="frame" style={{ width: box.w, height: box.h, background: project.video ? '#000000' : project.background.color }}>
          {project.video ? (
            <video
              ref={video}
              src={src}
              muted
              playsInline
              preload="auto"
              style={viewBox ? ({ objectViewBox: viewBox } as React.CSSProperties) : undefined}
              onLoadedMetadata={() => video.current && (video.current.currentTime = player.now())}
              onError={() => void makePreviewCopy()}
            />
          ) : bgImg ? (
            <img src={bgImg} alt="" className="bg-img" />
          ) : null}
          <canvas ref={canvas} style={{ width: box.w, height: box.h }} />
          {!project.video && project.tracks.length === 0 && (
            <div className="frame-empty">
              <p>{t('Import a video or paste a YouTube link to begin.')}</p>
              <p className="sub">{t('No video? Add an audio track and the lyrics play over a plain background.')}</p>
            </div>
          )}
        </div>
      </div>
      <Transport />
    </div>
  );
}

function Transport() {
  const t = useT();
  const duration = useStore((s) => s.project.duration);
  const [playing, setPlaying] = useState(player.playing);
  const time = useRef<HTMLSpanElement>(null);
  useEffect(() => player.onChange(() => setPlaying(player.playing)), []);
  useEffect(() => {
    player.duration = duration;
  }, [duration]);
  useRaf(() => {
    if (time.current) time.current.textContent = fmtTime(player.now());
  });
  return (
    <div className="transport">
      <button className="btn ghost icon-only" onClick={() => player.seek(0)} aria-label={t('Back to start')} title={t('Back to start') + ' (Home)'}>
        <Icon name="back" />
      </button>
      <button className="btn play" onClick={() => player.toggle()} aria-label={playing ? t('Pause') : t('Play')} title={(playing ? t('Pause') : t('Play')) + ' (Space)'}>
        <Icon name={playing ? 'pause' : 'play'} size={18} />
      </button>
      <span className="clock">
        <span ref={time}>00:00.00</span>
        <span className="clock-total"> / {fmtTime(duration)}</span>
      </span>
    </div>
  );
}
