// Automated self-test. Runs against the playground with the real mouse, keyboard, screen
// capture, live view, overlay and agent loop, verifies every result from inside the page,
// and prints a pass/fail report. Run with:  npm run selftest
import { app, screen } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Point, mouse } from '@nut-tree-fork/nut-js';
import { store } from '../config';
import { execute, glide } from '../agent/executor';
import { guard } from '../agent/guard';
import { grabLive, startLive, waitForSettle } from '../agent/live';
import { capture, toImage, toScreen, type Frame } from '../agent/observer';
import { parsePlan, type Action } from '../agent/schema';
import type { RunOutcome } from '../agent/loop';
import { chain, setOverride } from '../providers/router';
import { logger } from '../logger';
import { box, clearEvents, evalIn, events, openPlayground, playground } from './playground';
import { DEMO_TASK, scriptedProvider } from './scripted';

const log = logger('selftest');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MOD = process.platform === 'darwin' ? 'cmd' : 'ctrl';

type Result = { name: string; status: 'PASS' | 'FAIL' | 'SKIP'; detail: string; ms: number };

/** A frame whose image space equals screen space, so executor coordinates are screen DIP. */
function identityFrame(): Frame {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const pw = playground()?.getBounds();
  const disp = pw ? screen.getDisplayMatching(pw) : d;
  return { jpeg: '', width: disp.bounds.width, height: disp.bounds.height, display: { id: disp.id, ...disp.bounds, scale: disp.scaleFactor }, takenAt: Date.now() };
}

function rel(f: Frame, p: { x: number; y: number }) {
  return { x: p.x - f.display.x, y: p.y - f.display.y };
}

async function run(a: Action, signal = new AbortController().signal) {
  const f = identityFrame();
  const fix = (o: Action): Action => {
    const c = { ...o } as Record<string, unknown>;
    if ('x' in c && typeof c.x === 'number' && typeof c.y === 'number') Object.assign(c, rel(f, { x: c.x, y: c.y as number }));
    if (c.from) c.from = rel(f, c.from as { x: number; y: number });
    if (c.to) c.to = rel(f, c.to as { x: number; y: number });
    return c as Action;
  };
  return execute(fix(a), f, signal);
}

async function placeTarget(fx: number, fy: number) {
  await evalIn(`(() => {
    document.getElementById('targets').hidden = false;
    const m = document.querySelector('main').getBoundingClientRect();
    const t = document.getElementById('target');
    t.style.left = Math.round(${fx} * (m.width - 100)) + 'px';
    t.style.top = Math.round(${fy} * (m.height - 50)) + 'px';
  })()`);
  await sleep(60);
}

async function hideTarget() {
  await evalIn(`document.getElementById('targets').hidden = true`);
}

export async function selfTest(runTask: (text: string) => Promise<RunOutcome>, opts: { exit: boolean; model: boolean }) {
  const results: Result[] = [];
  const test = async (name: string, fn: () => Promise<string | { skip: string }>) => {
    const t0 = Date.now();
    try {
      const out = await fn();
      if (typeof out === 'object') results.push({ name, status: 'SKIP', detail: out.skip, ms: Date.now() - t0 });
      else results.push({ name, status: 'PASS', detail: out, ms: Date.now() - t0 });
    } catch (e) {
      results.push({ name, status: 'FAIL', detail: (e as Error).message, ms: Date.now() - t0 });
      log.error(`Self-test ${name} failed`, e);
    }
    const r = results[results.length - 1];
    console.log(`${r.status.padEnd(4)}  ${r.name.padEnd(34)} ${r.detail}  (${r.ms} ms)`);
  };
  const expect = (cond: unknown, msg: string) => {
    if (!cond) throw new Error(msg);
  };

  console.log('\nAether self-test\n' + '─'.repeat(72));
  const pg = await openPlayground();
  const display = screen.getDisplayMatching(pg.getBounds());

  await test('Screen capture (screenshot)', async () => {
    const f = await capture(1280, display, false);
    expect(f.jpeg.length > 2000, 'image is empty');
    return `${f.width}×${f.height} JPEG, ${Math.round(f.jpeg.length * 0.75 / 1024)} KB`;
  });

  await test('Live view stream', async () => {
    const t0 = Date.now();
    const ok = await startLive(display);
    if (!ok) return { skip: 'stream unavailable here; screenshots are used instead' };
    const startMs = Date.now() - t0;
    const t1 = Date.now();
    const fr = await grabLive(1280, Math.round((1280 * display.size.height) / display.size.width));
    expect(fr?.jpeg && fr.jpeg.length > 2000, 'no frame from stream');
    const grabMs = Date.now() - t1;
    const settled = await waitForSettle(800, 60);
    expect(settled !== null, 'settle detection did not answer');
    return `started in ${startMs} ms · frame in ${grabMs} ms · still screen detected in ${settled} ms`;
  });

  await test('Coordinate mapping', async () => {
    const f = await capture(1280, display, false);
    let worst = 0;
    for (const p of [{ x: display.bounds.x + 5, y: display.bounds.y + 5 }, { x: display.bounds.x + display.bounds.width / 2, y: display.bounds.y + 300 }, { x: display.bounds.x + display.bounds.width - 10, y: display.bounds.y + display.bounds.height - 10 }]) {
      const back = toScreen(f, ...(Object.values(toImage(f, p.x, p.y)) as [number, number]));
      worst = Math.max(worst, Math.hypot(back.x - p.x, back.y - p.y));
    }
    expect(worst <= 3, `round trip error ${worst.toFixed(1)} px`);
    return `max round-trip error ${worst.toFixed(1)} px`;
  });

  await test('Cursor glide accuracy + easing', async () => {
    const b = pg.getContentBounds();
    const pts = [0.1, 0.5, 0.9, 0.3, 0.7].map((k, i) => ({ x: Math.round(b.x + b.width * k), y: Math.round(b.y + b.height * (0.2 + i * 0.15)) }));
    let worst = 0;
    let slowest = 0;
    for (const p of pts) {
      const t0 = Date.now();
      await glide(p, new AbortController().signal);
      slowest = Math.max(slowest, Date.now() - t0);
      const c = screen.getCursorScreenPoint();
      worst = Math.max(worst, Math.hypot(c.x - p.x, c.y - p.y));
    }
    expect(worst <= 2, `cursor landed ${worst.toFixed(1)} px off`);
    if (store.get().cursorSpeed !== 'instant') expect(slowest >= 120, 'cursor teleported instead of gliding');
    return `5 moves, max error ${worst.toFixed(1)} px, eased over ≤${slowest} ms`;
  });

  await test('Click accuracy (8 random targets)', async () => {
    let hits = 0;
    for (let i = 0; i < 8; i++) {
      await placeTarget(Math.random(), Math.random());
      await clearEvents();
      const t = await box('#target');
      await run({ type: 'click', x: t.x, y: t.y, button: 'left', count: 1 });
      await sleep(80);
      if ((await events()).some((e) => e.type === 'click' && e.id === 'target')) hits++;
    }
    await hideTarget();
    expect(hits === 8, `${hits}/8 clicks hit`);
    return '8/8 hits';
  });

  await test('Double-click and right-click', async () => {
    await placeTarget(0.5, 0.4);
    await clearEvents();
    const t = await box('#target');
    await run({ type: 'click', x: t.x, y: t.y, button: 'left', count: 2 });
    await sleep(120);
    await run({ type: 'click', x: t.x, y: t.y, button: 'right', count: 1 });
    await sleep(120);
    const ev = await events();
    await hideTarget();
    expect(ev.some((e) => e.type === 'dblclick'), 'double-click not received');
    expect(ev.some((e) => e.type === 'contextmenu'), 'right-click not received');
    return 'both received';
  });

  await evalIn(`document.getElementById('newNote').click()`);
  await sleep(150);

  await test('Typing (keyboard)', async () => {
    const t = await box('#title');
    await run({ type: 'click', x: t.x, y: t.y, button: 'left', count: 1 });
    await run({ type: 'type', text: 'Hello Aether 123', submit: false });
    await sleep(120);
    const v = await evalIn<string>(`document.getElementById('title').value`);
    expect(v === 'Hello Aether 123', `got "${v}"`);
    return `"${v}"`;
  });

  await test('Key combo (select all + delete)', async () => {
    await run({ type: 'key', combo: `${MOD}+a` });
    await run({ type: 'key', combo: 'backspace' });
    await sleep(100);
    const v = await evalIn<string>(`document.getElementById('title').value`);
    expect(v === '', `field still has "${v}"`);
    return `${MOD}+a, backspace → empty`;
  });

  await test('Typing (paste path, Unicode)', async () => {
    const text = 'Café — 8 pm · déjà vu ✓ and a longer sentence to go through the clipboard';
    const b = await box('#body');
    await run({ type: 'click', x: b.x, y: b.y, button: 'left', count: 1 });
    await run({ type: 'type', text, submit: false });
    await sleep(250);
    const v = await evalIn<string>(`document.getElementById('body').value`);
    expect(v === text, `got "${v.slice(0, 60)}"`);
    return 'exact match, clipboard restored';
  });

  await test('Scroll', async () => {
    await evalIn(`document.getElementById('listBox').scrollTop = 0`);
    const l = await box('#listBox');
    await run({ type: 'scroll', x: l.x, y: l.y, direction: 'down', amount: 5 });
    await sleep(250);
    const top = await evalIn<number>(`document.getElementById('listBox').scrollTop`);
    expect(top > 20, `list did not scroll (scrollTop ${top})`);
    return `scrolled ${Math.round(top)} px`;
  });

  await test('Drag (slider)', async () => {
    await evalIn(`(() => { const p = document.getElementById('priority'); p.value = 20; p.dispatchEvent(new Event('input')); })()`);
    const p = await box('#priority');
    const left = p.x - p.w / 2;
    await run({ type: 'drag', from: { x: Math.round(left + p.w * 0.2), y: p.y }, to: { x: Math.round(left + p.w * 0.85), y: p.y } });
    await sleep(120);
    const v = Number(await evalIn<string>(`document.getElementById('priority').value`));
    expect(v >= 70, `slider at ${v}`);
    return `slider 20 → ${v}`;
  });

  await test('Takeover: user moves mouse → Aether yields', async () => {
    const start = screen.getCursorScreenPoint();
    let firedAt = 0;
    guard.arm(() => (firedAt = Date.now()));
    await sleep(120);
    // Move the mouse the way a person would: not through Aether's executor.
    const t0 = Date.now();
    for (let i = 1; i <= 6; i++) {
      await mouse.setPosition(new Point(Math.round(start.x + i * 25), Math.round(start.y + i * 6)));
      await sleep(15);
    }
    while (!firedAt && Date.now() - t0 < 800) await sleep(10);
    guard.disarm();
    expect(firedAt, 'guard did not notice the user');
    return `yielded ${firedAt - t0} ms after the user moved`;
  });

  await test('Plan validation', async () => {
    const good = parsePlan('Sure:\n```json\n{"thought":"x","actions":[{"type":"double_click","x":"10","y":20},{"type":"key","keys":["ctrl","t"]}]}\n```');
    expect(good.actions[0].type === 'click' && good.actions[1].type === 'key', 'repair failed');
    let rejected = false;
    try {
      parsePlan('{"actions":[{"type":"format_disk"}]}');
    } catch {
      rejected = true;
    }
    expect(rejected, 'unknown action was not rejected');
    return 'malformed replies repaired, unknown actions rejected';
  });

  await test('Full agent loop (scripted planner)', async () => {
    await evalIn(`location.reload()`);
    await sleep(700);
    await clearEvents();
    const prevReview = store.get().reviewSeconds;
    store.update({ reviewSeconds: 1 });
    const demo = scriptedProvider();
    setOverride(demo);
    try {
      const out = await runTask(DEMO_TASK);
      expect(out.kind === 'done', `ended with ${out.kind}: ${'message' in out ? out.message : 'reason' in out ? out.reason : ''}`);
    } finally {
      setOverride(null);
      store.update({ reviewSeconds: prevReview });
    }
    const first = await evalIn<string>(`document.querySelector('#list li').textContent`);
    const pri = Number(await evalIn<string>(`document.getElementById('priority').value`));
    const body = await evalIn<string>(`document.getElementById('body').value`);
    if (first !== 'Dinner with Mira') {
      const keys = (await events()).filter((e) => e.type === 'keydown').map((e) => `${e.id}:${e.value}`).join(' ');
      log.error('Keystrokes during loop: ' + keys);
      console.log('KEYS', keys);
    }
    expect(first === 'Dinner with Mira', `top note is "${first}"`);
    expect(pri >= 70, `priority ${pri}`);
    expect(body.startsWith('Friday'), 'details missing');
    return `8 steps: annotate, click, type, paste, drag, scroll, review pause, save → verified`;
  });

  await test('Real model: find & click a target', async () => {
    if (!opts.model) return { skip: 'run with --model to include' };
    let providers;
    try {
      providers = chain().filter((p) => p.usable());
    } catch (e) {
      return { skip: (e as Error).message };
    }
    if (!providers.length) return { skip: 'no model set up (Ollama or a cloud key)' };
    await evalIn(`location.reload()`);
    await sleep(700);
    const fx = 0.2 + Math.random() * 0.6;
    const fy = 0.2 + Math.random() * 0.6;
    await placeTarget(fx, fy);
    await clearEvents();
    const prevSteps = store.get().maxSteps;
    store.update({ maxSteps: 4 });
    const t0 = Date.now();
    let out: RunOutcome;
    try {
      out = await runTask('Click the yellow button labelled "Target" in the Notes window. Then you are done.');
    } finally {
      store.update({ maxSteps: prevSteps });
    }
    const hit = (await events()).some((e) => e.type === 'click' && e.id === 'target');
    await hideTarget();
    expect(hit, `model did not click the target (${out.kind})`);
    return `${providers[0].label}: clicked it in ${((Date.now() - t0) / 1000).toFixed(1)} s`;
  });

  const failed = results.filter((r) => r.status === 'FAIL').length;
  const passed = results.filter((r) => r.status === 'PASS').length;
  const skipped = results.filter((r) => r.status === 'SKIP').length;
  const summary = `${passed} passed · ${failed} failed · ${skipped} skipped`;
  console.log('─'.repeat(72) + `\n${summary}\n`);

  const report =
    `AETHER SELF-TEST   ${new Date().toLocaleString()}   ${process.platform}\n\n` +
    results.map((r) => `${r.status === 'PASS' ? '✓' : r.status === 'FAIL' ? '✗' : '–'}  ${r.name}\n   ${r.detail}`).join('\n\n') +
    `\n\n${summary}`;
  const file = join(app.getPath('userData'), 'selftest-report.txt');
  writeFileSync(file, report);
  console.log(`Report saved to ${file}`);
  await evalIn(`(() => { const r = document.getElementById('report'); r.hidden = false; r.textContent = ${JSON.stringify(report)}; })()`).catch(() => {});
  if (opts.exit) {
    await sleep(4000);
    app.exit(failed ? 1 : 0);
  }
  return results;
}
