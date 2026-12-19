// The three surfaces: the command bar, the annotation overlay and the preference window.
import { app, BrowserWindow, screen, type Display } from 'electron';
import { join } from 'node:path';
import { IPC, type AgentStatus, type Annotation } from '../shared/types';
import { logger } from './logger';

const log = logger('windows');
const IS_MAC = process.platform === 'darwin';
const BAR_W = 640;
const BAR_H = 64;

const preload = () => join(__dirname, 'preload.js');
const page = (name: string) => join(__dirname, 'renderer', `${name}.html`);

function hardened(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', (_e, d) => log.error(`Renderer gone: ${d.reason}`));
}

// ───────────────────────── Command bar ─────────────────────────

let bar: BrowserWindow | null = null;
let barHeight = BAR_H;

export function createBar(): BrowserWindow {
  bar = new BrowserWindow({
    width: BAR_W,
    height: BAR_H,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    ...(IS_MAC ? { vibrancy: 'hud' as const, visualEffectState: 'active' as const, type: 'panel' } : {}),
    webPreferences: { preload: preload(), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false },
  });
  bar.setAlwaysOnTop(true, 'pop-up-menu');
  bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // The model never sees Aether's own surfaces.
  bar.setContentProtection(true);
  hardened(bar);
  bar.loadFile(page('command'));
  return bar;
}

function placeBar(display: Display) {
  if (!bar) return;
  const wa = display.workArea;
  bar.setBounds({ x: Math.round(wa.x + (wa.width - BAR_W) / 2), y: Math.round(wa.y + Math.min(96, wa.height * 0.09)), width: BAR_W, height: barHeight });
}

export function getBar() {
  return bar;
}

/** Interactive: focused, accepts input. */
export function showBarInteractive(listen: boolean) {
  if (!bar) return;
  placeBar(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
  bar.setIgnoreMouseEvents(false);
  bar.setFocusable(true);
  bar.show();
  bar.focus();
  bar.webContents.send(IPC.listen, { interactive: true, listen });
}

/** Passive: shows status while acting, never takes focus, lets clicks pass through. */
export function showBarPassive() {
  if (!bar) return;
  // Clicks pass through to the user's app, except over the Stop button (see setBarPointer).
  bar.setIgnoreMouseEvents(true, { forward: true });
  bar.setFocusable(false);
  if (!bar.isVisible()) {
    placeBar(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
    bar.showInactive();
  }
  bar.webContents.send(IPC.listen, { interactive: false, listen: false });
}

/** While the pointer is over the Stop button, the bar accepts the click. */
export function setBarPointer(on: boolean) {
  if (!bar) return;
  if (on) bar.setIgnoreMouseEvents(false);
  else bar.setIgnoreMouseEvents(true, { forward: true });
}

export function hideBar() {
  if (!bar || !bar.isVisible()) return;
  bar.hide();
  // On macOS, return focus to whatever the user was in (unless Preferences is open).
  if (IS_MAC && !(settings && !settings.isDestroyed() && settings.isVisible())) app.hide();
}

export function resizeBar(h: number) {
  if (!bar) return;
  barHeight = Math.max(BAR_H, Math.min(240, Math.round(h)));
  const b = bar.getBounds();
  bar.setBounds({ ...b, height: barHeight });
}

export function sendStatus(s: AgentStatus) {
  bar?.webContents.send(IPC.status, s);
  settings?.webContents.send(IPC.status, s);
}

// ───────────────────────── Overlay ─────────────────────────

let overlay: BrowserWindow | null = null;

export function ensureOverlay(display: Display): BrowserWindow {
  if (!overlay || overlay.isDestroyed()) {
    overlay = new BrowserWindow({
      ...display.bounds,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      enableLargerThanScreen: true,
      backgroundColor: '#00000000',
      ...(IS_MAC ? { type: 'panel' } : {}),
      webPreferences: { preload: preload(), contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.setIgnoreMouseEvents(true);
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlay.setContentProtection(true);
    hardened(overlay);
    overlay.loadFile(page('overlay'));
  }
  overlay.setBounds(display.bounds);
  if (!overlay.isVisible()) overlay.showInactive();
  return overlay;
}

export function overlayBounds() {
  return overlay && !overlay.isDestroyed() ? overlay.getBounds() : null;
}

export function annotate(shapes: Annotation[]) {
  const first = shapes[0];
  if (!first) return;
  const display = screen.getDisplayNearestPoint({ x: Math.round(first.x), y: Math.round(first.y) });
  const win = ensureOverlay(display);
  const o = win.getBounds();
  const local = shapes.map((s) =>
    s.kind === 'arrow' ? { ...s, x: s.x - o.x, y: s.y - o.y, x2: s.x2 - o.x, y2: s.y2 - o.y } : { ...s, x: s.x - o.x, y: s.y - o.y },
  );
  const send = () => win.webContents.send(IPC.annotate, local);
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
}

export function sendCursor(p: { x: number; y: number; visible: boolean }) {
  if (!overlay || overlay.isDestroyed()) return;
  const o = overlay.getBounds();
  overlay.webContents.send(IPC.cursor, { x: p.x - o.x, y: p.y - o.y, visible: p.visible });
}

export function hideOverlaySoon() {
  setTimeout(() => {
    if (overlay && !overlay.isDestroyed()) overlay.hide();
  }, 2200);
}

/** On Linux content protection is unavailable, so Aether steps out of frame before each capture. */
export async function hideForCapture() {
  if (process.platform !== 'linux') return;
  bar?.setOpacity(0);
  overlay?.setOpacity(0);
  await new Promise((r) => setTimeout(r, 60));
  setTimeout(() => {
    bar?.setOpacity(1);
    overlay?.setOpacity(1);
  }, 250);
}

// ───────────────────────── Preferences ─────────────────────────

let settings: BrowserWindow | null = null;

export function openSettings() {
  if (settings && !settings.isDestroyed()) {
    settings.show();
    settings.focus();
    return settings;
  }
  settings = new BrowserWindow({
    width: 780,
    height: 680,
    minWidth: 680,
    minHeight: 560,
    show: false,
    frame: IS_MAC,
    titleBarStyle: IS_MAC ? 'hiddenInset' : undefined,
    backgroundColor: '#0F0F0F',
    title: 'Aether',
    autoHideMenuBar: true,
    webPreferences: { preload: preload(), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  hardened(settings);
  settings.loadFile(page('settings'));
  settings.once('ready-to-show', () => settings?.show());
  settings.on('closed', () => (settings = null));
  return settings;
}

export function closeSettings() {
  settings?.close();
}
