import { protocol } from 'electron';
import { createReadStream, statSync } from 'node:fs';
import { extname } from 'node:path';
import { Readable } from 'node:stream';

// media://file/<encoded absolute path> streams local files with Range support,
// so <video> and <audio> can seek without loosening web security.

export const MEDIA_SCHEME = 'media';

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.flac': 'audio/flac', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2'
};

export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } }
  ]);
}

export function handleMedia(): void {
  protocol.handle(MEDIA_SCHEME, (req) => {
    try {
      const url = new URL(req.url);
      const path = decodeURIComponent(url.pathname.replace(/^\//, ''));
      const st = statSync(path);
      const type = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream';
      const range = req.headers.get('range');
      const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const start = m && m[1] ? Number(m[1]) : 0;
        const end = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
        headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        headers['Content-Length'] = String(end - start + 1);
        const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
        return new Response(body, { status: 206, headers });
      }
      headers['Content-Length'] = String(st.size);
      return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { status: 200, headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}
