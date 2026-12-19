// Local inference through Ollama. Screen data stays on this machine.
import { store } from '../config';
import { logger } from '../logger';
import { ProviderError, postJson, type VisionProvider, type VisionRequest } from './types';

const log = logger('ollama');

export function isLoopback(host: string): boolean {
  try {
    const h = new URL(host).hostname.replace(/^\[|\]$/g, '');
    return h === 'localhost' || h === '::1' || /^127\./.test(h);
  } catch {
    return false;
  }
}

export const ollama: VisionProvider & { warm(): Promise<void>; ready: boolean } = {
  id: 'ollama',
  label: 'Local · Ollama',
  local: true,
  ready: false,

  usable() {
    return this.ready;
  },

  async warm() {
    const { host, model } = store.get().ollama;
    try {
      // An empty generate call loads the model into memory and keeps it resident.
      await postJson('ollama', new URL('/api/generate', host).toString(), { model, keep_alive: '30m' }, {}, AbortSignal.timeout(120000));
      this.ready = true;
      log.info(`Model ${model} is warm.`);
    } catch (e) {
      this.ready = false;
      log.warn(`Could not warm ${model}`, e);
    }
  },

  async complete(req: VisionRequest) {
    const { host, model } = store.get().ollama;
    const prompt = [req.text, ...req.images.map((im, i) => `Image ${i + 1}: ${im.caption}`)].join('\n\n');
    const data = (await postJson(
      'ollama',
      new URL('/api/chat', host).toString(),
      {
        model,
        stream: false,
        format: 'json',
        keep_alive: '30m',
        options: { temperature: 0.1, num_ctx: 8192, num_predict: req.maxTokens ?? 700 },
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: prompt, images: req.images.map((im) => im.jpeg) },
        ],
      },
      {},
      req.signal,
    )) as { message?: { content?: string } };
    const out = data.message?.content;
    if (!out) throw new ProviderError('ollama', 'Empty response');
    return out;
  },
};
