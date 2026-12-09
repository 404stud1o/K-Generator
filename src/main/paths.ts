import { app } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const exe = process.platform === 'win32' ? '.exe' : '';

export function resourcesRoot(): string {
  return app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources');
}

export function binDir(): string {
  return join(resourcesRoot(), 'bin', `${process.platform}-${process.arch}`);
}

export function tool(name: 'ffmpeg' | 'ffprobe' | 'yt-dlp' | 'whisper-cli'): string {
  return join(binDir(), name + exe);
}

export function whisperModel(): string {
  return join(resourcesRoot(), 'models', 'ggml-tiny-q5_1.bin');
}

export const SEPARATION_MODEL_FILE = 'UVR_MDXNET_KARA.onnx';

/** The vocal isolation add-on can come from the installer or from an in-app download. */
export function separationModel(): string | null {
  const candidates = [
    join(resourcesRoot(), 'addons', SEPARATION_MODEL_FILE),
    join(app.getPath('userData'), 'addons', SEPARATION_MODEL_FILE)
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

export function userAddonDir(): string {
  return ensure(join(app.getPath('userData'), 'addons'));
}

export function ensure(dir: string): string {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export function mediaDir(projectId: string): string {
  return ensure(join(app.getPath('userData'), 'media', projectId));
}

export function downloadsDir(): string {
  return ensure(join(app.getPath('videos'), 'K-Generator downloads'));
}

export function stylesDir(): string {
  return ensure(join(app.getPath('userData'), 'styles'));
}

export function settingsFile(): string {
  return join(ensure(app.getPath('userData')), 'settings.json');
}
