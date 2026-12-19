// Turns validated actions into real input. Cursor motion is always eased, never teleported.
import { clipboard, screen, shell } from 'electron';
import { Button, Key, Point, keyboard, mouse } from '@nut-tree-fork/nut-js';
import type { Action } from './schema';
import { toScreen, type Frame } from './observer';
import { guard } from './guard';
import { store } from '../config';
import { logger } from '../logger';

const log = logger('executor');

mouse.config.autoDelayMs = 0;
mouse.config.mouseSpeed = 4000;
keyboard.config.autoDelayMs = 6;

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';

export class Interrupted extends Error {
  constructor() {
    super('Interrupted by user');
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

/** Electron works in DIP; nut.js expects the OS's native cursor units. */
function toNative(p: { x: number; y: number }): Point {
  if (IS_WIN) {
    const n = screen.dipToScreenPoint(p);
    return new Point(Math.round(n.x), Math.round(n.y));
  }
  if (IS_MAC) return new Point(p.x, p.y);
  const scale = screen.getDisplayNearestPoint(p).scaleFactor;
  return new Point(Math.round(p.x * scale), Math.round(p.y * scale));
}

function check(signal: AbortSignal) {
  if (signal.aborted) throw new Interrupted();
}

/** Glide the cursor to a DIP point with a decelerating ease. */
const SPEED = { calm: 1.7, natural: 1, swift: 0.5, instant: 0 } as const;

export async function glide(to: { x: number; y: number }, signal: AbortSignal, ease = easeOutCubic) {
  const from = screen.getCursorScreenPoint();
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const factor = SPEED[store.get().cursorSpeed] ?? 1;
  if (dist < 2 || factor === 0) {
    guard.expect(to);
    await mouse.setPosition(toNative(to));
    return;
  }
  const duration = Math.min(520, Math.max(170, 140 + dist * 0.32)) * factor;
  const start = performance.now();
  for (;;) {
    check(signal);
    const t = Math.min(1, (performance.now() - start) / duration);
    const k = ease(t);
    const p = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
    guard.expect(p);
    await mouse.setPosition(toNative(p));
    if (t >= 1) break;
    await sleep(7);
  }
}

const KEYMAP: Record<string, Key> = {
  ctrl: Key.LeftControl, control: Key.LeftControl,
  shift: Key.LeftShift,
  alt: Key.LeftAlt, option: Key.LeftAlt, opt: Key.LeftAlt,
  cmd: IS_MAC ? Key.LeftCmd : Key.LeftSuper, command: IS_MAC ? Key.LeftCmd : Key.LeftSuper,
  meta: IS_MAC ? Key.LeftCmd : Key.LeftSuper, super: IS_MAC ? Key.LeftCmd : Key.LeftSuper,
  win: IS_MAC ? Key.LeftCmd : Key.LeftSuper, windows: IS_MAC ? Key.LeftCmd : Key.LeftSuper,
  mod: IS_MAC ? Key.LeftCmd : Key.LeftControl,
  enter: Key.Enter, return: Key.Enter,
  esc: Key.Escape, escape: Key.Escape,
  tab: Key.Tab, space: Key.Space, spacebar: Key.Space,
  backspace: Key.Backspace, delete: Key.Delete, del: Key.Delete, insert: Key.Insert,
  home: Key.Home, end: Key.End, pageup: Key.PageUp, pagedown: Key.PageDown, pgup: Key.PageUp, pgdn: Key.PageDown,
  up: Key.Up, down: Key.Down, left: Key.Left, right: Key.Right,
  arrowup: Key.Up, arrowdown: Key.Down, arrowleft: Key.Left, arrowright: Key.Right,
  capslock: Key.CapsLock, printscreen: Key.Print, print: Key.Print, menu: Key.Menu,
  '-': Key.Minus, minus: Key.Minus, '=': Key.Equal, equal: Key.Equal, plus: Key.Equal,
  ',': Key.Comma, comma: Key.Comma, '.': Key.Period, period: Key.Period, '/': Key.Slash, slash: Key.Slash,
  ';': Key.Semicolon, "'": Key.Quote, '[': Key.LeftBracket, ']': Key.RightBracket, '\\': Key.Backslash, '`': Key.Grave,
  volumeup: Key.AudioVolUp, volumedown: Key.AudioVolDown, mute: Key.AudioMute,
  playpause: Key.AudioPlay, nexttrack: Key.AudioNext, prevtrack: Key.AudioPrev,
};

export function parseCombo(combo: string): Key[] {
  const parts = combo
    .toLowerCase()
    .replace(/\s+/g, '')
    .split(/\+(?!$)/)
    .filter(Boolean);
  return parts.map((p) => {
    if (KEYMAP[p] !== undefined) return KEYMAP[p];
    if (/^f([1-9]|1[0-9]|2[0-4])$/.test(p)) return Key[p.toUpperCase() as keyof typeof Key] as Key;
    if (/^[a-z]$/.test(p)) return Key[p.toUpperCase() as keyof typeof Key] as Key;
    if (/^[0-9]$/.test(p)) return Key[`Num${p}` as keyof typeof Key] as Key;
    throw new Error(`Unknown key "${p}" in combo "${combo}"`);
  });
}

/** Keys Aether is currently holding, so an interruption can never leave one stuck down. */
const held = new Set<Key>();

async function pressCombo(combo: string) {
  const keys = parseCombo(combo);
  // nut.js treats the LAST key as the main key and the rest as modifiers, for both press
  // and release, so the release must use the same order or the main key stays held down.
  keys.forEach((k) => held.add(k));
  try {
    await keyboard.pressKey(...keys);
    await sleep(25);
  } finally {
    await keyboard.releaseKey(...keys);
    keys.forEach((k) => held.delete(k));
  }
}

/** Lets go of anything Aether still holds. Called whenever a task ends or is interrupted. */
export async function releaseAll() {
  for (const k of [...held]) {
    try {
      await keyboard.releaseKey(k);
    } catch {
      /* already up */
    }
  }
  held.clear();
}

async function typeText(text: string, signal: AbortSignal) {
  // Long or non-ASCII text is pasted: faster, and immune to keyboard-layout quirks.
  if (text.length > 48 || /[^\x20-\x7E\n\t]/.test(text)) {
    const previous = clipboard.readText();
    clipboard.writeText(text);
    await pressCombo(IS_MAC ? 'cmd+v' : 'ctrl+v');
    await sleep(160);
    clipboard.writeText(previous);
    return;
  }
  for (const chunk of text.match(/.{1,8}/gs) ?? []) {
    check(signal);
    await keyboard.type(chunk);
  }
}

const BUTTON = { left: Button.LEFT, right: Button.RIGHT, middle: Button.MIDDLE } as const;
/** One "notch" of scrolling in each platform's native units. */
const NOTCH = IS_WIN ? 120 : IS_MAC ? 36 : 1;

async function smoothScroll(direction: 'up' | 'down' | 'left' | 'right', notches: number, signal: AbortSignal) {
  // Each notch is split into small, decelerating pulses so content glides rather than jumps.
  const pulses = Math.max(2, Math.round(notches * 2));
  const total = notches * NOTCH;
  let sent = 0;
  for (let i = 1; i <= pulses; i++) {
    check(signal);
    const target = Math.round(total * easeOutCubic(i / pulses));
    const step = target - sent;
    sent = target;
    if (step <= 0) continue;
    if (direction === 'down') await mouse.scrollDown(step);
    else if (direction === 'up') await mouse.scrollUp(step);
    else if (direction === 'left') await mouse.scrollLeft(step);
    else await mouse.scrollRight(step);
    await sleep(16);
  }
}

async function launchApp(name: string, signal: AbortSignal) {
  if (IS_MAC) {
    await pressCombo('cmd+space');
  } else {
    await pressCombo('win');
  }
  await sleep(450);
  check(signal);
  await typeText(name, signal);
  await sleep(700);
  check(signal);
  await pressCombo('enter');
  await sleep(900);
}

export interface ExecResult {
  ok: boolean;
  note: string;
}

/**
 * Executes one action. Returns a short note for the agent's memory.
 * `annotate`, `ask` and `done` are handled by the loop, not here.
 */
export async function execute(action: Action, frame: Frame, signal: AbortSignal): Promise<ExecResult> {
  check(signal);
  switch (action.type) {
    case 'move': {
      await glide(toScreen(frame, action.x, action.y), signal);
      return { ok: true, note: `moved to (${action.x},${action.y})` };
    }
    case 'click': {
      const p = toScreen(frame, action.x, action.y);
      await glide(p, signal);
      await sleep(40);
      check(signal);
      const btn = BUTTON[action.button];
      if (action.count === 2) await mouse.doubleClick(btn);
      else if (action.count === 3) {
        for (let i = 0; i < 3; i++) await mouse.click(btn);
      } else await mouse.click(btn);
      return { ok: true, note: `${action.button} click x${action.count} at (${action.x},${action.y})` };
    }
    case 'drag': {
      await glide(toScreen(frame, action.from.x, action.from.y), signal);
      await mouse.pressButton(Button.LEFT);
      try {
        await sleep(60);
        await glide(toScreen(frame, action.to.x, action.to.y), signal, easeInOutSine);
        await sleep(60);
      } finally {
        await mouse.releaseButton(Button.LEFT);
      }
      return { ok: true, note: `dragged (${action.from.x},${action.from.y}) → (${action.to.x},${action.to.y})` };
    }
    case 'type': {
      await typeText(action.text, signal);
      if (action.submit) {
        await sleep(40);
        await pressCombo('enter');
      }
      return { ok: true, note: `typed ${JSON.stringify(action.text.slice(0, 60))}${action.submit ? ' + Enter' : ''}` };
    }
    case 'key': {
      await pressCombo(action.combo);
      return { ok: true, note: `pressed ${action.combo}` };
    }
    case 'scroll': {
      if (action.x !== undefined && action.y !== undefined) await glide(toScreen(frame, action.x, action.y), signal);
      await smoothScroll(action.direction, action.amount, signal);
      return { ok: true, note: `scrolled ${action.direction} ${action.amount}` };
    }
    case 'wait': {
      const end = Date.now() + action.ms;
      while (Date.now() < end) {
        check(signal);
        await sleep(Math.min(50, end - Date.now()));
      }
      return { ok: true, note: `waited ${action.ms}ms` };
    }
    case 'open': {
      const t = action.target.trim();
      if (/^(https?:|mailto:)/i.test(t)) await shell.openExternal(t);
      else {
        const err = await shell.openPath(t);
        if (err) return { ok: false, note: `could not open ${t}: ${err}` };
      }
      await sleep(800);
      return { ok: true, note: `opened ${t}` };
    }
    case 'launch_app': {
      await launchApp(action.name, signal);
      return { ok: true, note: `launched ${action.name}` };
    }
    default:
      log.warn('Executor received a loop-level action', action);
      return { ok: true, note: action.type };
  }
}
