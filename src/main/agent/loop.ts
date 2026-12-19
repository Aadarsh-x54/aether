// Observe → plan → act, until done, asked, stopped or out of steps.
import { screen } from 'electron';
import type { AgentStatus, Annotation } from '../../shared/types';
import { store } from '../config';
import { logger } from '../logger';
import { complete, newSession, PrivacyError, type RouterSession } from '../providers/router';
import { execute, Interrupted, releaseAll } from './executor';
import { guard } from './guard';
import { waitForSettle } from './live';
import { Memory, hashFrame } from './memory';
import { capture, toImage, toScreen, type Frame } from './observer';
import { isShowRequest, systemPrompt } from './prompt';
import { parsePlan, type Action, type Plan } from './schema';

const log = logger('agent');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AgentHooks {
  status(s: AgentStatus): void;
  annotate(shapes: Annotation[]): void;
  thinkingPulse(): void;
  beforeCapture(): Promise<void>;
  chime(): void;
}

export type RunOutcome =
  | { kind: 'done'; summary: string }
  | { kind: 'ask'; question: string }
  | { kind: 'stopped'; reason: string }
  | { kind: 'error'; message: string };

export class Agent {
  private controller: AbortController | null = null;
  private memory = new Memory(5);
  private session: RouterSession = newSession();
  private task = '';
  private awaitingAnswer = false;

  constructor(private hooks: AgentHooks) {}

  get running() {
    return !!this.controller;
  }

  stop(reason = 'Stopped.') {
    if (!this.controller) return;
    log.info('Stop requested: ' + reason);
    this.controller.abort(new Interrupted());
    this.stopReason = reason;
  }
  private stopReason = 'Stopped.';

  /** Start a new task, or continue the current one if the agent asked a question. */
  async submit(input: string): Promise<RunOutcome> {
    const text = input.trim();
    if (!text) return { kind: 'stopped', reason: '' };
    if (this.running) this.stop('Replaced by a new request.');
    if (this.awaitingAnswer) {
      this.task += `\nThe user answered your question: "${text}"`;
    } else {
      this.task = text;
      this.memory.clear();
      this.session = newSession();
    }
    this.awaitingAnswer = false;
    return this.run();
  }

  private async run(): Promise<RunOutcome> {
    const controller = new AbortController();
    this.controller = controller;
    this.stopReason = 'Stopped.';
    const signal = controller.signal;
    const show = isShowRequest(this.task);
    const settings = store.get();
    let parseFailures = 0;
    let lastError: string | undefined;
    let stepNo = this.memory.last()?.n ?? 0;
    const limit = stepNo + settings.maxSteps;

    guard.arm(() => this.stop('You took over — I’ve stepped back.'));

    try {
      while (stepNo < limit) {
        if (signal.aborted) throw new Interrupted();
        stepNo++;
        this.hooks.status({ phase: 'thinking', line: stepNo === 1 ? 'Looking…' : 'Checking…', step: stepNo, provider: this.session.lastProvider });
        this.hooks.thinkingPulse();

        await this.hooks.beforeCapture();
        const frame = await capture(settings.captureLongSide);
        const hash = hashFrame(frame);
        const unchanged = this.memory.unchangedStreak(hash);

        let plan: Plan;
        try {
          plan = await this.plan(frame, show, unchanged, lastError, signal);
          parseFailures = 0;
          lastError = undefined;
        } catch (e) {
          if (signal.aborted || e instanceof Interrupted) throw new Interrupted();
          if (e instanceof PrivacyError) return this.fail(e.message);
          const msg = (e as Error).message;
          if (/Invalid plan|JSON/i.test(msg) && ++parseFailures <= 2) {
            log.warn('Plan rejected, asking again', msg);
            lastError = `Your last reply was rejected (${msg}). Reply with valid JSON exactly as specified.`;
            this.memory.push({ n: stepNo, frame, frameHash: hash, thought: '', notes: [], error: 'invalid reply' });
            continue;
          }
          return this.fail(friendly(msg));
        }

        log.info(`Step ${stepNo}: ${plan.thought}`, plan.actions);
        const notes: string[] = [];
        let stepError: string | undefined;

        for (let i = 0; i < plan.actions.length; i++) {
          const action = plan.actions[i];
          if (signal.aborted) throw new Interrupted();

          if (action.type === 'done') {
            this.memory.push({ n: stepNo, frame, frameHash: hash, thought: plan.thought, notes });
            return this.finish(action.summary || 'Done.');
          }
          if (action.type === 'ask') {
            this.memory.push({ n: stepNo, frame, frameHash: hash, thought: plan.thought, notes: [...notes, `asked: ${action.question}`] });
            this.awaitingAnswer = true;
            this.hooks.status({ phase: 'done', line: action.question, ask: true });
            return { kind: 'ask', question: action.question };
          }
          if (action.type === 'annotate') {
            this.hooks.status({ phase: 'showing', line: plan.thought || 'Here.' });
            this.hooks.annotate(action.shapes.map((s) => mapShape(frame, s)));
            notes.push('annotated');
            await sleep(1900);
            continue;
          }
          if (show) {
            notes.push(`skipped ${action.type} (show mode)`);
            continue;
          }

          if ('sensitive' in action && action.sensitive && settings.reviewSeconds > 0) {
            // A visible pause before anything that sends, submits or deletes. Esc or a mouse move cancels.
            for (let left = settings.reviewSeconds; left > 0; left--) {
              this.hooks.status({ phase: 'acting', line: `${reviewVerb(action, plan.thought)} in ${left}…  Esc or move the mouse to cancel`, review: true });
              const until = Date.now() + 1000;
              while (Date.now() < until) {
                if (signal.aborted) throw new Interrupted();
                await sleep(25);
              }
            }
          }
          this.hooks.status({ phase: 'acting', line: describe(action, plan.thought), step: stepNo, provider: this.session.lastProvider });
          try {
            const res = await execute(action, frame, signal);
            notes.push(res.note);
            if (!res.ok) {
              stepError = res.note;
              break;
            }
          } catch (e) {
            if (e instanceof Interrupted || signal.aborted) throw new Interrupted();
            stepError = `${action.type} failed: ${(e as Error).message}`;
            log.warn(stepError, e);
            break;
          }
          // Let the UI catch up between chained actions that move focus.
          if (i < plan.actions.length - 1 && (action.type === 'click' || action.type === 'key')) await sleep(140);
        }

        this.memory.push({ n: stepNo, frame, frameHash: hash, thought: plan.thought, notes, error: stepError });
        lastError = stepError;
        // Live view: look again the moment the screen stops changing. Otherwise wait a fixed beat.
        const settled = show ? 0 : await waitForSettle(1400, 90);
        if (settled === null) await sleep(260);
      }
      return this.fail('That took longer than expected, so I paused. Tell me how to continue.');
    } catch (e) {
      if (e instanceof Interrupted || signal.aborted) {
        this.hooks.status({ phase: 'stopped', line: this.stopReason });
        return { kind: 'stopped', reason: this.stopReason };
      }
      log.error('Run failed', e);
      return this.fail(friendly((e as Error).message));
    } finally {
      guard.disarm();
      await releaseAll();
      if (this.controller === controller) this.controller = null;
    }
  }

  private async plan(frame: Frame, show: boolean, unchanged: number, lastError: string | undefined, signal: AbortSignal): Promise<Plan> {
    const settings = store.get();
    const cursor = toImage(frame, ...cursorXY());
    const previous = this.memory.recentFrames(settings.visualMemoryFrames);
    const images = [
      ...previous.map((f, i) => ({ jpeg: f.jpeg, caption: `Earlier screenshot (${previous.length - i} step(s) ago), for context only.` })),
      { jpeg: frame.jpeg, caption: `CURRENT screenshot, ${frame.width}x${frame.height}px. Use these coordinates.` },
    ];
    const lines = [
      `User request: ${this.task}`,
      `Screenshot size: ${frame.width}x${frame.height}. Mouse cursor is at (${cursor.x},${cursor.y}).`,
      `History:\n${this.memory.transcript()}`,
    ];
    if (unchanged >= 1 && this.memory.last()?.notes.length) {
      lines.push(`Note: the screen has NOT visibly changed after your last ${unchanged} step(s). Your actions may have missed. Re-aim or use a different approach.`);
    }
    if (lastError) lines.push(`Problem with the last step: ${lastError}`);
    lines.push('Reply with the JSON object only.');

    const { text } = await complete({ system: systemPrompt(show), text: lines.join('\n\n'), images, signal }, this.session);
    return parsePlan(text);
  }

  private finish(summary: string): RunOutcome {
    this.hooks.status({ phase: 'done', line: summary });
    this.hooks.chime();
    this.task = '';
    return { kind: 'done', summary };
  }

  private fail(message: string): RunOutcome {
    this.hooks.status({ phase: 'error', line: message });
    return { kind: 'error', message };
  }
}

function cursorXY(): [number, number] {
  const p = screen.getCursorScreenPoint();
  return [p.x, p.y];
}

function mapShape(frame: Frame, s: Annotation): Annotation {
  const k = frame.display.width / frame.width;
  const a = toScreen(frame, s.x, s.y);
  if (s.kind === 'circle') return { ...s, x: a.x, y: a.y, r: Math.max(14, s.r * k) };
  if (s.kind === 'underline') return { ...s, x: a.x, y: a.y, w: s.w * k };
  if (s.kind === 'box') return { ...s, x: a.x, y: a.y, w: s.w * k, h: s.h * k };
  const b = toScreen(frame, s.x2, s.y2);
  return { ...s, x: a.x, y: a.y, x2: b.x, y2: b.y };
}

function describe(a: Action, thought: string): string {
  switch (a.type) {
    case 'type':
      return 'Typing…';
    case 'launch_app':
      return `Opening ${a.name}…`;
    case 'open':
      return 'Opening…';
    case 'scroll':
      return 'Scrolling…';
    default:
      return thought ? clip(thought) : 'Working…';
  }
}

function reviewVerb(a: Action, thought: string): string {
  const t = `${thought} ${'text' in a ? a.text : ''}`.toLowerCase();
  if (/delet|remov|trash|erase/.test(t)) return 'Deleting';
  if (/send|reply|message|email|post|tweet/.test(t)) return 'Sending';
  if (/buy|purchas|order|pay|checkout/.test(t)) return 'Purchasing';
  if (/save/.test(t)) return 'Saving';
  return 'Confirming';
}

function clip(s: string): string {
  return s.length > 72 ? s.slice(0, 70).trimEnd() + '…' : s;
}

function friendly(msg: string): string {
  if (/fetch failed|ECONNREFUSED/i.test(msg)) return 'I can’t reach a model right now. Check Ollama is running, or add a cloud key in Preferences.';
  if (/401|403|invalid.*key|API key/i.test(msg)) return 'A cloud key was refused. Please check it in Preferences.';
  if (/429|rate|quota/i.test(msg)) return 'The cloud model is rate-limited. Try again in a moment.';
  if (/screen-recording|screen source/i.test(msg)) return 'I need permission to see the screen. Please allow Screen Recording for Aether.';
  if (/No model/i.test(msg)) return msg;
  return 'Something went wrong. I’ve stopped safely.';
}
