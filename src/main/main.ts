// Aether — main process. Wires the agent, the surfaces, hotkeys and IPC together.
import { app, globalShortcut, ipcMain, screen, session, shell, systemPreferences } from 'electron';
import { IPC, type AgentStatus, type KeyStatus, type ProviderId, type Settings } from '../shared/types';
import { Agent, type RunOutcome } from './agent/loop';
import { installDisplayHandler, startLive, stopLive } from './agent/live';
import { openPlayground } from './demo/playground';
import { DEMO_TASK, scriptedProvider } from './demo/scripted';
import { selfTest } from './demo/selftest';
import { store } from './config';
import { chooseModel, detectHardware, isVisionModel } from './hardware';
import { logger, logPath } from './logger';
import { describeChain, providers, setOverride } from './providers/router';
import { StatusTray } from './tray';
import { transcribe } from './voice/stt';
import * as win from './windows';

const log = logger('main');
const IS_MAC = process.platform === 'darwin';
const STOP_WORDS = /^\s*(stop|wait|no|cancel|hold on|pause|enough)\b/i;
const ARGS = process.argv;
const DEMO = ARGS.includes('--demo') || ARGS.includes('--demo-live');
const SELFTEST = ARGS.includes('--selftest');

process.on('uncaughtException', (e) => log.error('Uncaught exception', e));
process.on('unhandledRejection', (e) => log.error('Unhandled rejection', e));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => summon());
  app.whenReady().then(boot).catch((e) => log.error('Boot failed', e));
}

app.on('window-all-closed', () => {
  /* Aether lives in the tray; closing windows never quits it. */
});
app.on('will-quit', () => globalShortcut.unregisterAll());

let tray: StatusTray | null = null;
let cursorTimer: NodeJS.Timeout | null = null;
let lastStatus: AgentStatus = { phase: 'idle', line: '' };
let fadeTimer: NodeJS.Timeout | null = null;

const agent = new Agent({
  status: (s) => setStatus(s),
  annotate: (shapes) => win.annotate(shapes),
  thinkingPulse: () => tray?.pulse(),
  // The scripted demo planner doesn't look at pixels, so Linux needn't blink the UI out of frame.
  beforeCapture: () => (DEMO && !ARGS.includes('--demo-live') ? Promise.resolve() : win.hideForCapture()),
  chime: () => {
    if (store.get().sound) win.getBar()?.webContents.send(IPC.chime, 'done');
  },
});

function setStatus(s: AgentStatus) {
  lastStatus = s;
  win.sendStatus(s);
  tray?.setTooltip(s.line ? `Aether — ${s.line}` : 'Aether');
}

async function boot() {
  store.load();
  if (IS_MAC) app.dock?.hide();
  log.info(`Aether ${app.getVersion()} starting on ${process.platform}. Logs: ${logPath()}`);

  // Microphone access for our own pages only; everything else is denied.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    const ours = wc.getURL().startsWith('file://');
    cb(ours && (permission === 'media' || permission === 'display-capture' || permission === 'clipboard-sanitized-write'));
  });
  session.defaultSession.setPermissionCheckHandler(
    (wc, permission) => !!wc?.getURL().startsWith('file://') && (permission === 'media' || (permission as string) === 'display-capture'),
  );
  installDisplayHandler();

  win.createBar();
  tray = new StatusTray({ summon: () => summon(), settings: () => win.openSettings(), quit: () => app.quit(), stop: () => agent.stop() });
  registerIpc();
  registerHotkeys();
  let hk = JSON.stringify(store.get().hotkeys);
  store.onChange((st) => {
    if (JSON.stringify(st.hotkeys) !== hk) {
      hk = JSON.stringify(st.hotkeys);
      registerHotkeys();
    }
  });

  if (IS_MAC) {
    // Prompts once for Accessibility, which macOS requires for mouse and keyboard control.
    systemPreferences.isTrustedAccessibilityClient(true);
  }

  if (SELFTEST) {
    await prepareLocal();
    await selfTest(runCommand, { exit: ARGS.includes('--exit'), model: ARGS.includes('--model') });
    return;
  }
  if (DEMO) {
    await prepareLocal();
    await demo(ARGS.includes('--demo-live'));
    return;
  }
  if (!store.get().firstRunComplete) win.openSettings();
  void prepareLocal();
}

/**
 * The demo: opens the Notes playground, "types" a request into the command bar, and lets
 * Aether carry it out. With --demo-live the real configured model plans every step.
 */
async function demo(live: boolean) {
  await openPlayground();
  const scripted = scriptedProvider();
  if (!live) setOverride(scripted);
  await new Promise((r) => setTimeout(r, 700));
  win.showBarInteractive(false);
  const bar = win.getBar()!;
  await new Promise((r) => setTimeout(r, 650));
  for (let i = 1; i <= DEMO_TASK.length; i++) {
    await bar.webContents.executeJavaScript(`document.getElementById('input').value = ${JSON.stringify(DEMO_TASK.slice(0, i))}`);
    await new Promise((r) => setTimeout(r, 22));
  }
  await new Promise((r) => setTimeout(r, 450));
  await bar.webContents.executeJavaScript(`document.getElementById('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  // Wait for the task to start and finish.
  const t0 = Date.now();
  while (!agent.running && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 50));
  while (agent.running) await new Promise((r) => setTimeout(r, 100));
  log.info(`Demo finished: ${lastStatus.line}`);
  if (!live) setOverride(null);
  if (ARGS.includes('--exit')) setTimeout(() => app.exit(0), 4500);
}

/** Picks the best local model the machine can run smoothly, then loads it so the first command is instant. */
async function prepareLocal() {
  const hw = await detectHardware(true);
  const s = store.get();
  if (s.ollama.autoSelect && hw.ollamaVisionModels.length) {
    const budget = (hw.vramGB ?? Math.floor(hw.ramGB / 2)) + 2;
    const best = chooseModel(hw.ollamaVisionModels, budget);
    if (best && best !== s.ollama.model) {
      log.info(`Auto-selected local model ${best}`);
      store.update({ ollama: { ...s.ollama, model: best } });
    }
  }
  if (hw.ollamaRunning && hw.ollamaModels.includes(store.get().ollama.model)) {
    await providers.ollama.warm();
  } else {
    providers.ollama.ready = false;
  }
  log.info('Model chain: ' + describeChain());
}

// ───────────────────────── Commands ─────────────────────────

function summon() {
  if (agent.running) {
    // Summoning mid-task is an interruption: yield first, then listen.
    agent.stop('Paused. What would you like?');
  }
  if (fadeTimer) clearTimeout(fadeTimer);
  win.showBarInteractive(store.get().listen === 'hotkey' || store.get().listen === 'always');
}

let liveIdle: NodeJS.Timeout | null = null;

async function runCommand(text: string): Promise<RunOutcome> {
  const t = text.trim();
  const none: RunOutcome = { kind: 'stopped', reason: '' };
  if (!t) return none;
  if (STOP_WORDS.test(t) && t.split(/\s+/).length <= 3) {
    agent.stop();
    win.hideBar();
    return none;
  }
  if (/^(preferences|settings|open (preferences|settings))$/i.test(t)) {
    win.hideBar();
    win.openSettings();
    return none;
  }
  if (fadeTimer) clearTimeout(fadeTimer);

  // Give focus back to the user's app before acting, then show quiet status.
  win.hideBar();
  await new Promise((r) => setTimeout(r, IS_MAC ? 220 : 120));
  win.showBarPassive();
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  win.ensureOverlay(display);
  if (liveIdle) clearTimeout(liveIdle);
  if (store.get().liveView) {
    const ok = await startLive(display);
    if (!ok) log.warn('Live view unavailable; using screenshots for this task.');
  }
  startCursorRing();
  registerEscape(true);

  const outcome = await agent.submit(t);
  // Keep the stream warm briefly for a follow-up, then release the screen.
  liveIdle = setTimeout(() => stopLive(), 60000);
  registerEscape(false);
  stopCursorRing();
  win.hideOverlaySoon();
  log.info('Outcome', outcome);

  if (outcome.kind === 'ask') {
    win.showBarInteractive(false);
    return outcome;
  }
  // Let the final line breathe, then fade away.
  fadeTimer = setTimeout(() => win.hideBar(), outcome.kind === 'error' ? 5200 : 2600);
  return outcome;
}

function startCursorRing() {
  if (!store.get().cursorRing) return;
  stopCursorRing();
  cursorTimer = setInterval(() => {
    const p = screen.getCursorScreenPoint();
    win.sendCursor({ ...p, visible: true });
  }, 16);
}

function stopCursorRing() {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = null;
  win.sendCursor({ x: 0, y: 0, visible: false });
}

// ───────────────────────── Hotkeys ─────────────────────────

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const { summon: summonKey, stop } = store.get().hotkeys;
  const ok1 = safeRegister(summonKey, summon);
  const ok2 = safeRegister(stop, () => agent.stop());
  if (agent.running) registerEscape(true);
  if (!ok1) log.warn(`Could not register summon hotkey ${summonKey}`);
  if (!ok2) log.warn(`Could not register stop hotkey ${stop}`);
}

function registerEscape(on: boolean) {
  if (on) safeRegister('Escape', () => agent.stop());
  else if (globalShortcut.isRegistered('Escape')) globalShortcut.unregister('Escape');
}

function safeRegister(accel: string, fn: () => void): boolean {
  try {
    return globalShortcut.register(accel, fn);
  } catch (e) {
    log.warn(`Invalid accelerator ${accel}`, e);
    return false;
  }
}

// ───────────────────────── IPC ─────────────────────────

function registerIpc() {
  ipcMain.handle(IPC.submit, (_e, text: string) => {
    void runCommand(String(text ?? '').slice(0, 4000));
  });
  ipcMain.handle(IPC.stop, () => agent.stop());
  ipcMain.handle(IPC.hideBar, () => {
    if (!agent.running) win.hideBar();
  });
  ipcMain.handle(IPC.resizeBar, (_e, h: number) => win.resizeBar(Number(h)));
  ipcMain.handle(IPC.barPointer, (_e, on: boolean) => win.setBarPointer(!!on));
  ipcMain.handle(IPC.audio, async (_e, data: ArrayBuffer, opts?: { background?: boolean }) => {
    const text = await transcribe(Buffer.from(data));
    if (!text) return '';
    if (opts?.background) {
      // Always-on listening: a stop word interrupts; the wake word starts a command.
      if (agent.running && STOP_WORDS.test(text)) {
        agent.stop();
        return '';
      }
      const wake = store.get().wakeWord.trim().toLowerCase();
      const m = text.toLowerCase().replace(/[^\w\s']/g, ' ').trim();
      if (wake && m.startsWith(wake)) {
        const cmd = text.slice(text.toLowerCase().indexOf(wake) + wake.length).replace(/^[\s,.:!?-]+/, '');
        if (cmd) void runCommand(cmd);
        else summon();
      }
      return '';
    }
    return text;
  });
  ipcMain.handle(IPC.getSettings, () => ({ settings: store.get(), keys: store.keyStatus(), chain: describeChain(), status: lastStatus, platform: process.platform }));
  ipcMain.handle(IPC.setSettings, async (_e, patch: Partial<Settings>) => {
    const prevModel = store.get().ollama.model;
    const prevHost = store.get().ollama.host;
    const s = store.update(patch);
    if (s.ollama.model !== prevModel || s.ollama.host !== prevHost) void prepareLocal();
    win.getBar()?.webContents.send(IPC.listenMode, s.listen);
    return { settings: s, chain: describeChain() };
  });
  ipcMain.handle(IPC.setKey, (_e, name: keyof KeyStatus, value: string) => {
    if (!['groq', 'gemini', 'anthropic'].includes(name)) return store.keyStatus();
    store.setKey(name, String(value ?? ''));
    return store.keyStatus();
  });
  ipcMain.handle(IPC.getKeyStatus, () => store.keyStatus());
  ipcMain.handle(IPC.hardware, async (_e, force?: boolean) => {
    const hw = await detectHardware(!!force);
    return { ...hw, visionModels: hw.ollamaModels.filter(isVisionModel) };
  });
  ipcMain.handle(IPC.testProvider, async (_e, id: ProviderId) => testProvider(id));
  ipcMain.handle(IPC.openSettings, () => {
    win.hideBar();
    win.openSettings();
  });
  ipcMain.handle(IPC.completeFirstRun, async () => {
    store.update({ firstRunComplete: true });
    await prepareLocal();
    win.closeSettings();
    setTimeout(() => win.showBarInteractive(false), 350);
  });
  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    const allowed = ['https://ollama.com', 'https://console.groq.com', 'https://aistudio.google.com', 'https://console.anthropic.com', 'https://github.com/ggml-org/whisper.cpp'];
    if (allowed.some((a) => String(url).startsWith(a))) void shell.openExternal(url);
    else if (url === 'logs') void shell.showItemInFolder(logPath());
  });
}

/** A tiny round-trip with a 64×64 test image, so the user knows a backend truly works. */
async function testProvider(id: ProviderId): Promise<{ ok: boolean; ms: number; message: string }> {
  const p = providers[id];
  const t0 = Date.now();
  if (id === 'ollama') {
    await providers.ollama.warm();
  }
  if (!p.usable()) return { ok: false, ms: 0, message: id === 'ollama' ? 'Ollama is not running or the model is not installed.' : 'No key set.' };
  try {
    const img = (await import('electron')).nativeImage.createFromBitmap(Buffer.alloc(64 * 64 * 4, 200), { width: 64, height: 64 });
    const text = await p.complete({
      system: 'Reply with JSON only.',
      text: 'Reply exactly with {"ok":true}.',
      images: [{ jpeg: img.toJPEG(70).toString('base64'), caption: 'Test image.' }],
      signal: AbortSignal.timeout(30000),
      maxTokens: 20,
    });
    return { ok: /ok/i.test(text), ms: Date.now() - t0, message: 'Ready' };
  } catch (e) {
    log.warn(`Test of ${id} failed`, e);
    return { ok: false, ms: Date.now() - t0, message: (e as Error).message.slice(0, 160) };
  }
}
