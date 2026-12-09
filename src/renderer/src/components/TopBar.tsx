import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { useT } from '../lib/i18n';
import { kg } from '../lib/api';
import { newProject, openProject, openProjectAt, saveProject } from '../lib/actions';
import { Icon } from './controls';
import appIcon from '../../../../assets/brand/K-Gen-icon.png';

export function TopBar() {
  const t = useT();
  const name = useStore((s) => s.project.name);
  const dirty = useStore((s) => s.dirty);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const busy = useStore((s) => !!s.tasks.export);
  const [menu, setMenu] = useState(false);
  const [recent, setRecent] = useState<{ path: string; name: string }[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    void kg.project.recent().then(setRecent).catch(() => setRecent([]));
    const close = (e: MouseEvent): void => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  return (
    <header className="topbar">
      <div className="brand">
        <img className="app-icon" src={appIcon} alt="" width={26} height={26} draggable={false} />
        <span className="wordmark" aria-label="The K·Generator">
          <span className="wm-the">The</span> <span className="wm-k">K</span>
          <span className="wm-dot">·</span>
          <span className="wm-gen">Generator</span>
        </span>
      </div>

      <div className="project-name">
        <input
          value={name}
          spellCheck={false}
          onChange={(e) => useStore.getState().commit((p) => ({ ...p, name: e.target.value }), { key: 'name' })}
          aria-label={t('Project name')}
        />
        {dirty && <span className="dirty" title={t('Unsaved changes')} />}
      </div>

      <nav className="file-actions" ref={menuRef}>
        <button className="btn ghost w-88" onClick={() => void newProject()}>
          <Icon name="file" /> {t('New')}
        </button>
        <button className="btn ghost w-88" onClick={() => void openProject()}>
          <Icon name="folder" /> {t('Open')}
        </button>
        <button className="btn ghost w-88" onClick={() => void saveProject()}>
          <Icon name="save" /> {t('Save')}
        </button>
        {/* recent projects and Save as, next to Save */}
        <span className="menu-anchor">
          <button className="btn ghost icon-only" aria-label={t('Recent Projects')} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Icon name="dots" />
          </button>
          {menu && (
            <div className="menu" role="menu">
              <div className="menu-title">{t('Recent Projects')}</div>
              {recent.length === 0 && <div className="menu-empty">{t('Projects you save show up here.')}</div>}
              {recent.map((r) => (
                <button
                  key={r.path}
                  role="menuitem"
                  className="menu-item"
                  title={r.path}
                  onClick={() => {
                    setMenu(false);
                    void openProjectAt(r.path);
                  }}
                >
                  {r.name}
                </button>
              ))}
              <div className="menu-sep" />
              <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); void saveProject(true); }}>
                {t('Save as…')}
              </button>
            </div>
          )}
        </span>
        <span className="divider" />
        <button className="btn ghost icon-only" disabled={!canUndo} onClick={() => useStore.getState().undo()} aria-label={t('Undo')} title={t('Undo') + ' (Ctrl+Z)'}>
          <Icon name="undo" />
        </button>
        <button className="btn ghost icon-only" disabled={!canRedo} onClick={() => useStore.getState().redo()} aria-label={t('Redo')} title={t('Redo') + ' (Ctrl+Shift+Z)'}>
          <Icon name="redo" />
        </button>
      </nav>

      <div className="topbar-end">
        <button className="btn ghost icon-only" onClick={() => useStore.getState().set({ settingsOpen: true })} aria-label={t('Settings')} title={t('Settings') + ' (Ctrl+,)'}>
          <Icon name="gear" />
        </button>
        <button className="btn primary w-112" disabled={busy} onClick={() => useStore.getState().set({ exportOpen: true })}>
          <Icon name="export" /> {t('Export')}
        </button>
      </div>
    </header>
  );
}
