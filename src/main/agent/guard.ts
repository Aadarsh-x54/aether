// Yields the moment the user takes the mouse back.
// While a task runs, the cursor is sampled every 40 ms. Any movement that Aether did not
// cause (beyond a small tolerance) aborts the task immediately.
import { screen } from 'electron';
import { logger } from '../logger';

const log = logger('guard');
const TOLERANCE = 10; // DIP
const MOVE_GRACE_MS = 90; // after our own setPosition, the OS may lag a frame or two

class Guard {
  private expected: { x: number; y: number } | null = null;
  private lastSelfMove = 0;
  private timer: NodeJS.Timeout | null = null;
  private onUser: (() => void) | null = null;
  private strikes = 0;

  expect(p: { x: number; y: number }) {
    this.expected = { x: p.x, y: p.y };
    this.lastSelfMove = Date.now();
  }

  arm(onUserTakeover: () => void) {
    this.disarm();
    this.onUser = onUserTakeover;
    this.expected = screen.getCursorScreenPoint();
    this.strikes = 0;
    this.timer = setInterval(() => this.sample(), 40);
  }

  disarm() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.onUser = null;
  }

  private sample() {
    if (!this.expected || !this.onUser) return;
    const now = screen.getCursorScreenPoint();
    const d = Math.hypot(now.x - this.expected.x, now.y - this.expected.y);
    const recentlyMoved = Date.now() - this.lastSelfMove < MOVE_GRACE_MS;
    if (d > TOLERANCE && !recentlyMoved) {
      // Two consecutive samples avoid false alarms from a single jittery read.
      if (++this.strikes >= 2) {
        log.info(`User moved the mouse (${Math.round(d)}px); yielding.`);
        const cb = this.onUser;
        this.disarm();
        cb();
      }
    } else {
      this.strikes = 0;
    }
  }
}

export const guard = new Guard();
