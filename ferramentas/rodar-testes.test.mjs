import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./rodar-testes.mjs', import.meta.url));

function tmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('rodar-testes: relatório com testes passando -> 0', () => tmp((dir) => {
  const rel = path.join(dir, 'vitest.json');
  const script = `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, JSON.stringify({ numTotalTests: 4, numPassedTests: 4, numFailedTests: 0 }));`;
  const r =spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', script, '--relatorio', rel], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}));

test('rodar-testes: uma falha -> 1', () => tmp((dir) => {
  const rel = path.join(dir, 'vitest.json');
  const script = `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, JSON.stringify({ numTotalTests: 4, numPassedTests: 3, numFailedTests: 1 })); process.exit(1);`;
  const r = spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', script, '--relatorio', rel], { encoding: 'utf8' });
  assert.equal(r.status, 1);
}));

test('rodar-testes: zero testes, relatório ausente ou ilegível -> 2', () => tmp((dir) => {
  const rel = path.join(dir, 'vitest.json');
  // zero testes
  const zero = `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, JSON.stringify({ numTotalTests: 0, numFailedTests: 0 }));`;
  assert.equal(spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', zero, '--relatorio', rel], { encoding: 'utf8' }).status, 2);
  // ausente (mesmo com relatório antigo no disco, deve apagar antes)
  fs.writeFileSync(rel, JSON.stringify({ numTotalTests: 5, numFailedTests: 0 }));
  assert.equal(spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', 'process.exit(0)', '--relatorio', rel], { encoding: 'utf8' }).status, 2);
  // ilegível
  const lixo = `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, '{quebrado');`;
  assert.equal(spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', lixo, '--relatorio', rel], { encoding: 'utf8' }).status, 2);
}));

test('achado 4: testes pulados (pending/todo/skipped) ou numPassedTests 0 nunca dão código 0', () => tmp((dir) => {
  const rel = path.join(dir, 'vitest.json');
  const rodar = (obj) => {
    const script = `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, ${JSON.stringify(JSON.stringify(obj))});`;
    return spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', script, '--relatorio', rel], { encoding: 'utf8' });
  };
  // todos pulados
  let r = rodar({ numTotalTests: 3, numPassedTests: 0, numFailedTests: 0, numPendingTests: 3, numTodoTests: 0 });
  assert.notEqual(r.status, 0, 'todos pulados não pode dar 0');
  // alguns passam, um pending
  r = rodar({ numTotalTests: 3, numPassedTests: 2, numFailedTests: 0, numPendingTests: 1, numTodoTests: 0 });
  assert.equal(r.status, 1, 'numPendingTests > 0 deve falhar com 1');
  // alguns passam, um todo
  r = rodar({ numTotalTests: 3, numPassedTests: 2, numFailedTests: 0, numPendingTests: 0, numTodoTests: 1 });
  assert.equal(r.status, 1, 'numTodoTests > 0 deve falhar com 1');
  // numPassedTests 0 sem pending informado
  r = rodar({ numTotalTests: 3, numPassedTests: 0, numFailedTests: 0 });
  assert.equal(r.status, 2, 'numPassedTests 0 deve dar erro 2');
  // Playwright com skipped > 0
  r = rodar({ stats: { expected: 2, unexpected: 0, flaky: 0, skipped: 1 } });
  assert.equal(r.status, 1, 'Playwright skipped > 0 deve falhar com 1');
}));

test('achado 11: rodar-testes executa comando npm sem EINVAL no Node 24 do Windows', () => tmp((dir) => {
  const rel = path.join(dir, 'vitest.json');
  fs.writeFileSync(path.join(dir, 'gera.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, JSON.stringify({ numTotalTests: 2, numPassedTests: 2, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0 }));`);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'tmp-teste', version: '1.0.0', scripts: { t: 'node gera.mjs' } }));
  const r = spawnSync(process.execPath, [CLI, '--', 'npm', 'run', 't', '--relatorio', rel], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
}));

test('S1: relatório incompleto ou inconsistente nunca dá 0 (código 2)', () => tmp((dir) => {
  const rel = path.join(dir, 'vitest.json');
  const rodar = (obj) => {
    const script = `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, ${JSON.stringify(JSON.stringify(obj))});`;
    return spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', script, '--relatorio', rel], { encoding: 'utf8' });
  };
  // formato simples só com total
  assert.equal(rodar({ total: 1 }).status, 2, '{"total":1} sem passaram');
  // Vitest: 5 testes, só 1 contado
  const r = rodar({ numTotalTests: 5, numPassedTests: 1, numFailedTests: 0, numPendingTests: 0 });
  assert.equal(r.status, 2, 'soma diferente do total');
  assert.match(r.stderr, /inconsistente/);
  // contagens não inteiras
  assert.equal(rodar({ numTotalTests: 2.5, numPassedTests: 2.5, numFailedTests: 0 }).status, 2);
  assert.equal(rodar({ total: 2, passaram: 1.5, falhas: 0, pulados: 0.5 }).status, 2);
  // formato tests: sem passed explícito
  assert.equal(rodar({ tests: 3 }).status, 2);
  // soma maior que o total
  assert.equal(rodar({ numTotalTests: 2, numPassedTests: 2, numFailedTests: 1 }).status, 2);
  // consistentes continuam passando
  assert.equal(rodar({ total: 2, passaram: 2, falhas: 0, pulados: 0 }).status, 0);
  assert.equal(rodar({ numTotalTests: 3, numPassedTests: 3, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0 }).status, 0);
  assert.equal(rodar({ stats: { expected: 2, unexpected: 0, flaky: 0, skipped: 0 } }).status, 0);
  assert.equal(rodar({ stats: { expected: 2.5, unexpected: 0, flaky: 0, skipped: 0 } }).status, 2);
}));
