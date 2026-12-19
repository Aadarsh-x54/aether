// The only persistent chrome: a tiny ring in the menu bar / tray that pulses once while thinking.
import { Menu, Tray, nativeImage, type NativeImage } from 'electron';

const GOLD = [0xc9, 0xb8, 0x96];

/** Draws an anti-aliased ring (and optional filled core) as a BGRA bitmap. No image files needed. */
function ring(size: number, scale: number, coreAlpha: number, template: boolean): NativeImage {
  const px = size * scale;
  const buf = Buffer.alloc(px * px * 4);
  const c = (px - 1) / 2;
  const outer = px * 0.4;
  const thickness = Math.max(1.2, px * 0.09);
  const core = px * 0.16;
  const [r, g, b] = template ? [0, 0, 0] : GOLD;
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const d = Math.hypot(x - c, y - c);
      const ringA = Math.max(0, 1 - Math.abs(d - outer) / (thickness / 2 + 0.5));
      const coreA = coreAlpha * Math.max(0, Math.min(1, core - d + 0.5));
      const a = Math.min(1, ringA + coreA);
      const i = (y * px + x) * 4;
      buf[i] = b;
      buf[i + 1] = g;
      buf[i + 2] = r;
      buf[i + 3] = Math.round(a * 255);
    }
  }
  const img = nativeImage.createFromBitmap(buf, { width: px, height: px, scaleFactor: scale });
  if (template) img.setTemplateImage(true);
  return img;
}

export class StatusTray {
  private tray: Tray;
  private idle: NativeImage;
  private frames: NativeImage[];
  private pulsing = false;

  constructor(handlers: { summon(): void; settings(): void; quit(): void; stop(): void }) {
    const mac = process.platform === 'darwin';
    const size = mac ? 18 : 16;
    // At rest the icon is a quiet ring (a template image on macOS so it matches the menu bar).
    this.idle = ring(size, 2, 0, mac);
    this.frames = [0.35, 0.7, 1, 0.7, 0.35].map((a) => ring(size, 2, a, false));
    this.tray = new Tray(this.idle);
    this.tray.setToolTip('Aether');
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Summon Aether', click: handlers.summon },
        { label: 'Stop', click: handlers.stop },
        { type: 'separator' },
        { label: 'Preferences…', click: handlers.settings },
        { type: 'separator' },
        { label: 'Quit Aether', click: handlers.quit },
      ]),
    );
    this.tray.on('click', handlers.summon);
  }

  /** One soft pulse: fade the core in and out over ~600 ms. */
  pulse() {
    if (this.pulsing) return;
    this.pulsing = true;
    let i = 0;
    const tick = () => {
      if (i < this.frames.length) {
        this.tray.setImage(this.frames[i++]);
        setTimeout(tick, 120);
      } else {
        this.tray.setImage(this.idle);
        this.pulsing = false;
      }
    };
    tick();
  }

  setTooltip(t: string) {
    this.tray.setToolTip(t);
  }

  destroy() {
    this.tray.destroy();
  }
}
