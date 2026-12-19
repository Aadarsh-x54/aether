// Settings live in one JSON file in the user-data folder. API keys are stored separately,
// encrypted with the OS keychain (Electron safeStorage), and never leave the main process.
import { app, safeStorage } from 'electron';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { KeyStatus, Settings } from '../shared/types';
import { logger } from './logger';

const log = logger('config');

export const DEFAULTS: Settings = {
  firstRunComplete: false,
  mode: 'hybrid',
  ollama: { host: 'http://127.0.0.1:11434', model: 'qwen2.5vl:7b', autoSelect: true },
  groq: { model: 'meta-llama/llama-4-scout-17b-16e-instruct', sttModel: 'whisper-large-v3-turbo' },
  gemini: { model: 'gemini-2.5-flash' },
  anthropic: { model: 'claude-sonnet-4-5' },
  whisper: { host: 'http://127.0.0.1:8080' },
  hotkeys: {
    summon: process.platform === 'darwin' ? 'Alt+Space' : 'Alt+Space',
    stop: process.platform === 'darwin' ? 'Cmd+Shift+.' : 'Ctrl+Shift+.',
  },
  listen: 'hotkey',
  wakeWord: 'aether',
  sound: false,
  cursorRing: true,
  maxSteps: 25,
  localTimeoutMs: 9000,
  visualMemoryFrames: 1,
  captureLongSide: 1280,
  cursorSpeed: 'natural',
  liveView: true,
  reviewSeconds: 3,
};

type KeyName = keyof KeyStatus;

class Store {
  private settings: Settings = structuredClone(DEFAULTS);
  private keys: Partial<Record<KeyName, string>> = {};
  private listeners = new Set<(s: Settings) => void>();

  private get settingsPath() {
    return join(app.getPath('userData'), 'settings.json');
  }
  private get keysPath() {
    return join(app.getPath('userData'), 'keys.bin');
  }

  load() {
    try {
      if (existsSync(this.settingsPath)) {
        const raw = JSON.parse(readFileSync(this.settingsPath, 'utf8'));
        this.settings = merge(structuredClone(DEFAULTS), raw);
      }
    } catch (e) {
      log.error('Could not read settings; using defaults', e);
    }
    try {
      if (existsSync(this.keysPath)) {
        const buf = readFileSync(this.keysPath);
        const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
        this.keys = JSON.parse(json);
      }
    } catch (e) {
      log.error('Could not read keys', e);
    }
    // Environment variables are honoured as a convenience for developers.
    this.keys.groq ||= process.env.GROQ_API_KEY;
    this.keys.gemini ||= process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    this.keys.anthropic ||= process.env.ANTHROPIC_API_KEY;
  }

  get(): Settings {
    return this.settings;
  }

  update(patch: Partial<Settings>): Settings {
    this.settings = merge(this.settings, patch as Record<string, unknown>);
    this.settings.maxSteps = clamp(this.settings.maxSteps, 3, 60);
    this.settings.visualMemoryFrames = clamp(this.settings.visualMemoryFrames, 0, 4);
    this.settings.captureLongSide = clamp(this.settings.captureLongSide, 768, 1920);
    this.settings.localTimeoutMs = clamp(this.settings.localTimeoutMs, 2000, 60000);
    this.settings.reviewSeconds = clamp(this.settings.reviewSeconds, 0, 10);
    if (!['calm', 'natural', 'swift', 'instant'].includes(this.settings.cursorSpeed)) this.settings.cursorSpeed = 'natural';
    this.persist();
    for (const l of this.listeners) l(this.settings);
    return this.settings;
  }

  onChange(fn: (s: Settings) => void) {
    this.listeners.add(fn);
  }

  key(name: KeyName): string | undefined {
    const k = this.keys[name];
    return k && k.trim() ? k.trim() : undefined;
  }

  setKey(name: KeyName, value: string) {
    if (value.trim()) this.keys[name] = value.trim();
    else delete this.keys[name];
    const json = JSON.stringify(this.keys);
    const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json, 'utf8');
    atomicWrite(this.keysPath, data);
  }

  keyStatus(): KeyStatus {
    return { groq: !!this.key('groq'), gemini: !!this.key('gemini'), anthropic: !!this.key('anthropic') };
  }

  private persist() {
    atomicWrite(this.settingsPath, JSON.stringify(this.settings, null, 2));
  }
}

function atomicWrite(path: string, data: string | Buffer) {
  try {
    writeFileSync(path + '.tmp', data);
    renameSync(path + '.tmp', path);
  } catch (e) {
    log.error('Write failed: ' + path, e);
  }
}

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));
}

function merge<T>(base: T, patch: Record<string, unknown>): T {
  const out = base as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (!(k in out)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object') {
      out[k] = merge(out[k], v as Record<string, unknown>);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

export const store = new Store();
