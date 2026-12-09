import { useEffect, useRef } from 'react';
import { useT } from '../lib/i18n';
import { kg } from '../lib/api';
import { RELEASES, useWhatsNew } from '../lib/whatsnew';
import { compareVersions } from '@shared/version';
import { Icon } from './controls';

/** **bold** and `code` in changelog lines */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : <span key={i}>{p}</span>
      )}
    </>
  );
}

export function WhatsNewDialog() {
  const t = useT();
  const { open, since } = useWhatsNew();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const close = (): void => useWhatsNew.setState({ open: false });
  const shown = since ? RELEASES.filter((r) => compareVersions(r.version, since) > 0) : RELEASES;
  return (
    <dialog
      ref={dialog}
      className="settings-dialog whats-new"
      aria-labelledby="whats-new-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2 id="whats-new-title">{t("What's New")}</h2>
        <button className="btn ghost icon-only" onClick={close} aria-label={t('Close')}>
          <Icon name="close" />
        </button>
      </header>
      <div className="settings-body">
        {shown.map((r) => (
          <section key={r.version} className="settings-section">
            <div className="wn-head">
              <h3>{t('Version {v}', { v: r.version })}</h3>
              <span className="hint">{r.date}</span>
            </div>
            {r.text.map((p, i) => (
              <p key={i} className="wn-text">
                <Inline text={p} />
              </p>
            ))}
            {r.items.length > 0 && (
              <ul className="wn-list">
                {r.items.map((it, i) => (
                  <li key={i}>
                    <Inline text={it} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <footer>
        <button className="link status-link" onClick={() => void kg.shell.openExternal('https://github.com/404stud1o/K-Generator/releases')}>
          {t('All Releases on GitHub')}
        </button>
      </footer>
    </dialog>
  );
}
