// Holds the live screen stream. Never shown; it only answers "give me a frame" and "tell me when it settles".
import { aether } from '../shared/bridge';

const video = document.getElementById('v') as HTMLVideoElement;
let stream: MediaStream | null = null;
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: false })!;
const tiny = document.createElement('canvas');
tiny.width = 64;
tiny.height = 36;
const tctx = tiny.getContext('2d', { willReadFrequently: true })!;

async function start(opts: { width: number; height: number }) {
  stop();
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: opts.width }, height: { ideal: opts.height }, frameRate: { ideal: 30, max: 30 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    // Wait for the first real frame.
    const t0 = performance.now();
    while (video.videoWidth === 0 && performance.now() - t0 < 2000) await new Promise((r) => setTimeout(r, 20));
    aether.streamState({ ready: video.videoWidth > 0, error: video.videoWidth > 0 ? undefined : 'no frames' });
  } catch (e) {
    aether.streamState({ ready: false, error: (e as Error).message });
  }
}

function stop() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
}

function sample(): Uint8ClampedArray | null {
  if (!video.videoWidth) return null;
  tctx.drawImage(video, 0, 0, tiny.width, tiny.height);
  return tctx.getImageData(0, 0, tiny.width, tiny.height).data;
}

function diff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let d = 0;
  for (let i = 0; i < a.length; i += 4) d += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return d / (a.length / 4) / 3;
}

aether.onStreamStart((o) => void start(o));
aether.onStreamStop(() => stop());

aether.onStreamGrab(({ id, width, height, quality }) => {
  if (!video.videoWidth) return aether.streamFrame(id, null);
  canvas.width = width;
  canvas.height = height;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, 0, 0, width, height);
  const url = canvas.toDataURL('image/jpeg', quality);
  aether.streamFrame(id, { jpeg: url.slice(url.indexOf(',') + 1), width, height });
});

aether.onStreamSettle(async ({ id, maxMs, minMs }) => {
  const t0 = performance.now();
  let prev = sample();
  let calm = 0;
  while (performance.now() - t0 < maxMs) {
    await new Promise((r) => setTimeout(r, 33));
    const cur = sample();
    if (!prev || !cur) break;
    // Mean per-pixel change on a 64×36 thumbnail; under ~0.6/255 means nothing is moving.
    calm = diff(prev, cur) < 0.6 ? calm + 1 : 0;
    prev = cur;
    if (calm >= 3 && performance.now() - t0 >= minMs) break;
  }
  aether.streamSettled(id, Math.round(performance.now() - t0));
});
