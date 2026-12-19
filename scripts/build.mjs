// Bundles main, preload and renderer code with esbuild, then copies static files.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'renderer'), { recursive: true });

const common = { bundle: true, sourcemap: true, logLevel: 'info', target: 'es2022' };

await build({
  ...common,
  entryPoints: [join(root, 'src/main/main.ts')],
  outfile: join(dist, 'main.js'),
  platform: 'node',
  format: 'cjs',
  external: ['electron', '@nut-tree-fork/nut-js'],
});

await build({
  ...common,
  entryPoints: [join(root, 'src/preload/preload.ts')],
  outfile: join(dist, 'preload.js'),
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
});

const views = ['command', 'overlay', 'settings', 'stream', 'playground'];
await build({
  ...common,
  entryPoints: Object.fromEntries(views.map((v) => [v, join(root, `src/renderer/${v}/${v}.ts`)])),
  outdir: join(dist, 'renderer'),
  platform: 'browser',
  format: 'iife',
});

for (const v of views) {
  for (const f of readdirSync(join(root, `src/renderer/${v}`))) {
    if (f.endsWith('.html') || f.endsWith('.css')) cpSync(join(root, `src/renderer/${v}/${f}`), join(dist, 'renderer', f));
  }
}
cpSync(join(root, 'src/renderer/shared/base.css'), join(dist, 'renderer', 'base.css'));
console.log('Aether built.');
