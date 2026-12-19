// A short rolling memory of what the agent saw and did, so each step has context.
import { createHash } from 'node:crypto';
import type { Frame } from './observer';

export interface Step {
  n: number;
  frame: Frame;
  frameHash: string;
  thought: string;
  notes: string[];
  error?: string;
}

export function hashFrame(f: Frame): string {
  return createHash('sha1').update(f.jpeg).digest('hex');
}

export class Memory {
  private steps: Step[] = [];
  constructor(private readonly size = 5) {}

  push(step: Step) {
    this.steps.push(step);
    if (this.steps.length > this.size) this.steps.shift();
  }

  last(): Step | undefined {
    return this.steps[this.steps.length - 1];
  }

  /** Most recent frames (excluding the current one), oldest first. */
  recentFrames(count: number): Frame[] {
    return count <= 0 ? [] : this.steps.slice(-count).map((s) => s.frame);
  }

  /** How many recent steps produced no visible change. */
  unchangedStreak(currentHash: string): number {
    let n = 0;
    for (let i = this.steps.length - 1; i >= 0; i--) {
      if (this.steps[i].frameHash === currentHash) n++;
      else break;
    }
    return n;
  }

  transcript(): string {
    if (!this.steps.length) return 'No actions taken yet.';
    return this.steps
      .map((s) => {
        const done = s.notes.length ? s.notes.join('; ') : 'nothing executed';
        return `Step ${s.n}: ${s.thought || '(no thought)'} → ${done}${s.error ? ` [error: ${s.error}]` : ''}`;
      })
      .join('\n');
  }

  clear() {
    this.steps = [];
  }
}
