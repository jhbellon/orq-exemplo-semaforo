import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./prova-rastreados.mjs', import.meta.url));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe', encoding: 'utf8' });

test('prova-rastreados: só .env.example -> 0; .env rastreado -> 1; fora de repo Git -> 2', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-'));
  try {
    assert.equal(spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' }).status, 2);
    git(dir, 'init', '-q'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'user.email', 't@example.com');
    fs.writeFileSync(path.join(dir, '.env.example'), 'A=\n');
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'ok');
    assert.equal(spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' }).status, 0);

    fs.writeFileSync(path.join(dir, '.env'), 'CANARIO=canario-1\n');
    git(dir, 'add', '-f', '.env');
    const r = spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /\.env/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
