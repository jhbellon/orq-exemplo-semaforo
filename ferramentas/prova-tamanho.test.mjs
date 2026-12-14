import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./prova-tamanho.mjs', import.meta.url));
const rodar = (dir) => spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' });

function tmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-'));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('prova-tamanho: 300 linhas -> 0; 301 linhas em app/x.ts -> 1; pasta pulada (node_modules) ignorada', () => tmp((dir) => {
  const grava = (rel, n) => {
    const p = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, Array.from({ length: n }, (_, i) => `const a${i} = ${i};`).join('\n'));
  };
  grava('app/x.ts', 300);
  grava('node_modules/lib/grande.js', 500);
  assert.equal(rodar(dir).status, 0);
  grava('app/x.ts', 301);
  const r = rodar(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /app[\\/]x\.ts/);
}));

test('prova-tamanho: pasta inexistente -> 2', () => {
  assert.equal(rodar(path.join(os.tmpdir(), 'nao-existe-pt-999')).status, 2);
});
