import { create } from 'zustand';
import type { UpdateState } from '@shared/types';
import { kg, errText } from './api';
import { useStore } from './store';
import { confirmDiscard } from './actions';
import { t } from './i18n';

export const useUpdate = create<{ status: UpdateState; manual: boolean }>(() => ({ status: { state: 'idle' }, manual: false }));

export async function checkNow(): Promise<void> {
  useUpdate.setState({ manual: true });
  try {
    await kg.update.check();
  } catch (e) {
    useUpdate.setState({ status: { state: 'error', message: errText(e) } });
  }
}

export async function startDownload(): Promise<void> {
  await kg.update.download().catch((e) => useStore.getState().toast('error', errText(e)));
}

/** asks about unsaved work, then restarts into the new version */
export async function restartToUpdate(): Promise<void> {
  if (!(await confirmDiscard())) return;
  await kg.update.install().catch((e) => useStore.getState().toast('error', errText(e)));
}

/** listens to the updater; announces new versions with a toast */
export function watchUpdates(): () => void {
  void kg.update.state().then((status) => useUpdate.setState({ status }));
  return kg.update.onState((status) => {
    const { manual } = useUpdate.getState();
    useUpdate.setState({ status });
    const st = useStore.getState();
    if (status.state === 'available') {
      st.toast(
        'info',
        t('Version {v} is available.', { v: status.version }),
        status.canInstall ? { label: t('Download'), run: () => void startDownload() } : { label: t('Get It'), run: () => void startDownload() }
      );
    } else if (status.state === 'ready') {
      st.toast('done', t('Version {v} is ready to install.', { v: status.version }), { label: t('Restart & Update'), run: () => void restartToUpdate() });
    } else if (manual && status.state === 'none') {
      st.toast('done', t('You have the latest version.'));
    } else if (manual && status.state === 'error') {
      st.toast('error', t('Could not check for updates: {why}', { why: status.message }));
    }
    if (status.state !== 'checking' && status.state !== 'downloading') useUpdate.setState({ manual: false });
  });
}
