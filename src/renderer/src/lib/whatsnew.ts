import { create } from 'zustand';
import changelog from '../../../../CHANGELOG.md?raw';
import { parseChangelog, type ChangelogEntry } from '@shared/changelog';
import { compareVersions } from '@shared/version';
import { kg } from './api';

/** Released versions only (not "Unreleased"), newest first. */
export const RELEASES: ChangelogEntry[] = parseChangelog(changelog).filter((e) => /^\d/.test(e.version));

/** since: show only what came after this version (after an update); null shows everything. */
export const useWhatsNew = create<{ open: boolean; since: string | null }>(() => ({ open: false, since: null }));

export function showWhatsNew(since: string | null = null): void {
  useWhatsNew.setState({ open: true, since });
}

/** After an update, show once what changed since the version that was used last. */
export async function whatsNewAfterUpdate(): Promise<void> {
  const [settings, info] = await Promise.all([kg.settings.get(), kg.app.info()]);
  const last = settings.lastSeenVersion;
  if (last === info.version) return;
  await kg.settings.set({ lastSeenVersion: info.version });
  // a fresh install has nothing to compare with, so it stays quiet
  if (last && compareVersions(info.version, last) > 0 && RELEASES.some((r) => compareVersions(r.version, last) > 0)) showWhatsNew(last);
}
