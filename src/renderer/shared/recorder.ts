// Microphone capture with a light voice-activity detector. Produces 16 kHz mono WAV,
// which both whisper.cpp and Groq accept directly.

const RATE = 16000;

export interface RecordOptions {
  /** Silence after speech that ends the utterance. */
  endSilenceMs?: number;
  /** Give up if nobody speaks within this time. */
  noSpeechTimeoutMs?: number;
  maxMs?: number;
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
}

export class Recorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private cancelled = false;
  private resolveFn: ((v: ArrayBuffer | null) => void) | null = null;
  private chunks: Float32Array[] = [];

  async open() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = new AudioContext({ sampleRate: RATE });
    this.source = this.ctx.createMediaStreamSource(this.stream);
  }

  /** Records one utterance. Resolves with WAV bytes, or null if cancelled / nothing said. */
  async record(opts: RecordOptions = {}): Promise<ArrayBuffer | null> {
    await this.open();
    const ctx = this.ctx!;
    if (ctx.state === 'suspended') await ctx.resume();
    const endSilence = opts.endSilenceMs ?? 1100;
    const noSpeech = opts.noSpeechTimeoutMs ?? 7000;
    const maxMs = opts.maxMs ?? 15000;

    this.cancelled = false;
    this.chunks = [];
    let noiseFloor = 0.006;
    let speaking = false;
    let speechAt = 0;
    let lastVoice = 0;
    const startedAt = performance.now();
    const preroll: Float32Array[] = [];

    return new Promise((resolve) => {
      this.resolveFn = resolve;
      const node = ctx.createScriptProcessor(2048, 1, 1);
      this.node = node;
      node.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input);
        let sum = 0;
        for (let i = 0; i < copy.length; i++) sum += copy[i] * copy[i];
        const rms = Math.sqrt(sum / copy.length);
        opts.onLevel?.(Math.min(1, rms * 12));
        const now = performance.now();
        const threshold = Math.max(0.012, noiseFloor * 3.2);
        if (!speaking) {
          noiseFloor = noiseFloor * 0.95 + rms * 0.05;
          preroll.push(copy);
          if (preroll.length > 4) preroll.shift();
          if (rms > threshold) {
            speaking = true;
            speechAt = now;
            lastVoice = now;
            this.chunks.push(...preroll);
            opts.onSpeechStart?.();
          } else if (now - startedAt > noSpeech) {
            this.finish(false);
          }
          return;
        }
        this.chunks.push(copy);
        if (rms > threshold * 0.7) lastVoice = now;
        if (now - lastVoice > endSilence || now - speechAt > maxMs) this.finish(now - speechAt > 300);
      };
      this.source!.connect(node);
      node.connect(ctx.destination);
    });
  }

  /** Stop early. With keep=true, whatever was heard is still returned. */
  stop(keep = true) {
    this.cancelled = !keep;
    this.finish(keep && this.chunks.length > 0);
  }

  private finish(keep: boolean) {
    if (!this.resolveFn) return;
    const resolve = this.resolveFn;
    this.resolveFn = null;
    if (this.node) {
      this.node.onaudioprocess = null;
      try {
        this.source?.disconnect(this.node);
        this.node.disconnect();
      } catch {
        /* already disconnected */
      }
      this.node = null;
    }
    resolve(keep && !this.cancelled ? encodeWav(this.chunks, RATE) : null);
  }

  close() {
    this.stop(false);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close();
    this.ctx = null;
  }
}

function encodeWav(chunks: Float32Array[], rate: number): ArrayBuffer {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const buf = new ArrayBuffer(44 + length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, length * 2, true);
  let o = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, c[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return buf;
}
