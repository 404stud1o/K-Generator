// Downloads the command-line tools and models The K·Generator ships with into
// ./resources. Run once after cloning: `npm run fetch-binaries`.
// Add `--with-addon` to also fetch the vocal isolation model for local testing.
// macOS: whisper-cli is built from source (needs Xcode command line tools + cmake).

import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, copyFileSync, chmodSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : def;
};
const platform = opt('platform', process.platform);
const arch = opt('arch', process.arch);
const withAddon = args.includes('--with-addon');
const force = args.includes('--force');

const WHISPER_TAG = 'v1.9.6';
const WHISPER_BIN_TAG = 'b5907';
const FFMPEG_WIN = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-win64-gpl-shared-8.1.zip';
const MAC_FFMPEG = (a, tool) => `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${a === 'arm64' ? 'arm64' : 'amd64'}/release/${tool}.zip`;
const YTDLP = {
  win32: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
  darwin: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos'
};
const WHISPER_MODEL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin';
export const SEPARATION_MODEL = 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR_MDXNET_KARA.onnx';

const binDir = join(root, 'resources', 'bin', `${platform}-${arch}`);
const modelDir = join(root, 'resources', 'models');
const addonDir = join(root, 'resources', 'addons');
const tmp = join(root, 'resources', '.tmp');
for (const d of [binDir, modelDir, tmp]) mkdirSync(d, { recursive: true });
const exe = platform === 'win32' ? '.exe' : '';

async function download(url, dest) {
  if (existsSync(dest) && !force && statSync(dest).size > 0) {
    console.log('  have', basename(dest));
    return dest;
  }
  console.log('  get ', url);
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'k-generator-build' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  const part = dest + '.part';
  await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
  renameSync(part, dest);
  return dest;
}

function unzip(zip, out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${out}' -Force`], { stdio: 'inherit' });
  } else {
    execFileSync('unzip', ['-q', '-o', zip, '-d', out], { stdio: 'inherit' });
  }
}

function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function have(name) {
  return existsSync(join(binDir, name + exe)) && !force;
}

async function ffmpeg() {
  if (have('ffmpeg') && have('ffprobe')) return console.log('  have ffmpeg');
  if (platform === 'win32') {
    const zip = await download(FFMPEG_WIN, join(tmp, 'ffmpeg-win.zip'));
    const out = join(tmp, 'ffmpeg-win');
    unzip(zip, out);
    for (const f of walk(out)) {
      if (/[\\/]bin[\\/][^\\/]+\.(exe|dll)$/i.test(f) && !/ffplay/i.test(f)) copyFileSync(f, join(binDir, basename(f)));
    }
  } else {
    for (const t of ['ffmpeg', 'ffprobe']) {
      const zip = await download(MAC_FFMPEG(arch, t), join(tmp, `${t}-${arch}.zip`));
      const out = join(tmp, `${t}-${arch}`);
      unzip(zip, out);
      const f = walk(out).find((p) => basename(p) === t);
      copyFileSync(f, join(binDir, t));
      chmodSync(join(binDir, t), 0o755);
    }
  }
}

async function whisper() {
  if (have('whisper-cli')) return console.log('  have whisper-cli');
  if (platform === 'win32') {
    const url = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_BIN_TAG}/whisper-bin-x64.zip`;
    const zip = await download(url, join(tmp, 'whisper-win.zip'));
    const out = join(tmp, 'whisper-win');
    unzip(zip, out);
    for (const f of walk(out)) {
      if (/whisper-cli\.exe$/i.test(f) || /\.dll$/i.test(f)) copyFileSync(f, join(binDir, basename(f)));
    }
  } else {
    // build from source: Metal on Apple Silicon, CPU on Intel
    const src = join(tmp, 'whisper.cpp');
    if (!existsSync(src)) execFileSync('git', ['clone', '--depth', '1', '--branch', WHISPER_TAG, 'https://github.com/ggml-org/whisper.cpp.git', src], { stdio: 'inherit' });
    const build = join(src, 'build-' + arch);
    const flags = ['-B', build, '-S', src, '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF', '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_EXAMPLES=ON', `-DCMAKE_OSX_ARCHITECTURES=${arch === 'arm64' ? 'arm64' : 'x86_64'}`];
    if (arch === 'arm64') flags.push('-DGGML_METAL=ON', '-DGGML_METAL_EMBED_LIBRARY=ON');
    else flags.push('-DGGML_METAL=OFF', '-DGGML_NATIVE=OFF');
    execFileSync('cmake', flags, { stdio: 'inherit' });
    execFileSync('cmake', ['--build', build, '--config', 'Release', '-j', '--target', 'whisper-cli'], { stdio: 'inherit' });
    const bin = walk(build).find((p) => basename(p) === 'whisper-cli');
    copyFileSync(bin, join(binDir, 'whisper-cli'));
    chmodSync(join(binDir, 'whisper-cli'), 0o755);
  }
}

async function ytdlp() {
  const dest = join(binDir, 'yt-dlp' + exe);
  await download(YTDLP[platform], dest);
  if (platform !== 'win32') chmodSync(dest, 0o755);
}

async function models() {
  await download(WHISPER_MODEL, join(modelDir, 'ggml-tiny-q5_1.bin'));
  if (withAddon) {
    mkdirSync(addonDir, { recursive: true });
    await download(SEPARATION_MODEL, join(addonDir, 'UVR_MDXNET_KARA.onnx'));
  }
}

console.log(`Fetching tools for ${platform}-${arch}`);
await ffmpeg();
await whisper();
await ytdlp();
await models();
rmSync(tmp, { recursive: true, force: true });
console.log('Done.');
