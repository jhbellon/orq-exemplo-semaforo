import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { avaliarAuditoria } from './prova-auditoria.mjs';

const CLI = fileURLToPath(new URL('./prova-auditoria.mjs', import.meta.url));

test('avaliarAuditoria: sem vulnerabilidades altas/críticas com contagem -> 0', () => {
  const r = avaliarAuditoria(JSON.stringify({ metadata: { vulnerabilities: { info: 0, low: 1, moderate: 0, high: 0, critical: 0 }, dependencies: { total: 42 } } }), 0);
  assert.equal(r.codigo, 0);
});

test('avaliarAuditoria: achado alto ou crítico -> 1', () => {
  const r1 = avaliarAuditoria(JSON.stringify({ metadata: { vulnerabilities: { high: 1, critical: 0 }, dependencies: { total: 42 } } }), 1);
  assert.equal(r1.codigo, 1);
  const r2 = avaliarAuditoria(JSON.stringify({ metadata: { vulnerabilities: { high: 0, critical: 2 }, dependencies: { total: 42 } } }), 1);
  assert.equal(r2.codigo, 1);
});

test('avaliarAuditoria: sem contagem, erro de rede/offline ou saída inválida -> 2', () => {
  assert.equal(avaliarAuditoria(JSON.stringify({ metadata: { vulnerabilities: { high: 0, critical: 0 } } }), 0).codigo, 2);
  assert.equal(avaliarAuditoria(JSON.stringify({ error: { code: 'ENOTFOUND', summary: 'sem rede' } }), 1).codigo, 2);
  assert.equal(avaliarAuditoria('nao-e-json', 0).codigo, 2);
  assert.equal(avaliarAuditoria('', 0).codigo, 2);
});

test('achado 11: CLI do prova-auditoria chama npm via npm-cli.js sem EINVAL', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aud-'));
  try {
    const r = spawnSync(process.execPath, [CLI], { cwd: dir, encoding: 'utf8' });
    assert.doesNotMatch(`${r.stdout}\n${r.stderr}`, /EINVAL/i, `não pode dar EINVAL: ${r.stderr}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
