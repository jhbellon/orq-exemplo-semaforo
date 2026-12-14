import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./prova-porteiro.mjs', import.meta.url));
const KIT = fileURLToPath(new URL('..', import.meta.url));

test('prova-porteiro: passa no próprio kit-projeto-saas', () => {
  const r = spawnSync(process.execPath, [CLI, KIT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('prova-porteiro: falha (1) se faltar o gancho do Antigravity ou se o gancho não negar .env', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-'));
  try {
    fs.cpSync(path.join(KIT, '.claude'), path.join(dir, '.claude'), { recursive: true });
    fs.cpSync(path.join(KIT, '.agents'), path.join(dir, '.agents'), { recursive: true });
    fs.cpSync(path.join(KIT, 'ferramentas'), path.join(dir, 'ferramentas'), { recursive: true });
    assert.equal(spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' }).status, 0);

    // gancho do Antigravity renomeado -> 1
    fs.renameSync(path.join(dir, 'ferramentas', 'gancho-antigravity.mjs'), path.join(dir, 'ferramentas', 'gancho-antigravity.off'));
    let r = spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /Antigravity não existe/);

    // gancho do Antigravity que libera tudo -> 1
    fs.writeFileSync(path.join(dir, 'ferramentas', 'gancho-antigravity.mjs'), 'process.exitCode = 0;\n');
    r = spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /Antigravity não negou/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
