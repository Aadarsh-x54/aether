// The strictly typed action language between the planner and the executor.
// Every model response is parsed and validated here before anything touches the machine.
import { z } from 'zod';

const coord = z.number().finite();
const pt = z.object({ x: coord, y: coord });

const shape = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('circle'), x: coord, y: coord, r: z.number().min(6).max(400).default(28), label: z.string().max(80).optional() }),
  z.object({ kind: z.literal('box'), x: coord, y: coord, w: z.number().min(6).max(3000), h: z.number().min(6).max(3000), label: z.string().max(80).optional() }),
  z.object({ kind: z.literal('underline'), x: coord, y: coord, w: z.number().min(10).max(2000), label: z.string().max(80).optional() }),
  z.object({ kind: z.literal('arrow'), x: coord, y: coord, x2: coord, y2: coord, label: z.string().max(80).optional() }),
]);

export const ActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('click'),
    x: coord,
    y: coord,
    button: z.enum(['left', 'right', 'middle']).default('left'),
    count: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    sensitive: z.boolean().optional(),
  }),
  z.object({ type: z.literal('move'), x: coord, y: coord }),
  z.object({ type: z.literal('drag'), from: pt, to: pt }),
  z.object({ type: z.literal('type'), text: z.string().min(1).max(4000), submit: z.boolean().default(false), sensitive: z.boolean().optional() }),
  z.object({ type: z.literal('key'), combo: z.string().min(1).max(60), sensitive: z.boolean().optional() }),
  z.object({
    type: z.literal('scroll'),
    x: coord.optional(),
    y: coord.optional(),
    direction: z.enum(['up', 'down', 'left', 'right']),
    amount: z.number().int().min(1).max(25).default(5),
  }),
  z.object({ type: z.literal('wait'), ms: z.number().int().min(50).max(5000) }),
  z.object({ type: z.literal('open'), target: z.string().min(1).max(2048) }),
  z.object({ type: z.literal('launch_app'), name: z.string().min(1).max(120) }),
  z.object({ type: z.literal('annotate'), shapes: z.array(shape).min(1).max(8) }),
  z.object({ type: z.literal('ask'), question: z.string().min(1).max(300) }),
  z.object({ type: z.literal('done'), summary: z.string().max(300).default('Done.') }),
]);

export type Action = z.infer<typeof ActionSchema>;

export const PlanSchema = z.object({
  thought: z.string().max(600).default(''),
  actions: z.array(ActionSchema).min(1).max(5),
});

export type Plan = z.infer<typeof PlanSchema>;

/** Common model mistakes, repaired before validation. */
function normalise(raw: unknown): unknown {
  if (Array.isArray(raw)) return { thought: '', actions: raw };
  if (!raw || typeof raw !== 'object') return raw;
  const obj = raw as Record<string, unknown>;
  if (!obj.actions && obj.action) obj.actions = Array.isArray(obj.action) ? obj.action : [obj.action];
  if (!obj.actions && obj.type) return normalise({ thought: '', actions: [obj] });
  if (Array.isArray(obj.actions)) {
    obj.actions = obj.actions.map((a) => {
      if (!a || typeof a !== 'object') return a;
      const act = { ...(a as Record<string, unknown>) };
      if (typeof act.type === 'string') act.type = act.type.toLowerCase().replace(/[\s-]/g, '_');
      if (act.type === 'double_click') { act.type = 'click'; act.count = 2; }
      if (act.type === 'right_click') { act.type = 'click'; act.button = 'right'; }
      if (act.type === 'keypress' || act.type === 'hotkey' || act.type === 'press') act.type = 'key';
      if (act.type === 'key' && !act.combo) act.combo = act.key ?? act.keys;
      if (Array.isArray(act.combo)) act.combo = act.combo.join('+');
      if (act.type === 'finish' || act.type === 'complete') act.type = 'done';
      if (Array.isArray(act.coordinate) && act.coordinate.length === 2) {
        act.x = Number(act.coordinate[0]);
        act.y = Number(act.coordinate[1]);
      }
      if (typeof act.x === 'string') act.x = Number(act.x);
      if (typeof act.y === 'string') act.y = Number(act.y);
      return act;
    });
  }
  return obj;
}

/** Pull the first JSON object out of a model reply (tolerates code fences and prose). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('No JSON in model reply');
  const open = body[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) return JSON.parse(body.slice(start, i + 1));
  }
  throw new Error('Unterminated JSON in model reply');
}

export function parsePlan(text: string): Plan {
  const json = normalise(extractJson(text));
  const res = PlanSchema.safeParse(json);
  if (!res.success) {
    const issue = res.error.issues[0];
    throw new Error(`Invalid plan at ${issue.path.join('.')}: ${issue.message}`);
  }
  return res.data;
}
