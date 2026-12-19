// Anthropic Claude. Used only when the user has provided their own key.
import { store } from '../config';
import { ProviderError, postJson, type VisionProvider, type VisionRequest } from './types';

export const anthropic: VisionProvider = {
  id: 'anthropic',
  label: 'Claude',
  local: false,
  usable: () => !!store.key('anthropic'),

  async complete(req: VisionRequest) {
    const key = store.key('anthropic');
    if (!key) throw new ProviderError('anthropic', 'No API key');
    const content: unknown[] = [];
    for (const im of req.images) {
      content.push({ type: 'text', text: im.caption });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: im.jpeg } });
    }
    content.push({ type: 'text', text: req.text });
    const data = (await postJson(
      'anthropic',
      'https://api.anthropic.com/v1/messages',
      {
        model: store.get().anthropic.model,
        max_tokens: req.maxTokens ?? 700,
        temperature: 0.1,
        system: req.system,
        messages: [{ role: 'user', content }],
      },
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      req.signal,
    )) as { content?: { type: string; text?: string }[] };
    const out = data.content?.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
    if (!out) throw new ProviderError('anthropic', 'Empty response');
    return out;
  },
};
