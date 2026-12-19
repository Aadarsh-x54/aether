import type { AetherApi } from '../../preload/preload';

declare global {
  interface Window {
    aether: AetherApi;
  }
}

export const aether = window.aether;
