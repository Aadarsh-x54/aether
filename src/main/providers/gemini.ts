// Google Gemini Flash: fast, generous free tier, strong at locating UI elements.
import { store } from '../config';
import { ProviderError, postJson, type VisionProvider, type VisionRequest } from './types';

export const gemini: VisionProvider = {
  id: 'gemini',
  label: 'Gemini',
  local: false,
  usable: () => !!store.key('gemini'),

  async complete(req: VisionRequest) {
    const key = store.key('gemini');
    if (!key) throw new ProviderError('gemini', 'No API key');
    const model = store.get().gemini.model;
    const parts: unknown[] = [];
    for (const im of req.images) {
      parts.push({ text: im.caption });
      parts.push({ inline_data: { mime_type: 'image/jpeg', data: im.jpeg } });
    }
    parts.push({ text: req.text });
    const generationConfig: Record<string, unknown> = {
      temperature: 0.1,
      maxOutputTokens: req.maxTokens ?? 700,
      responseMimeType: 'application/json',
    };
    // Flash models answer fastest with thinking switched off.
    if (/2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const data = (await postJson(
      'gemini',
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts }],
        generationConfig,
      },
      { 'x-goog-api-key': key },
      req.signal,
    )) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const out = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
    if (!out) throw new ProviderError('gemini', 'Empty response');
    return out;
  },
};
