// Groq: OpenAI-compatible API on LPU hardware. Very low latency.
import { store } from '../config';
import { ProviderError, postJson, type VisionProvider, type VisionRequest } from './types';

export const groq: VisionProvider = {
  id: 'groq',
  label: 'Groq',
  local: false,
  usable: () => !!store.key('groq'),

  async complete(req: VisionRequest) {
    const key = store.key('groq');
    if (!key) throw new ProviderError('groq', 'No API key');
    const content: unknown[] = [];
    for (const im of req.images.slice(-5)) {
      content.push({ type: 'text', text: im.caption });
      content.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${im.jpeg}` } });
    }
    content.push({ type: 'text', text: req.text });
    const data = (await postJson(
      'groq',
      'https://api.groq.com/openai/v1/chat/completions',
      {
        model: store.get().groq.model,
        temperature: 0.1,
        max_completion_tokens: req.maxTokens ?? 700,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content },
        ],
      },
      { authorization: `Bearer ${key}` },
      req.signal,
    )) as { choices?: { message?: { content?: string } }[] };
    const out = data.choices?.[0]?.message?.content;
    if (!out) throw new ProviderError('groq', 'Empty response');
    return out;
  },
};
