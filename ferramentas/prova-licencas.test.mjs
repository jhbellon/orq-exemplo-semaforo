import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./prova-licencas.mjs', import.meta.url));
const rodar = (arq) => spawnSync(process.execPath, [CLI, arq], { encoding: 'utf8' });

function tmp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-'));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('prova-licencas: MIT no npmjs -> 0; AGPL/GPL/LGPL/SSPL -> 1; sem licença -> 1 ("confira à mão"); outro registro -> 1', () => tmp((dir) => {
  const lock = path.join(dir, 'package-lock.json');
  const gravar = (pkgs) => fs.writeFileSync(lock, JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, ...pkgs } }));

  gravar({ 'node_modules/ms': { license: 'MIT', resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz' } });
  assert.equal(rodar(lock).status, 0);

  for (const lic of ['AGPL-3.0', 'GPL-3.0-only', 'LGPL-2.1', 'SSPL-1.0']) {
    gravar({ 'node_modules/ruim': { license: lic, resolved: 'https://registry.npmjs.org/ruim/-/ruim-1.0.0.tgz' } });
    assert.equal(rodar(lock).status, 1, lic);
  }

  gravar({ 'node_modules/sem': { resolved: 'https://registry.npmjs.org/sem/-/sem-1.0.0.tgz' } });
  const rSem = rodar(lock);
  assert.equal(rSem.status, 1);
  assert.match(rSem.stdout + rSem.stderr, /confira à mão/);

  gravar({ 'node_modules/ext': { license: 'MIT', resolved: 'https://outro.example.com/ext.tgz' } });
  assert.equal(rodar(lock).status, 1);
}));

test('prova-licencas: LGPL só passa nos pacotes @img/sharp-* do Next (exceção do dono, 14/12/2026)', () => tmp((dir) => {
  const lock = path.join(dir, 'package-lock.json');
  const reg = (n) => `https://registry.npmjs.org/${n}/-/x-1.0.0.tgz`;
  const gravar = (pkgs) => fs.writeFileSync(lock, JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, ...pkgs } }));
  const ok = [
    ['node_modules/@img/sharp-libvips-linux-x64', 'LGPL-3.0-or-later'],
    ['node_modules/@img/sharp-wasm32', 'Apache-2.0 AND LGPL-3.0-or-later AND MIT'],
    ['node_modules/@img/sharp-win32-x64', 'Apache-2.0 AND LGPL-3.0-or-later'],
  ];
  for (const [nome, licenca] of ok) {
    gravar({ [nome]: { license: licenca, resolved: reg(nome) } });
    assert.equal(rodar(lock).status, 0, nome);
  }
  const ruins = [
    ['node_modules/@img/outro-pacote', 'LGPL-3.0-or-later'],
    ['node_modules/sharp-falso', 'LGPL-3.0-or-later'],
    ['node_modules/@evil/sharp-x', 'LGPL-3.0-or-later'],
    ['node_modules/foo/node_modules/@img/sharp-x', 'LGPL-3.0-or-later'],
    ['node_modules/@img/sharp-x/node_modules/foo', 'LGPL-3.0-or-later'],
    ['node_modules/@img/sharp-x', 'GPL-3.0-only'],
    ['node_modules/@img/sharp-x', 'AGPL-3.0'],
    ['node_modules/@img/sharp-x', 'LGPL-2.1'],
    ['node_modules/@img/sharp-x', 'MIT AND GPL-3.0'],
  ];
  for (const [nome, licenca] of ruins) {
    gravar({ [nome]: { license: licenca, resolved: reg(nome) } });
    assert.equal(rodar(lock).status, 1, `${nome} ${licenca}`);
  }
  gravar({ 'node_modules/@img/sharp-x': { license: 'LGPL-3.0-or-later', resolved: 'https://outro.example.com/x.tgz' } });
  assert.equal(rodar(lock).status, 1, 'registro fora do npmjs continua proibido');
}));

test('prova-licencas: arquivo ausente ou quebrado -> 2', () => tmp((dir) => {
  assert.equal(rodar(path.join(dir, 'nao-existe.json')).status, 2);
  const q = path.join(dir, 'q.json');
  fs.writeFileSync(q, '{ quebrado');
  assert.equal(rodar(q).status, 2);
}));

test('S6: AGPLv3, GPLv2, GPL v3 e LGPLv2.1 são reprovadas; licenças boas seguem passando', () => tmp((dir) => {
  const lock = path.join(dir, 'package-lock.json');
  const reg = 'https://registry.npmjs.org/x/-/x-1.0.0.tgz';
  const gravar = (nome, licenca) => fs.writeFileSync(lock, JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, [nome]: { license: licenca, resolved: reg } } }));
  for (const lic of ['AGPLv3', 'GPLv2', 'GPL v3', 'LGPLv2.1', 'LGPL v2.1', 'GPLv3+', 'SSPLv1']) {
    gravar('node_modules/ruim', lic);
    assert.equal(rodar(lock).status, 1, lic);
  }
  for (const lic of ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'ISC', '0BSD', 'BlueOak-1.0.0']) {
    gravar('node_modules/bom', lic);
    assert.equal(rodar(lock).status, 0, lic);
  }
  // exceção do dono preservada
  gravar('node_modules/@img/sharp-libvips-linux-x64', 'LGPL-3.0-or-later');
  assert.equal(rodar(lock).status, 0);
  gravar('node_modules/@img/sharp-x', 'AGPLv3');
  assert.equal(rodar(lock).status, 1);
}));

test('S6: comportamento atual com OR/AND é preservado (qualquer menção proibida no formato conhecido reprova)', () => tmp((dir) => {
  const lock = path.join(dir, 'package-lock.json');
  const reg = 'https://registry.npmjs.org/x/-/x-1.0.0.tgz';
  const gravar = (licenca) => fs.writeFileSync(lock, JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, 'node_modules/x': { license: licenca, resolved: reg } } }));
  for (const lic of ['(MIT OR GPL-3.0)', 'MIT AND GPL-3.0', 'Apache-2.0 AND LGPL-3.0-or-later']) {
    gravar(lic);
    assert.equal(rodar(lock).status, 1, lic);
  }
  gravar('(MIT OR Apache-2.0)');
  assert.equal(rodar(lock).status, 0);
  // lacuna conhecida e preservada de propósito: sigla pura seguida de espaço/parêntese (ex.: "(AGPL OR MIT)") não é pega.
  gravar('(AGPL OR MIT)');
  assert.equal(rodar(lock).status, 0);
}));
