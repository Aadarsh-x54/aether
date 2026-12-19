// Quiet file logger. Nothing reaches the user unless it is critical.
import { app } from 'electron';
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 5 * 1024 * 1024;
let file = '';

function target(): string {
  if (file) return file;
  const dir = join(app.getPath('userData'), 'logs');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  file = join(dir, 'aether.log');
  return file;
}

function rotate(path: string) {
  try {
    if (existsSync(path) && statSync(path).size > MAX_BYTES) renameSync(path, path + '.1');
  } catch {
    /* rotation is best effort */
  }
}

function write(level: string, scope: string, msg: string, extra?: unknown) {
  const path = target();
  rotate(path);
  let line = `${new Date().toISOString()} ${level.padEnd(5)} [${scope}] ${msg}`;
  if (extra !== undefined) {
    const detail = extra instanceof Error ? `${extra.message}\n${extra.stack ?? ''}` : safeJson(extra);
    line += ` ${detail}`;
  }
  try {
    appendFileSync(path, line + '\n');
  } catch {
    /* never crash on logging */
  }
  if (process.argv.includes('--dev')) console.log(line);
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v).slice(0, 2000);
  } catch {
    return String(v);
  }
}

export function logger(scope: string) {
  return {
    info: (m: string, e?: unknown) => write('INFO', scope, m, e),
    warn: (m: string, e?: unknown) => write('WARN', scope, m, e),
    error: (m: string, e?: unknown) => write('ERROR', scope, m, e),
    debug: (m: string, e?: unknown) => {
      if (process.argv.includes('--dev')) write('DEBUG', scope, m, e);
    },
  };
}

export function logPath(): string {
  return target();
}
