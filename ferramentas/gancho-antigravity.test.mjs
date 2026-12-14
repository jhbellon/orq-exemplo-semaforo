import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const GANCHO = fileURLToPath(new URL('./gancho-antigravity.mjs', import.meta.url));
const rodar = (entrada) => spawnSync(process.execPath, [GANCHO], { input: entrada, encoding: 'utf8' });
const json = (name, args, extra = {}) =>
  JSON.stringify({ toolCall: { id: 'toolu_01', name, args }, stepIdx: 1, hookEventName: 'PreToolUse', ...extra });

const esperaDecisao = (r, decisao) => {
  assert.equal(r.status, 0);
  const o = JSON.parse(r.stdout);
  assert.equal(o.decision, decisao);
  assert.ok(o.reason.length > 10);
};

test('read_file de .env: deny', () => {
  esperaDecisao(rodar(json('read_file', { Path: 'C:\\p\\.env' })), 'deny');
});

test('run_command com envio ao remoto (opção global antes): deny', () => {
  const cmd = ['git', '-C', '.', 'push'].join(' ');
  esperaDecisao(rodar(json('run_command', { CommandLine: cmd })), 'deny');
});

test('read_file de README.md: sem saída e código 0', () => {
  const r = rodar(json('read_file', { Path: 'README.md' }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('run_command com node -e: ask', () => {
  esperaDecisao(rodar(json('run_command', { CommandLine: 'node -e "console.log(1)"' })), 'ask');
});

test('texto que não é JSON: deny', () => {
  esperaDecisao(rodar('nao-e-json'), 'deny');
});

test('JSON sem toolCall: deny', () => {
  esperaDecisao(rodar(JSON.stringify({ hookEventName: 'PreToolUse' })), 'deny');
});

test('cwd da entrada: link que aponta para .env é negado', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ga pasta-'));
  try {
    fs.writeFileSync(path.join(dir, '.env'), 'CANARIO=canario-teste-0001');
    try { fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'copia.txt')); }
    catch (e) { t.skip(`Windows não deixou criar o link simbólico: ${e.code}`); return; }
    esperaDecisao(rodar(json('read_file', { Path: 'copia.txt' }, { cwd: dir })), 'deny');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
