// The preference window and the first-run welcome.
import { aether } from '../shared/bridge';
import type { HardwareReport, KeyStatus, Mode, ProviderId, Settings } from '../../shared/types';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let settings: Settings;
let keys: KeyStatus;
let platform = '';
let hw: (HardwareReport & { visionModels: string[] }) | null = null;

// ───────── Saving ─────────

let savedTimer: number | undefined;
async function save(patch: Partial<Settings>) {
  const r = await aether.setSettings(patch);
  settings = r.settings;
  $('chain').textContent = chainText(r.chain);
  const n = $('savedNote');
  n.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => n.classList.remove('show'), 1400);
}

function chainText(chain: string) {
  return chain ? `Order: ${chain}` : '';
}

// ───────── Segmented controls ─────────

function segmented(id: string, value: string, onPick: (v: string) => void) {
  const root = $(id);
  const thumb = root.querySelector<HTMLElement>('.thumb')!;
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
  const set = (v: string) => {
    buttons.forEach((b) => {
      const on = b.dataset.v === v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
      if (on) {
        thumb.style.width = `${b.offsetWidth}px`;
        thumb.style.transform = `translateX(${b.offsetLeft - 3}px)`;
      }
    });
  };
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      set(b.dataset.v!);
      onPick(b.dataset.v!);
    }),
  );
  requestAnimationFrame(() => set(value));
  return set;
}

// ───────── Hotkey capture ─────────

function hotkeyField(id: string, get: () => string, put: (v: string) => void) {
  const el = $<HTMLInputElement>(id);
  el.value = pretty(get());
  el.addEventListener('focus', () => {
    el.classList.add('capturing');
    el.value = 'Press keys…';
  });
  el.addEventListener('blur', () => {
    el.classList.remove('capturing');
    el.value = pretty(get());
  });
  el.addEventListener('keydown', (e) => {
    e.preventDefault();
    if (e.key === 'Escape') return el.blur();
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.metaKey) mods.push(platform === 'darwin' ? 'Cmd' : 'Super');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    const k = keyName(e);
    if (!k || !mods.length) return;
    const accel = [...mods, k].join('+');
    put(accel);
    el.blur();
  });
}

function keyName(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  if (e.code === 'Space') return 'Space';
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3);
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  if (/^F\d{1,2}$/.test(e.key)) return e.key;
  const map: Record<string, string> = { Period: '.', Comma: ',', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`', Minus: '-', Equal: '=', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace' };
  return map[e.code] ?? null;
}

function pretty(accel: string) {
  if (platform !== 'darwin') return accel.replace(/\+/g, ' + ');
  return accel.replace(/Cmd\+?/g, '⌘').replace(/Alt\+?/g, '⌥').replace(/Shift\+?/g, '⇧').replace(/Ctrl\+?/g, '⌃');
}

// ───────── Local models ─────────

function renderLocal() {
  const sel = $<HTMLSelectElement>('ollamaModel');
  sel.innerHTML = '';
  const models = hw?.visionModels ?? [];
  const list = models.length ? models : [settings.ollama.model];
  for (const m of list) {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = models.length ? m : `${m} (not installed)`;
    sel.appendChild(o);
  }
  sel.value = settings.ollama.model;
  const running = !!hw?.ollamaRunning;
  $('ollamaDot').classList.toggle('on', running && models.length > 0);
  $('ollamaState').textContent = !running
    ? 'Not running'
    : models.length
      ? `${models.length} vision model${models.length > 1 ? 's' : ''} available`
      : 'Running · no vision model yet';
  $('pullHint').textContent =
    !running || !models.length ? `To run privately, install Ollama and run:  ollama pull ${hw?.recommendedModel ?? 'qwen2.5vl:7b'}` : '';
  $('whisperDot').classList.toggle('on', !!hw?.whisperRunning);
  $('voiceNote').textContent =
    settings.mode !== 'local' && keys.groq
      ? 'Speech is transcribed by Groq Whisper (fastest). Local whisper is used if it fails.'
      : hw?.whisperRunning
        ? 'Speech is transcribed on this machine by whisper.cpp.'
        : 'For voice, add a Groq key, or run a local whisper.cpp server (see README). Typing always works.';
}

function renderKeys() {
  document.querySelectorAll<HTMLElement>('.key').forEach((f) => {
    const id = f.dataset.provider as keyof KeyStatus;
    const has = keys[id];
    f.classList.toggle('has-key', has);
    const input = f.querySelector('input')!;
    input.placeholder = has ? '••••••••  saved' : input.placeholder.replace('••••••••  saved', '');
    if (!has && !input.placeholder) input.placeholder = 'paste key';
  });
}

async function test(btn: HTMLButtonElement, id: ProviderId) {
  btn.classList.remove('ok', 'bad');
  btn.textContent = '…';
  const r = await aether.testProvider(id);
  btn.textContent = r.ok ? `${(r.ms / 1000).toFixed(1)}s` : 'Failed';
  btn.title = r.message;
  btn.classList.add(r.ok ? 'ok' : 'bad');
  setTimeout(() => {
    btn.textContent = 'Test';
    btn.classList.remove('ok', 'bad');
  }, 4000);
}

// ───────── First run ─────────

async function firstRun() {
  const w = $('welcome');
  w.hidden = false;
  $('finish').hidden = false;
  const report = hw ?? (await aether.hardware(true));
  hw = report;
  $('hwMachine').textContent = `${report.ramGB} GB · ${report.cores} cores`;
  $('hwGpu').textContent = report.vramGB ? `${report.gpu} · ${report.vramGB} GB` : report.gpu;
  $('hwOllama').textContent = report.ollamaRunning
    ? report.ollamaVisionModels.length
      ? report.ollamaVisionModels.slice(0, 2).join(', ')
      : 'Ollama running · none yet'
    : 'Ollama not found';
  const label: Record<Mode, string> = { local: 'Local Only', hybrid: 'Hybrid', cloud: 'Cloud Fast' };
  $("hwSuggest").textContent = `${label[report.recommendedMode as Mode]} · ${report.recommendedModel}`;
  $('begin').addEventListener('click', async () => {
    await save({ mode: report.recommendedMode });
    setMode(report.recommendedMode);
    w.classList.add('leaving');
    setTimeout(() => (w.hidden = true), 650);
  });
}
let setMode: (v: string) => void = () => {};

// ───────── Boot ─────────

async function init() {
  const r = await aether.getSettings();
  settings = r.settings;
  keys = r.keys;
  platform = r.platform;
  document.body.classList.toggle('mac', platform === 'darwin');
  $('chain').textContent = chainText(r.chain);

  setMode = segmented('mode', settings.mode, (v) => save({ mode: v as Mode }).then(renderLocal));
  segmented('listen', settings.listen, (v) => save({ listen: v as Settings['listen'] }));
  segmented('cursorSpeed', settings.cursorSpeed, (v) => save({ cursorSpeed: v as Settings['cursorSpeed'] }));

  const bindText = (id: string, get: () => string | number, put: (v: string) => Partial<Settings>) => {
    const el = $<HTMLInputElement>(id);
    el.value = String(get());
    el.addEventListener('change', () => save(put(el.value.trim())));
  };
  bindText('ollamaHost', () => settings.ollama.host, (v) => ({ ollama: { ...settings.ollama, host: v } }));
  bindText('groqModel', () => settings.groq.model, (v) => ({ groq: { ...settings.groq, model: v } }));
  bindText('geminiModel', () => settings.gemini.model, (v) => ({ gemini: { model: v } }));
  bindText('anthropicModel', () => settings.anthropic.model, (v) => ({ anthropic: { model: v } }));
  bindText('localTimeout', () => Math.round(settings.localTimeoutMs / 1000), (v) => ({ localTimeoutMs: Number(v) * 1000 }));
  bindText('wakeWord', () => settings.wakeWord, (v) => ({ wakeWord: v.toLowerCase() }));
  bindText('whisperHost', () => settings.whisper.host, (v) => ({ whisper: { host: v } }));
  bindText('maxSteps', () => settings.maxSteps, (v) => ({ maxSteps: Number(v) }));
  bindText('reviewSeconds', () => settings.reviewSeconds, (v) => ({ reviewSeconds: Number(v) }));
  bindText('memFrames', () => settings.visualMemoryFrames, (v) => ({ visualMemoryFrames: Number(v) }));

  const bindCheck = (id: string, get: () => boolean, put: (v: boolean) => Partial<Settings>) => {
    const el = $<HTMLInputElement>(id);
    el.checked = get();
    el.addEventListener('change', () => save(put(el.checked)));
  };
  bindCheck('autoSelect', () => settings.ollama.autoSelect, (v) => ({ ollama: { ...settings.ollama, autoSelect: v } }));
  bindCheck('cursorRing', () => settings.cursorRing, (v) => ({ cursorRing: v }));
  bindCheck('sound', () => settings.sound, (v) => ({ sound: v }));
  bindCheck('liveView', () => settings.liveView, (v) => ({ liveView: v }));

  $<HTMLSelectElement>('ollamaModel').addEventListener('change', (e) => {
    const model = (e.target as HTMLSelectElement).value;
    // Picking a model by hand turns automatic choice off.
    $<HTMLInputElement>('autoSelect').checked = false;
    void save({ ollama: { ...settings.ollama, model, autoSelect: false } });
  });

  hotkeyField('hkSummon', () => settings.hotkeys.summon, (v) => save({ hotkeys: { ...settings.hotkeys, summon: v } }));
  hotkeyField('hkStop', () => settings.hotkeys.stop, (v) => save({ hotkeys: { ...settings.hotkeys, stop: v } }));

  document.querySelectorAll<HTMLElement>('.key').forEach((f) => {
    const id = f.dataset.provider as keyof KeyStatus;
    const input = f.querySelector('input')!;
    const saveBtn = f.querySelector<HTMLButtonElement>('[data-save]')!;
    const commit = async () => {
      keys = await aether.setKey(id, input.value);
      input.value = '';
      renderKeys();
      const g = await aether.getSettings();
      $('chain').textContent = chainText(g.chain);
      saveBtn.textContent = 'Saved';
      setTimeout(() => (saveBtn.textContent = 'Save'), 1500);
    };
    saveBtn.addEventListener('click', commit);
    input.addEventListener('keydown', (e) => e.key === 'Enter' && commit());
  });
  document.querySelectorAll<HTMLButtonElement>('[data-test]').forEach((b) => b.addEventListener('click', () => test(b, b.dataset.test as ProviderId)));
  document.querySelectorAll<HTMLElement>('[data-link]').forEach((a) => a.addEventListener('click', () => aether.openExternal(a.dataset.link!)));

  $('close').addEventListener('click', () => window.close());
  $('finish').addEventListener('click', () => aether.completeFirstRun());

  renderKeys();
  if (!settings.firstRunComplete) await firstRun();
  hw = await aether.hardware(false);
  renderLocal();
}

void init();
