// Speech-to-text. Renderers record 16 kHz mono WAV; this turns it into text.
//   Local Only → whisper.cpp server on this machine (never leaves the device).
//   Hybrid / Cloud Fast → Groq Whisper large-v3 (fastest), else local whisper.cpp.
import { store } from '../config';
import { logger } from '../logger';
import { isLoopback } from '../providers/ollama';

const log = logger('stt');

async function whisperLocal(wav: Buffer, signal: AbortSignal): Promise<string> {
  const host = store.get().whisper.host;
  if (!isLoopback(host)) throw new Error('Local speech recognition must run on this machine.');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav');
  form.append('response_format', 'json');
  form.append('temperature', '0');
  const res = await fetch(new URL('/inference', host), { method: 'POST', body: form, signal });
  if (!res.ok) throw new Error(`whisper.cpp HTTP ${res.status}`);
  const data = (await res.json()) as { text?: string };
  return (data.text ?? '').trim();
}

async function whisperGroq(wav: Buffer, signal: AbortSignal): Promise<string> {
  const key = store.key('groq');
  if (!key) throw new Error('No Groq key');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', store.get().groq.sttModel);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  form.append('language', 'en');
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal,
  });
  if (!res.ok) throw new Error(`Groq STT HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { text?: string };
  return (data.text ?? '').trim();
}

/** Whisper hallucinates these on silence; treat them as nothing. */
const NOISE = /^(you|thank you\.?|thanks for watching!?|\[.*\]|\(.*\)|\.+|bye\.?)$/i;

export async function transcribe(wav: Buffer): Promise<string> {
  const mode = store.get().mode;
  const signal = AbortSignal.timeout(15000);
  const t0 = Date.now();
  let text = '';
  try {
    if (mode !== 'local' && store.key('groq')) {
      try {
        text = await whisperGroq(wav, signal);
      } catch (e) {
        log.warn('Groq STT failed; trying local whisper', e);
        text = await whisperLocal(wav, signal);
      }
    } else {
      text = await whisperLocal(wav, signal);
    }
  } catch (e) {
    log.error('Transcription failed', e);
    throw new Error(
      mode === 'local'
        ? 'Voice needs a local whisper server in Local Only mode. See the README.'
        : 'Voice needs a Groq key or a local whisper server. See Preferences.',
    );
  }
  log.debug(`Transcribed in ${Date.now() - t0}ms: ${text}`);
  return NOISE.test(text.trim()) ? '' : text;
}

export function voiceAvailableHint(): string {
  const mode = store.get().mode;
  if (mode !== 'local' && store.key('groq')) return 'Groq Whisper';
  return 'Local whisper.cpp';
}
