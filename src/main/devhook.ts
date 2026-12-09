import { app, type BrowserWindow } from 'electron';
import { existsSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Development-only test harness (never active in packaged builds):
// drop `eval.js` into ./.test to run it in the window and get `eval.out`,
// drop `snap.req` to get `snap.png`. Lets the app be checked without
// taking over the developer's screen.
export function installDevHook(win: BrowserWindow): void {
  if (app.isPackaged || process.env['KG_DEVHOOK'] !== '1') return;
  const dir = join(app.getAppPath(), '.test');
  if (!existsSync(dir)) return;
  let busy = false;
  const tick = async (): Promise<void> => {
    if (busy || win.isDestroyed()) return;
    busy = true;
    try {
      const evalFile = join(dir, 'eval.js');
      if (existsSync(evalFile)) {
        const code = readFileSync(evalFile, 'utf8');
        rmSync(evalFile);
        let out: string;
        try {
          out = JSON.stringify(await win.webContents.executeJavaScript(code, true), null, 1);
        } catch (e) {
          out = 'ERROR ' + (e instanceof Error ? e.message : String(e));
        }
        writeFileSync(join(dir, 'eval.out'), out ?? 'undefined');
      }
      const snap = join(dir, 'snap.req');
      if (existsSync(snap)) {
        rmSync(snap);
        // a hidden or minimised window stops painting; nudge a fresh frame first
        win.webContents.setBackgroundThrottling(false);
        win.webContents.invalidate();
        await new Promise((r) => setTimeout(r, 400));
        const img = await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true });
        writeFileSync(join(dir, 'snap.png'), img.toPNG());
        writeFileSync(join(dir, 'snap.txt'), JSON.stringify({ minimized: win.isMinimized(), visible: win.isVisible(), focused: win.isFocused(), bounds: win.getBounds() }));
      }
    } finally {
      busy = false;
    }
  };
  watch(dir, () => void tick());
  setInterval(() => void tick(), 1000);
}
