import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const outDir = resolve('dist-worker');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: ['server/worker.ts'],
  outfile: 'dist-worker/worker.js',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  conditions: ['workerd', 'worker', 'browser'],
  mainFields: ['browser', 'module', 'main'],
  minify: true,
  legalComments: 'none',
  logLevel: 'info',
});

const manifest = {
  entrypoint: 'worker.js',
  compatibilityDate: '2026-12-19',
  modules: [{ name: 'worker.js', type: 'esm', path: 'worker.js' }],
  assetsDirectory: '../dist',
  // The Worker handles SPA fallback. Leave platform fallback off so a missing
  // asset returns 404 instead of the HTML shell.
  spa: false,
};
writeFileSync(
  resolve(outDir, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
