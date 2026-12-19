// Chooses which model answers, in what order, under the user's privacy mode.
//   Local Only → Ollama on this machine, nothing else, ever.
//   Hybrid     → Ollama first; if it is missing, failing or slower than the limit, cloud takes over.
//   Cloud Fast → Groq → Gemini → Claude (whichever have keys); Ollama only if no key is set.
import { store } from '../config';
import { logger } from '../logger';
import { anthropic } from './anthropic';
import { gemini } from './gemini';
import { groq } from './groq';
import { isLoopback, ollama } from './ollama';
import { ProviderError, type VisionProvider, type VisionRequest } from './types';

const log = logger('router');
const CLOUD: VisionProvider[] = [groq, gemini, anthropic];

export class PrivacyError extends Error {}

export interface RouterSession {
  /** Providers that failed during this task; skipped for the rest of it. */
  benched: Set<string>;
  lastProvider?: string;
}

export function newSession(): RouterSession {
  return { benched: new Set() };
}

let override: VisionProvider | null = null;
/** Demo and self-test runs pin a specific provider. */
export function setOverride(p: VisionProvider | null) {
  override = p;
}

export function chain(): VisionProvider[] {
  if (override) return [override];
  const s = store.get();
  const localOk = ollama.usable() && isLoopback(s.ollama.host);
  if (s.mode === 'local') {
    if (!isLoopback(s.ollama.host)) throw new PrivacyError('Local Only mode needs Ollama on this machine (localhost).');
    return [ollama];
  }
  const cloud = CLOUD.filter((p) => p.usable());
  if (s.mode === 'hybrid') return localOk ? [ollama, ...cloud] : cloud.length ? cloud : [ollama];
  return cloud.length ? cloud : [ollama];
}

export function describeChain(): string {
  try {
    return chain().map((p) => p.label).join(' → ');
  } catch (e) {
    return (e as Error).message;
  }
}

export async function complete(req: VisionRequest, session: RouterSession): Promise<{ text: string; provider: VisionProvider }> {
  const s = store.get();
  const providers = chain().filter((p) => !session.benched.has(p.id));
  if (!providers.length) throw new ProviderError('ollama', 'No model is available. Open Preferences to set one up.');
  let lastErr: unknown;
  for (const p of providers) {
    if (req.signal.aborted) throw req.signal.reason ?? new Error('aborted');
    const isLastResort = p === providers[providers.length - 1];
    // In Hybrid, a slow local model hands over to the cloud rather than keeping the user waiting.
    const limit = p.local && s.mode === 'hybrid' && !isLastResort ? s.localTimeoutMs : 60000;
    const ctl = new AbortController();
    const onAbort = () => ctl.abort(req.signal.reason);
    req.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctl.abort(new Error('timeout')), limit);
    const t0 = Date.now();
    try {
      const text = await p.complete({ ...req, signal: ctl.signal });
      log.debug(`${p.id} answered in ${Date.now() - t0}ms`);
      session.lastProvider = p.label;
      return { text, provider: p };
    } catch (e) {
      if (req.signal.aborted) throw e;
      lastErr = e;
      log.warn(`${p.id} failed after ${Date.now() - t0}ms; trying next`, e);
      // Auth and quota errors won't fix themselves mid-task; bench the provider.
      const status = e instanceof ProviderError ? e.status : undefined;
      if (p.local || status === 401 || status === 403 || status === 429 || ctl.signal.aborted) session.benched.add(p.id);
    } finally {
      clearTimeout(timer);
      req.signal.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('All models failed');
}

export const providers = { ollama, groq, gemini, anthropic };
