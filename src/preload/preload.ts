// The only bridge between pages and the main process. Narrow and explicit.
import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type AgentStatus, type Annotation, type OverlayCursor, type ProviderId, type Settings } from '../shared/types';

type Unsub = () => void;
function on<T>(channel: string, fn: (v: T) => void): Unsub {
  const h = (_e: unknown, v: T) => fn(v);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

const api = {
  submit: (text: string) => ipcRenderer.invoke(IPC.submit, text),
  stop: () => ipcRenderer.invoke(IPC.stop),
  hideBar: () => ipcRenderer.invoke(IPC.hideBar),
  resizeBar: (h: number) => ipcRenderer.invoke(IPC.resizeBar, h),
  transcribe: (wav: ArrayBuffer, background = false) => ipcRenderer.invoke(IPC.audio, wav, { background }) as Promise<string>,
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (patch: Partial<Settings>) => ipcRenderer.invoke(IPC.setSettings, patch),
  setKey: (name: 'groq' | 'gemini' | 'anthropic', value: string) => ipcRenderer.invoke(IPC.setKey, name, value),
  hardware: (force = false) => ipcRenderer.invoke(IPC.hardware, force),
  testProvider: (id: ProviderId) => ipcRenderer.invoke(IPC.testProvider, id),
  openSettings: () => ipcRenderer.invoke(IPC.openSettings),
  completeFirstRun: () => ipcRenderer.invoke(IPC.completeFirstRun),
  openExternal: (url: string) => ipcRenderer.invoke(IPC.openExternal, url),
  onStatus: (fn: (s: AgentStatus) => void) => on(IPC.status, fn),
  onListen: (fn: (v: { interactive: boolean; listen: boolean }) => void) => on(IPC.listen, fn),
  onListenMode: (fn: (v: string) => void) => on(IPC.listenMode, fn),
  onAnnotate: (fn: (v: Annotation[]) => void) => on(IPC.annotate, fn),
  onCursor: (fn: (v: OverlayCursor) => void) => on(IPC.cursor, fn),
  onChime: (fn: (v: string) => void) => on(IPC.chime, fn),
  /** The command bar asks to receive clicks while the pointer is over its stop button. */
  barPointer: (interactive: boolean) => ipcRenderer.invoke(IPC.barPointer, interactive),

  // Live view (hidden stream window only).
  onStreamStart: (fn: (v: { width: number; height: number }) => void) => on(IPC.streamStart, fn),
  onStreamStop: (fn: () => void) => on(IPC.streamStop, fn),
  onStreamGrab: (fn: (v: { id: number; width: number; height: number; quality: number }) => void) => on(IPC.streamGrab, fn),
  onStreamSettle: (fn: (v: { id: number; maxMs: number; minMs: number }) => void) => on(IPC.streamSettle, fn),
  streamFrame: (id: number, data: unknown) => ipcRenderer.send(IPC.streamFrame, id, data),
  streamSettled: (id: number, ms: number) => ipcRenderer.send(IPC.streamSettled, id, ms),
  streamState: (s: { ready: boolean; error?: string }) => ipcRenderer.send(IPC.streamState, s),
};

export type AetherApi = typeof api;
contextBridge.exposeInMainWorld('aether', api);
