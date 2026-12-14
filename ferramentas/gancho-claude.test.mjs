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
