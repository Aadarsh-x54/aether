import type { ProviderId } from '../../shared/types';

export interface VisionImage {
  /** JPEG base64 without a data: prefix. */
  jpeg: string;
  caption: string;
}

export interface VisionRequest {
  system: string;
  text: string;
  /** Oldest first; the last one is the current screen. */
  images: VisionImage[];
  signal: AbortSignal;
  maxTokens?: number;
}

export interface VisionProvider {
  id: ProviderId;
  label: string;
  /** True when screen data never leaves this machine. */
  local: boolean;
  usable(): boolean;
  complete(req: VisionRequest): Promise<string>;
}

export class ProviderError extends Error {
  constructor(
    public provider: ProviderId,
    message: string,
    public status?: number,
  ) {
    super(`${provider}: ${message}`);
  }
}

/** fetch with a readable error and an abort signal. */
export async function postJson(
  provider: ProviderId,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      const j = JSON.parse(text);
      msg = j.error?.message ?? j.error ?? j.message ?? msg;
    } catch {
      /* keep raw text */
    }
    throw new ProviderError(provider, `HTTP ${res.status}: ${msg}`, res.status);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError(provider, 'Response was not JSON');
  }
}
