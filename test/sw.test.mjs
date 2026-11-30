import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { shellFiles, shellHash, currentStamp } from '../tools/stamp-sw.mjs';

test('sw.js lists only existing files', () => {
  for (const f of shellFiles()) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
});

test('sw.js CACHE matches the app code (run: node tools/stamp-sw.mjs)', () => {
  assert.equal(currentStamp(), shellHash());
});

// Every module the app loads (followed from app.js) must be cached for offline use and preloaded.
function appModules() {
  const seen = new Set();
  const queue = ['app.js'];
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/^import [^;]*? from '([^']+)'/gm)) {
      queue.push(new URL(m[1], `file:///root/${f}`).pathname.slice('/root/'.length));
    }
  }
  return [...seen];
}

test('every module the app imports is in sw.js SHELL and preloaded in index.html', () => {
  const shell = shellFiles();
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const f of appModules()) {
    assert.ok(shell.includes(f), `${f} missing from SHELL in sw.js`);
    if (f !== 'app.js') assert.ok(html.includes(`<link rel="modulepreload" href="${f}">`), `${f} not preloaded in index.html`);
  }
});
