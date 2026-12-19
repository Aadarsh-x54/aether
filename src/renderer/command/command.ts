// The floating command surface: voice first, typing whenever you like.
import { aether } from '../shared/bridge';
import { Recorder } from '../shared/recorder';
import { chime, thinking } from '../shared/sound';
import type { AgentPhase, AgentStatus } from '../../shared/types';

const bar = document.getElementById('bar')!;
const input = document.getElementById('input') as HTMLInputElement;
const task = document.getElementById('task')!;
const hint = document.getElementById('hint')!;
const status = document.getElementById('status')!;
const statusText = document.getElementById('statusText')!;
const provider = document.getElementById('provider')!;
const stopBtn = document.getElementById('stopBtn')!;

stopBtn.addEventListener('mouseenter', () => void aether.barPointer(true));
stopBtn.addEventListener('mouseleave', () => void aether.barPointer(false));
stopBtn.addEventListener('click', () => {
  void aether.stop();
  void aether.barPointer(false);
});

const recorder = new Recorder();
let interactive = false;
let foregroundListening = false;
let listenMode = 'hotkey';
let sound = false;
let backgroundLoop = false;
let pendingAsk = false;

function setPhase(p: AgentPhase) {
  bar.dataset.phase = p;
}

function setLine(text: string, prov = '') {
  if (!text) {
    status.classList.remove('shown');
  } else {
    statusText.style.opacity = '0';
    setTimeout(() => {
      statusText.textContent = text;
      statusText.style.opacity = '1';
    }, 120);
    status.classList.add('shown');
  }
  provider.textContent = prov;
  requestAnimationFrame(fit);
}

function fit() {
  // Room for two lines of status when it is showing.
  void aether.resizeBar(status.classList.contains('shown') ? 118 : 64);
}

function show() {
  // Restart the entrance so every appearance feels deliberate.
  bar.classList.remove('visible');
  void bar.offsetWidth;
  requestAnimationFrame(() => bar.classList.add('visible'));
}

function hide() {
  bar.classList.remove('visible');
  stopForeground(false);
  setTimeout(() => void aether.hideBar(), 220);
}

// ───────────── Voice ─────────────

async function listenForeground() {
  if (foregroundListening) return;
  foregroundListening = true;
  setPhase('listening');
  input.placeholder = 'Listening…';
  hint.textContent = 'esc';
  try {
    const wav = await recorder.record({
      noSpeechTimeoutMs: 6000,
      onLevel: (l) => bar.style.setProperty('--level', String(l)),
    });
    foregroundListening = false;
    input.placeholder = 'What would you like?';
    if (!wav) {
      if (bar.dataset.phase === 'listening') setPhase('idle');
      return;
    }
    if (pendingAsk) input.placeholder = 'Your answer…';
    setPhase('transcribing');
    input.placeholder = 'One moment…';
    const said = await aether.transcribe(wav);
    input.placeholder = 'What would you like?';
    if (!said) {
      setPhase('idle');
      return;
    }
    input.value = said;
    setTimeout(() => submit(), 260);
  } catch (e) {
    foregroundListening = false;
    input.placeholder = 'What would you like?';
    setPhase('error');
    setLine((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  } finally {
    resumeBackground();
  }
}

function stopForeground(keep: boolean) {
  if (!foregroundListening) return;
  recorder.stop(keep);
  foregroundListening = false;
  input.placeholder = 'What would you like?';
  if (bar.dataset.phase === 'listening') setPhase('idle');
}

/** Always-on mode: listen for the wake word (and "stop") in the background. */
async function resumeBackground() {
  if (listenMode !== 'always' || backgroundLoop) return;
  backgroundLoop = true;
  while (listenMode === 'always') {
    if (foregroundListening) break;
    try {
      const wav = await recorder.record({ noSpeechTimeoutMs: 30000, endSilenceMs: 800, maxMs: 12000 });
      if (foregroundListening) break;
      if (wav) await aether.transcribe(wav, true);
    } catch {
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  backgroundLoop = false;
}

// ───────────── Input ─────────────

function submit() {
  const v = input.value.trim();
  if (!v) return;
  stopForeground(false);
  pendingAsk = false;
  task.textContent = v;
  input.value = '';
  setPhase('thinking');
  setLine('');
  if (sound) thinking();
  void aether.submit(v);
}

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    submit();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    if (foregroundListening) stopForeground(false);
    else hide();
  } else if (e.key === ',' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void aether.openSettings();
  } else if (foregroundListening && e.key.length === 1) {
    // Typing takes over from voice.
    stopForeground(false);
  }
});

window.addEventListener('blur', () => {
  if (interactive && !foregroundListening && !['thinking', 'acting', 'showing'].includes(bar.dataset.phase ?? '')) hide();
});

// ───────────── Main process events ─────────────

aether.onListen(({ interactive: inter, listen }) => {
  interactive = inter;
  bar.classList.toggle('passive', !inter);
  hint.style.display = inter ? '' : 'none';
  show();
  if (inter) {
    input.focus();
    input.select();
    if (pendingAsk) {
      input.placeholder = 'Your answer…';
    } else {
      input.placeholder = 'What would you like?';
      setLine('');
      setPhase('idle');
    }
    if (listen) {
      stopBackgroundForForeground();
      void listenForeground();
    }
  }
});

function stopBackgroundForForeground() {
  if (backgroundLoop) recorder.stop(false);
}

aether.onStatus((s: AgentStatus) => {
  setPhase(s.phase);
  bar.classList.toggle('review', !!s.review);
  const prov = s.phase === 'thinking' || s.phase === 'acting' ? s.provider ?? '' : '';
  if (s.ask) {
    // A question from Aether: keep it visible and wait for the answer.
    pendingAsk = true;
    setLine(s.line);
    return;
  }
  setLine(s.line, prov);
});

aether.onChime(() => chime());
aether.onListenMode((m) => {
  listenMode = m;
  if (m === 'always') void resumeBackground();
  else if (backgroundLoop && !foregroundListening) recorder.stop(false);
});

void aether.getSettings().then((r: { settings: { listen: string; sound: boolean } }) => {
  listenMode = r.settings.listen;
  sound = r.settings.sound;
  void resumeBackground();
});
setInterval(() => {
  void aether.getSettings().then((r: { settings: { sound: boolean } }) => (sound = r.settings.sound));
}, 10000);
