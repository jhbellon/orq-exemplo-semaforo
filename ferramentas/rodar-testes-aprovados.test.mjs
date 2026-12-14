import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lerContagemRelatorio } from './rodar-testes.mjs';

const CLI = fileURLToPath(new URL('./rodar-testes.mjs', import.meta.url));

// M5 do lote 4: relatório no formato do Vitest precisa trazer numPassedTests numérico; não se infere.
test('M5: Vitest sem numPassedTests não vira contagem (nem 4 aprovados inferidos)', () => {
  assert.equal(lerContagemRelatorio({ numTotalTests: 4, numFailedTests: 0 }), null);
  assert.equal(lerContagemRelatorio({ numTotalTests: 4, numFailedTests: 1 }), null);
  assert.equal(lerContagemRelatorio({ numTotalTests: 4, numFailedTests: 0, numPassedTests: '4' }), null);
});

test('M5: pelo comando, Vitest sem numPassedTests dá código 2 e cita a contagem de aprovados', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-m5-'));
  try {
    const rel = path.join(dir, 'vitest.json');
    const script = `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(rel)}, JSON.stringify({ numTotalTests: 4, numFailedTests: 0 }));`;
    const r = spawnSync(process.execPath, [CLI, '--', process.execPath, '-e', script, '--relatorio', rel], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /sem contagem de aprovados/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M5: Vitest completo continua lido; os outros formatos não mudam', () => {
  assert.deepEqual(lerContagemRelatorio({ numTotalTests: 4, numPassedTests: 4, numFailedTests: 0 }),
    { total: 4, passaram: 4, falhas: 0, pulados: 0 });
  assert.deepEqual(lerContagemRelatorio({ numTotalTests: 4, numPassedTests: 2, numFailedTests: 1, numPendingTests: 1 }),
    { total: 4, passaram: 2, falhas: 1, pulados: 1 });
  assert.deepEqual(lerContagemRelatorio({ total: 2, passaram: 2, falhas: 0, pulados: 0 }), { total: 2, passaram: 2, falhas: 0, pulados: 0 });
  assert.deepEqual(lerContagemRelatorio({ tests: 3, passed: 3 }), { total: 3, passaram: 3, falhas: 0, pulados: 0 });
  assert.deepEqual(lerContagemRelatorio({ stats: { expected: 2, unexpected: 0, flaky: 0, skipped: 0 } }), { total: 2, passaram: 2, falhas: 0, pulados: 0 });
});
