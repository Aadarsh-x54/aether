// A scripted "model" for the demo. It plays the planner's role with a fixed plan, so the
// demo shows the real loop, real capture, real cursor and keyboard control, real annotations
// and the real review pause, with no model or API key needed.
import { lastFrame, toImage } from '../agent/observer';
import type { VisionProvider } from '../providers/types';
import { box } from './playground';

export const DEMO_TASK = 'Create a note called “Dinner with Mira”, add the details, set it to high priority and save it.';

async function at(selector: string) {
  const f = lastFrame();
  if (!f) throw new Error('No frame yet');
  const b = await box(selector);
  const p = toImage(f, b.x, b.y);
  const k = f.width / f.display.width;
  return { ...p, w: Math.round(b.w * k), h: Math.round(b.h * k) };
}

type Step = () => Promise<object>;

const steps: Step[] = [
  async () => {
    const n = await at('#newNote');
    return {
      thought: 'Notes is open. I’ll start a new note here.',
      actions: [{ type: 'annotate', shapes: [{ kind: 'box', x: n.x, y: n.y, w: n.w, h: n.h, label: 'Start here' }] }],
    };
  },
  async () => {
    const n = await at('#newNote');
    return { thought: 'Opening a new note.', actions: [{ type: 'click', x: n.x, y: n.y }] };
  },
  async () => {
    const t = await at('#title');
    return {
      thought: 'Giving it a title.',
      actions: [
        { type: 'click', x: t.x, y: t.y },
        { type: 'type', text: 'Dinner with Mira' },
      ],
    };
  },
  async () => {
    const b = await at('#body');
    return {
      thought: 'Adding the details.',
      actions: [
        { type: 'click', x: b.x, y: b.y },
        { type: 'type', text: 'Friday, 8 pm — a quiet table for two at Olea. Bring the book she lent me.' },
      ],
    };
  },
  async () => {
    const p = await at('#priority');
    const left = p.x - p.w / 2;
    return {
      thought: 'Setting priority high.',
      actions: [{ type: 'drag', from: { x: Math.round(left + p.w * 0.2), y: p.y }, to: { x: Math.round(left + p.w * 0.88), y: p.y } }],
    };
  },
  async () => {
    const l = await at('#listBox');
    return { thought: 'Checking there isn’t already a note like this.', actions: [{ type: 'scroll', x: l.x, y: l.y, direction: 'down', amount: 6 }] };
  },
  async () => {
    const s = await at('#save');
    return {
      thought: 'No duplicate. Saving it.',
      actions: [
        { type: 'annotate', shapes: [{ kind: 'circle', x: s.x, y: s.y, r: Math.round(s.w * 0.62), label: 'Save' }] },
        { type: 'click', x: s.x, y: s.y, sensitive: true },
      ],
    };
  },
  async () => ({ thought: 'The note is saved and at the top of the list.', actions: [{ type: 'done', summary: 'Saved “Dinner with Mira”, high priority.' }] }),
];

export function scriptedProvider(): VisionProvider & { reset(): void } {
  let i = 0;
  return {
    id: 'ollama',
    label: 'Demo script',
    local: true,
    usable: () => true,
    reset() {
      i = 0;
    },
    async complete(req) {
      // A short, realistic "thinking" beat.
      await new Promise((r) => setTimeout(r, 380));
      if (req.signal.aborted) throw new Error('aborted');
      const step = steps[Math.min(i++, steps.length - 1)];
      return JSON.stringify(await step());
    },
  };
}
