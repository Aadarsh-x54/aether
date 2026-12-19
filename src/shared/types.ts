// Types shared between the main process, the preload bridge and the renderers.

export type Mode = 'local' | 'hybrid' | 'cloud';
export type ListenMode = 'hotkey' | 'always';
export type ProviderId = 'ollama' | 'groq' | 'gemini' | 'anthropic';

export interface Settings {
  firstRunComplete: boolean;
  mode: Mode;
  ollama: { host: string; model: string; autoSelect: boolean };
  groq: { model: string; sttModel: string };
  gemini: { model: string };
  anthropic: { model: string };
  /** Local whisper.cpp server, used for speech-to-text in Local Only mode (and as a fallback). */
  whisper: { host: string };
  hotkeys: { summon: string; stop: string };
  listen: ListenMode;
  wakeWord: string;
  sound: boolean;
  cursorRing: boolean;
  maxSteps: number;
  /** If a local model call takes longer than this in Hybrid mode, switch to cloud for the rest of the task. */
  localTimeoutMs: number;
  /** Number of previous frames sent alongside the current one (0–4). */
  visualMemoryFrames: number;
  /** Long side of the screenshot sent to the model, in pixels. */
  captureLongSide: number;
  /** How the cursor travels: calm (slow, easy to follow) → instant. */
  cursorSpeed: CursorSpeed;
  /** Watch the screen as a continuous live stream instead of one-off screenshots. */
  liveView: boolean;
  /** Seconds Aether waits, visibly, before an action that sends, submits or deletes. 0 = no pause. */
  reviewSeconds: number;
}

export type CursorSpeed = 'calm' | 'natural' | 'swift' | 'instant';

/** Keys are never sent to renderers; only whether each one is set. */
export interface KeyStatus {
  groq: boolean;
  gemini: boolean;
  anthropic: boolean;
}

export interface HardwareReport {
  platform: string;
  cpu: string;
  cores: number;
  ramGB: number;
  gpu: string;
  vramGB: number | null;
  ollamaRunning: boolean;
  ollamaModels: string[];
  ollamaVisionModels: string[];
  recommendedModel: string;
  recommendedMode: Mode;
  whisperRunning: boolean;
}

export type AgentPhase = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'acting' | 'showing' | 'done' | 'stopped' | 'error';

export interface AgentStatus {
  phase: AgentPhase;
  /** One short, calm line for the command bar. */
  line: string;
  provider?: string;
  step?: number;
  /** True when the line is a question awaiting the user's answer. */
  ask?: boolean;
  /** True while Aether is pausing for review before a sensitive action. */
  review?: boolean;
}

export type Annotation =
  | { kind: 'circle'; x: number; y: number; r: number; label?: string }
  | { kind: 'box'; x: number; y: number; w: number; h: number; label?: string }
  | { kind: 'underline'; x: number; y: number; w: number; label?: string }
  | { kind: 'arrow'; x: number; y: number; x2: number; y2: number; label?: string };

export interface OverlayCursor {
  x: number;
  y: number;
  visible: boolean;
}

export const IPC = {
  submit: 'aether:submit',
  stop: 'aether:stop',
  status: 'aether:status',
  hideBar: 'aether:hide-bar',
  resizeBar: 'aether:resize-bar',
  audio: 'aether:audio',
  listen: 'aether:listen',
  listenMode: 'aether:listen-mode',
  getSettings: 'aether:get-settings',
  setSettings: 'aether:set-settings',
  setKey: 'aether:set-key',
  getKeyStatus: 'aether:key-status',
  testProvider: 'aether:test-provider',
  hardware: 'aether:hardware',
  openSettings: 'aether:open-settings',
  annotate: 'aether:annotate',
  cursor: 'aether:cursor',
  chime: 'aether:chime',
  completeFirstRun: 'aether:first-run-done',
  openExternal: 'aether:open-external',
  barPointer: 'aether:bar-pointer',
  streamStart: 'aether:stream-start',
  streamStop: 'aether:stream-stop',
  streamGrab: 'aether:stream-grab',
  streamFrame: 'aether:stream-frame',
  streamSettle: 'aether:stream-settle',
  streamSettled: 'aether:stream-settled',
  streamState: 'aether:stream-state',
} as const;
