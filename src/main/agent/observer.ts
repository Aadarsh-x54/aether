// Captures the screen, downsizes it for the model, and maps model coordinates back to the screen.
import { desktopCapturer, screen, type Display } from 'electron';
import { logger } from '../logger';
import { grabLive, liveReadyFor } from './live';

const log = logger('observer');

export interface Frame {
  /** JPEG, base64 (no data: prefix). */
  jpeg: string;
  /** Size of the image the model sees. */
  width: number;
  height: number;
  /** Display the frame was taken from, in DIP (logical) coordinates. */
  display: { id: number; x: number; y: number; width: number; height: number; scale: number };
  takenAt: number;
}

/** The display under the cursor is where the user is working. */
export function activeDisplay(): Display {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
}

let last: Frame | null = null;
/** The most recent frame Aether looked at. */
export function lastFrame(): Frame | null {
  return last;
}

export async function capture(longSide: number, display: Display = activeDisplay(), useLive = true): Promise<Frame> {
  const { width, height } = display.size;
  const ratio = Math.min(1, longSide / Math.max(width, height));
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  const meta = { display: { id: display.id, ...display.bounds, scale: display.scaleFactor } };

  // Live view: the newest frame is already in memory.
  if (useLive && liveReadyFor(display)) {
    const live = await grabLive(w, h);
    if (live?.jpeg) {
      last = { jpeg: live.jpeg, width: live.width, height: live.height, ...meta, takenAt: Date.now() };
      return last;
    }
    log.warn('Live frame unavailable; using a screenshot.');
  }

  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
  const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!src) throw new Error('No screen source available (screen-recording permission may be missing).');
  let img = src.thumbnail;
  const sz = img.getSize();
  if (sz.width !== w || sz.height !== h) img = img.resize({ width: w, height: h, quality: 'good' });
  if (img.isEmpty()) throw new Error('Screen capture returned an empty image.');
  const jpeg = img.toJPEG(72).toString('base64');
  log.debug(`Captured ${w}x${h} from display ${display.id}`);
  last = { jpeg, width: w, height: h, ...meta, takenAt: Date.now() };
  return last;
}

/** Model image pixels → global DIP screen coordinates (clamped to the display). */
export function toScreen(frame: Frame, x: number, y: number): { x: number; y: number } {
  const d = frame.display;
  const sx = d.x + (x / frame.width) * d.width;
  const sy = d.y + (y / frame.height) * d.height;
  return {
    x: Math.round(Math.min(d.x + d.width - 1, Math.max(d.x, sx))),
    y: Math.round(Math.min(d.y + d.height - 1, Math.max(d.y, sy))),
  };
}

/** Global DIP → model image pixels (for describing the cursor to the model). */
export function toImage(frame: Frame, x: number, y: number): { x: number; y: number } {
  const d = frame.display;
  return { x: Math.round(((x - d.x) / d.width) * frame.width), y: Math.round(((y - d.y) / d.height) * frame.height) };
}
