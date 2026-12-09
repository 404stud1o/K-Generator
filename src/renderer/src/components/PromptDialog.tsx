import { useEffect, useRef } from 'react';
import { usePrompt } from '../lib/prompt';
import { titleCase } from './controls';

export function PromptDialog() {
  const req = usePrompt((s) => s.req);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (req && !d.open) d.showModal();
    if (!req && d.open) d.close();
    if (req) {
      const focus = d.querySelector<HTMLButtonElement>(`button[data-id="${req.focusId ?? req.buttons.find((b) => b.kind === 'primary')?.id ?? req.cancelId}"]`);
      focus?.focus();
    }
  }, [req]);

  return (
    <dialog
      ref={dialog}
      className="prompt-dialog"
      aria-labelledby="prompt-title"
      aria-describedby={req?.message ? 'prompt-message' : undefined}
      onCancel={(e) => {
        e.preventDefault();
        req?.resolve(req.cancelId);
      }}
    >
      {req && (
        <>
          <div className="prompt-body">
            <h2 id="prompt-title">{req.title}</h2>
            {req.message && <p id="prompt-message">{req.message}</p>}
          </div>
          <footer>
            {req.buttons.map((b) => (
              <button key={b.id} data-id={b.id} className={'btn w-120 ' + (b.kind === 'primary' ? 'primary' : b.kind === 'danger' ? 'danger' : b.kind === 'ghost' ? 'ghost' : '')} onClick={() => req.resolve(b.id)}>
                {titleCase(b.label)}
              </button>
            ))}
          </footer>
        </>
      )}
    </dialog>
  );
}
