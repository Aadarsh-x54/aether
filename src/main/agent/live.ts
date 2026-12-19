// Live view: a hidden window holds a continuous video stream of the active display.
// Frames are grabbed from the stream instantly (no capture round-trip), and the stream
// tells the agent the moment the screen stops changing after an action, instead of
// waiting a fixed delay. If the stream is unavailable, Aether falls back to screenshots.
import { BrowserWindow, desktopCapturer, ipcMain, session, type Display } from 'electron';
import { join } from 'node:path';
import { IPC } from '../../shared/types';
import { logger } from '../logger';

const log = logger('live');

let win: BrowserWindow | null = null;
let targetDisplay: number | null = null;
let activeDisplay: number | null = null;
let ready = false;
let seq = 0;
const pending = new Map<number, (v: unknown) => void>();

export function installDisplayHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const src = sources.find((s) => s.display_id === String(targetDisplay)) ?? sources[0];
      callback(src ? { video: src } : {});
    } catch (e) {
      log.warn('Display media request failed', e);
      callback({});
    }
  });
  ipcMain.on(IPC.streamFrame, (_e, id: number, data: unknown) => {
    pending.get(id)?.(data);
    pending.delete(id);
  });
  ipcMain.on(IPC.streamSettled, (_e, id: number, data: unknown) => {
    pending.get(id)?.(data);
    pending.delete(id);
  });
  ipcMain.on(IPC.streamState, (_e, state: { ready: boolean; error?: string }) => {
    ready = state.ready;
    if (state.error) log.warn('Live view: ' + state.error);
    else if (state.ready) log.info(`Live view streaming display ${activeDisplay}`);
  });
}

function ensureWindow(): BrowserWindow {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    show: false,
    width: 320,
    height: 200,
    skipTaskbar: true,
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.loadFile(join(__dirname, 'renderer', 'stream.html'));
  win.on('closed', () => {
    win = null;
    ready = false;
  });
  return win;
}

/** Start (or retarget) the live stream for a display. Resolves once frames are flowing, or after 2.5 s. */
export async function startLive(display: Display): Promise<boolean> {
  const w = ensureWindow();
  if (ready && activeDisplay === display.id) return true;
  targetDisplay = display.id;
  activeDisplay = display.id;
  ready = false;
  const go = () =>
    w.webContents.send(IPC.streamStart, {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    });
  if (w.webContents.isLoading()) await new Promise<void>((r) => w.webContents.once('did-finish-load', () => r()));
  go();
  const t0 = Date.now();
  while (!ready && Date.now() - t0 < 2500) await new Promise((r) => setTimeout(r, 40));
  return ready;
}

export function stopLive() {
  if (win && !win.isDestroyed()) win.webContents.send(IPC.streamStop);
  ready = false;
  activeDisplay = null;
}

export function liveReadyFor(display: Display) {
  return ready && activeDisplay === display.id && !!win && !win.isDestroyed();
}

function request<T>(channel: string, payload: object, timeout: number): Promise<T | null> {
  if (!win || win.isDestroyed()) return Promise.resolve(null);
  const id = ++seq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(null);
    }, timeout);
    pending.set(id, (v) => {
      clearTimeout(timer);
      resolve(v as T);
    });
    win!.webContents.send(channel, { id, ...payload });
  });
}

/** Grab the newest live frame as JPEG base64 at the given size. */
export function grabLive(width: number, height: number, quality = 0.72) {
  return request<{ jpeg: string; width: number; height: number }>(IPC.streamGrab, { width, height, quality }, 1500);
}

/** Wait until the screen stops changing (or maxMs passes). Returns the ms waited, or null without live view. */
export function waitForSettle(maxMs = 1200, minMs = 60) {
  if (!ready) return Promise.resolve(null);
  return request<number>(IPC.streamSettle, { maxMs, minMs }, maxMs + 500);
}
