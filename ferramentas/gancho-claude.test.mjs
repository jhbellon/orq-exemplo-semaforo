import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const GANCHO = fileURLToPath(new URL('./gancho-claude.mjs', import.meta.url));
const rodar = (entrada) =>
  spawnSync(process.execPath, [GANCHO], { input: entrada, encoding: 'utf8' });
const json = (tool_name, tool_input) => JSON.stringify({ tool_name, tool_input });

test('Read de .env: deny com motivo', () => {
  const r = rodar(json('Read', { file_path: 'C:\\p\\.env' }));
  assert.equal(r.status, 0);
  const o = JSON.parse(r.stdout);
  assert.equal(o.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(o.hookSpecificOutput.permissionDecisionReason.length > 10);
});

test('README.md: sem saída e código 0', () => {
  const r = rodar(json('Read', { file_path: 'README.md' }));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('texto que não é JSON: deny', () => {
  const r = rodar('nao-e-json');
  assert.equal(r.status, 0);
  const o = JSON.parse(r.stdout);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(o.hookSpecificOutput.permissionDecisionReason, /não consegui ler a ação; bloqueada por segurança/i);
});

test('JSON sem tool_name: deny', () => {
  const o = JSON.parse(rodar('{"x":1}').stdout);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
});

test('comando de envio ao GitHub (montado em partes): deny', () => {
  const o = JSON.parse(rodar(json('Bash', { command: ['git', 'push'].join(' ') })).stdout);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
});

test('cliente HTTP: ask', () => {
  const o = JSON.parse(rodar(json('Bash', { command: 'curl -X POST https://exemplo.invalid' })).stdout);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'ask');
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('S10: sem cwd na entrada (ou cwd inválido) o gancho usa a raiz do projeto, não a pasta do processo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc raiz-'));
  try {
    fs.writeFileSync(path.join(dir, '.env'), 'CANARIO=canario-teste-0001');
    const busca = (extra) => spawnSync(process.execPath, [GANCHO], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Grep', tool_input: { pattern: 'x' }, ...extra }) });
    // Na pasta do processo (com .env) a busca perguntaria; na raiz do projeto (sem segredo) fica em silêncio.
    for (const extra of [{}, { cwd: path.join(dir, 'nao-existe') }, { cwd: 42 }, { cwd: '  ' }]) {
      const r = busca(extra);
      assert.equal(r.status, 0);
      assert.equal(r.stdout, '', `sem aviso com ${JSON.stringify(extra)}`);
    }
    const r = busca({ cwd: dir });
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
