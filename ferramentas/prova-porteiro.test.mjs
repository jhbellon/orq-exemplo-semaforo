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

test('S8: matcher do .claude/settings.json que não cobre todas as ferramentas do plano reprova (1)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-matcher-'));
  try {
    fs.cpSync(path.join(KIT, '.claude'), path.join(dir, '.claude'), { recursive: true });
    fs.cpSync(path.join(KIT, '.agents'), path.join(dir, '.agents'), { recursive: true });
    fs.cpSync(path.join(KIT, 'ferramentas'), path.join(dir, 'ferramentas'), { recursive: true });
    const arq = path.join(dir, '.claude', 'settings.json');
    const original = fs.readFileSync(arq, 'utf8');
    const trocar = (matcher) => {
      const cfg = JSON.parse(original);
      if (matcher === undefined) delete cfg.hooks.PreToolUse[0].matcher; else cfg.hooks.PreToolUse[0].matcher = matcher;
      fs.writeFileSync(arq, JSON.stringify(cfg, null, 2));
      return spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' });
    };
    assert.equal(trocar('Read|Edit|Write|Grep|Glob|Bash|PowerShell').status, 0);
    // só "Read"
    let r = trocar('Read');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /matcher/);
    // faltando uma de cada vez
    for (const falta of ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash', 'PowerShell']) {
      const m = ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash', 'PowerShell'].filter((x) => x !== falta).join('|');
      r = trocar(m);
      assert.equal(r.status, 1, `sem ${falta}`);
      assert.match(r.stdout, new RegExp(falta));
    }
    // nome parecido não vale; matcher ausente casa tudo no Claude Code
    assert.equal(trocar(undefined).status, 0);
    assert.equal(trocar('Read|Edit|Write|Grep|Glob|BashFalso|PowerShell').status, 1);
    // "*" e ".*" cobrem tudo
    assert.equal(trocar('*').status, 0);
    // ordem diferente continua valendo
    assert.equal(trocar('PowerShell|Bash|Glob|Grep|Write|Edit|Read').status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
