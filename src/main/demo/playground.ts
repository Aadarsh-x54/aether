// The playground window used by the demo and the self-test.
import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';

let win: BrowserWindow | null = null;

export async function openPlayground(): Promise<BrowserWindow> {
  if (win && !win.isDestroyed()) {
    win.show();
    return win;
  }
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const wa = d.workArea;
  const width = Math.min(940, wa.width - 40);
  const height = Math.min(560, wa.height - 220);
  win = new BrowserWindow({
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + Math.max(190, (wa.height - height) / 2 + 60)),
    width,
    height,
    title: 'Notes — Aether Playground',
    autoHideMenuBar: true,
    backgroundColor: '#f6f7f9',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  await win.loadFile(join(__dirname, 'renderer', 'playground.html'));
  win.show();
  win.focus();
  await new Promise((r) => setTimeout(r, 400));
  return win;
}

export function playground(): BrowserWindow | null {
  return win && !win.isDestroyed() ? win : null;
}

export async function evalIn<T>(js: string): Promise<T> {
  const w = playground();
  if (!w) throw new Error('Playground is not open');
  return (await w.webContents.executeJavaScript(js, true)) as T;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Centre and size of an element, in global screen DIP. */
export async function box(selector: string): Promise<Box> {
  const w = playground();
  if (!w) throw new Error('Playground is not open');
  const r = await evalIn<{ x: number; y: number; w: number; h: number } | null>(
    `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`,
  );
  if (!r) throw new Error(`No element ${selector}`);
  const c = w.getContentBounds();
  return { x: c.x + r.x, y: c.y + r.y, w: r.w, h: r.h };
}

export async function events(): Promise<{ type: string; id: string; value?: string }[]> {
  return evalIn('window.__log.slice()');
}

export async function clearEvents() {
  await evalIn('window.__log.length = 0');
}
