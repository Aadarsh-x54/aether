// Detects what this machine can run, so Aether can choose its path without asking.
import { execFile } from 'node:child_process';
import os from 'node:os';
import type { HardwareReport, Mode } from '../shared/types';
import { store } from './config';
import { logger } from './logger';

const log = logger('hardware');

/** Vision-capable Ollama models, strongest first, with the memory each needs to feel smooth. */
const VISION_LADDER: { match: RegExp; tag: string; needGB: number }[] = [
  { match: /qwen2\.5vl:72b/, tag: 'qwen2.5vl:72b', needGB: 64 },
  { match: /llama3\.2-vision:90b/, tag: 'llama3.2-vision:90b', needGB: 64 },
  { match: /qwen2\.5vl:32b/, tag: 'qwen2.5vl:32b', needGB: 24 },
  { match: /gemma3:27b/, tag: 'gemma3:27b', needGB: 20 },
  { match: /llama3\.2-vision(:11b|:latest)?$/, tag: 'llama3.2-vision:11b', needGB: 10 },
  { match: /qwen2\.5vl:7b|qwen2\.5vl:latest|^qwen2\.5vl$/, tag: 'qwen2.5vl:7b', needGB: 7 },
  { match: /gemma3:12b/, tag: 'gemma3:12b', needGB: 9 },
  { match: /minicpm-v/, tag: 'minicpm-v', needGB: 6 },
  { match: /qwen2\.5vl:3b/, tag: 'qwen2.5vl:3b', needGB: 3 },
  { match: /llava/, tag: 'llava', needGB: 5 },
];

export function isVisionModel(name: string): boolean {
  return /vl|vision|llava|minicpm-v|gemma3|moondream|bakllava|pixtral|mistral-small3/i.test(name);
}

function run(cmd: string, args: string[], timeout = 2500): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => resolve(err ? '' : String(stdout)));
  });
}

async function detectGpu(): Promise<{ gpu: string; vramGB: number | null }> {
  if (process.platform === 'darwin' && os.arch() === 'arm64') {
    // Apple Silicon: unified memory, roughly 70% is usable by the GPU.
    return { gpu: 'Apple Silicon (unified memory)', vramGB: Math.round((os.totalmem() / 2 ** 30) * 0.7) };
  }
  const nv = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  if (nv.trim()) {
    const [name, mem] = nv.trim().split('\n')[0].split(',').map((s) => s.trim());
    return { gpu: name, vramGB: Math.round(Number(mem) / 1024) };
  }
  if (process.platform === 'win32') {
    const out = await run('powershell', [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name',
    ]);
    if (out.trim()) return { gpu: out.trim(), vramGB: null };
  }
  return { gpu: 'Unknown', vramGB: null };
}

export async function ollamaModels(host: string): Promise<string[] | null> {
  try {
    const res = await fetch(new URL('/api/tags', host), { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const data = (await res.json()) as { models?: { name: string }[] };
    return (data.models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
}

async function whisperRunning(host: string): Promise<boolean> {
  try {
    const res = await fetch(host, { signal: AbortSignal.timeout(1200) });
    return res.status < 500;
  } catch {
    return false;
  }
}

/** Pick the strongest installed vision model that fits in memory. */
export function chooseModel(installed: string[], budgetGB: number): string | null {
  for (const rung of VISION_LADDER) {
    const hit = installed.find((m) => rung.match.test(m));
    if (hit && rung.needGB <= budgetGB) return hit;
  }
  const anyVision = installed.find(isVisionModel);
  return anyVision ?? null;
}

/** The model to suggest pulling when none is installed. */
function suggestModel(budgetGB: number): string {
  if (budgetGB >= 24) return 'qwen2.5vl:32b';
  if (budgetGB >= 7) return 'qwen2.5vl:7b';
  return 'qwen2.5vl:3b';
}

let cached: HardwareReport | null = null;

export async function detectHardware(force = false): Promise<HardwareReport> {
  if (cached && !force) return cached;
  const s = store.get();
  const ramGB = Math.round(os.totalmem() / 2 ** 30);
  const { gpu, vramGB } = await detectGpu();
  const models = await ollamaModels(s.ollama.host);
  const vision = (models ?? []).filter(isVisionModel);
  // A dedicated GPU sets the budget; otherwise allow models up to ~half of system RAM (CPU inference).
  const budget = vramGB ?? Math.floor(ramGB / 2);
  const chosen = chooseModel(vision, budget + 2);
  // With a capable local model, Hybrid keeps screens on-device and falls back to cloud only when slow.
  const recommendedMode: Mode = chosen ? 'hybrid' : 'cloud';

  cached = {
    platform: `${os.type()} ${os.release()}`,
    cpu: os.cpus()[0]?.model ?? 'Unknown',
    cores: os.cpus().length,
    ramGB,
    gpu,
    vramGB,
    ollamaRunning: models !== null,
    ollamaModels: models ?? [],
    ollamaVisionModels: vision,
    recommendedModel: chosen ?? suggestModel(budget),
    recommendedMode,
    whisperRunning: await whisperRunning(s.whisper.host),
  };
  log.info('Hardware detected', cached);
  return cached;
}
