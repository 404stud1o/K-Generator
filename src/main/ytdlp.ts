import { existsSync } from 'node:fs';
import { binDir, downloadsDir, tool } from './paths';
import { run } from './proc';
import type { ProgressFn } from './media';

// yt-dlp needs a JavaScript runtime for YouTube. Electron ships Node, so we hand
// it our own executable with ELECTRON_RUN_AS_NODE set; no extra install needed.

export async function fetchVideo(url: string, onProgress: ProgressFn, signal?: AbortSignal): Promise<string> {
  if (!/^https?:\/\//i.test(url.trim())) throw new Error('Paste a full link that starts with https://');
  if (!existsSync(tool('yt-dlp'))) throw new Error('yt-dlp is missing from this installation.');
  let finalPath = '';
  let phase = 0; // video then audio stream
  let lastPct = 0;
  const args = [
    '--no-playlist', '--newline', '--no-colors',
    '-f', 'bv*+ba/b',
    '--merge-output-format', 'mkv',
    '--ffmpeg-location', binDir(),
    '--js-runtimes', `node:${process.execPath}`,
    '-o', '%(title).150B [%(id)s].%(ext)s',
    '-P', downloadsDir(),
    '--progress-template', 'download:KGP %(progress._percent_str)s %(progress._speed_str)s %(progress._eta_str)s',
    '--print', 'after_move:KGFILE %(filepath)s',
    url.trim()
  ];
  const handle = (chunk: string): void => {
    for (const line of chunk.split(/\r?\n/)) {
      const p = /KGP\s+([\d.]+)%\s+(\S+)\s+(\S+)/.exec(line);
      if (p) {
        const pct = Number(p[1]) / 100;
        if (pct < lastPct - 0.5) phase = Math.min(1, phase + 1);
        lastPct = pct;
        onProgress((phase + pct) / 2, `${p[2]} · ${p[3]} left`);
      }
      if (/\[Merger\]/.test(line)) onProgress(0.99, 'Joining video and audio');
      const f = /KGFILE (.+)$/.exec(line);
      if (f) finalPath = f[1]!.trim();
    }
  };
  const r = await run(tool('yt-dlp'), args, {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    onStdout: handle,
    onStderr: handle,
    signal
  });
  if (r.code !== 0 || !finalPath) {
    const msg = r.stderr.split(/\r?\n/).filter((l) => /ERROR/.test(l)).pop() ?? r.stderr.trim().split(/\r?\n/).pop() ?? '';
    throw new Error('Download failed. ' + msg.replace(/^ERROR:\s*/, ''));
  }
  return finalPath;
}

export async function updateYtDlp(): Promise<string> {
  const r = await run(tool('yt-dlp'), ['-U']);
  return (r.stdout + r.stderr).trim().split(/\r?\n/).pop() ?? '';
}
