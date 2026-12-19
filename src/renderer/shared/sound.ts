// Two sounds, synthesised so they stay crisp at any sample rate. Both are off by default.

let ctx: AudioContext | null = null;
const ac = () => (ctx ??= new AudioContext());

/** A soft, bell-like confirmation: two quiet partials with a long exponential tail. */
export function chime() {
  const c = ac();
  const t = c.currentTime + 0.01;
  const out = c.createGain();
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 5200;
  out.connect(lp).connect(c.destination);
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(0.055, t + 0.012);
  out.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
  for (const [freq, level] of [
    [1318.5, 1],
    [1975.5, 0.35],
    [2637, 0.12],
  ] as const) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.value = level;
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 1.5);
  }
}

/** An even softer "thinking" texture: a breath of band-passed noise. */
export function thinking() {
  const c = ac();
  const t = c.currentTime + 0.01;
  const len = Math.floor(c.sampleRate * 0.6);
  const noise = c.createBuffer(1, len, c.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800;
  bp.Q.value = 0.8;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.012, t + 0.18);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(t);
}
