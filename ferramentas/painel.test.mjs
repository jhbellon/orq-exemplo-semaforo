import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { montarPainel } from './painel.mjs';

const CLI = fileURLToPath(new URL('./painel.mjs', import.meta.url));
const res = (id, cor, frase = 'ok') => ({ id, titulo: id, perfil: 'local', cor, frase });
const ctx = (extra = {}) => ({ commit: 'abc1234', data: '2026-12-12', noCi: false, ...extra });

test('montarPainel: 4 cores gerais fora do CI e aviso do tema semaforo', () => {
  const v = montarPainel([res('a', 'verde')], ctx());
  assert.equal(v.geral, 'verde');
  assert.match(v.texto.split('\n')[0], /Verde/i);

  const vp = montarPainel([res('a', 'verde'), res('b', 'pendente', 'roda no GitHub'), res('c', 'pendente', 'roda no GitHub')], ctx());
  assert.equal(vp.geral, 'verde-parcial');
  assert.match(vp.texto.split('\n')[0], /Verde no PC; faltam 2 provas do GitHub/);

  const am = montarPainel([res('a', 'verde'), res('b', 'amarelo', 'duplicacao')], ctx());
  assert.equal(am.geral, 'amarelo');

  const vm = montarPainel([res('a', 'verde'), res('b', 'vermelho', 'falhou')], ctx());
  assert.equal(vm.geral, 'vermelho');

  const bl = montarPainel([res('a', 'bloqueada', 'dep falhou')], ctx());
  assert.equal(bl.geral, 'vermelho');

  const ts = montarPainel([res('a', 'verde')], ctx({ temas: ['semaforo'] }));
  assert.match(ts.texto, /esta mudança altera as provas; revisão de outra empresa obrigatória/);
});

test('montarPainel: pendente vira vermelho no CI', () => {
  const r = montarPainel([res('a', 'verde'), res('b', 'pendente', 'roda no GitHub')], ctx({ noCi: true }));
  assert.equal(r.geral, 'vermelho');
  assert.match(r.texto, /não rodou no GitHub/i);
});

test('achado 9: lista vazia ou cor desconhecida no painel vira vermelho', () => {
  assert.equal(montarPainel([], ctx()).geral, 'vermelho', 'lista vazia deve ser vermelho');
  assert.equal(montarPainel([res('a', 'roxo', 'estranho')], ctx()).geral, 'vermelho', 'cor desconhecida deve ser vermelho');
  assert.equal(montarPainel([res('a', 'verde'), res('b', 'ok', 'invalida')], ctx({ noCi: true })).geral, 'vermelho', 'cor fora das 5 conhecidas deve ser vermelho');
});

test('CLI: junta resultados de perfis, grava PAINEL.md/PAINEL.json e reprova painel misturado', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-'));
  try {
    const f1 = path.join(dir, 'resultados-app.json');
    const f2 = path.join(dir, 'resultados-banco.json');
    const summary = path.join(dir, 'summary.md');
    fs.writeFileSync(f1, JSON.stringify({
      perfil: 'ci-app', commit: 'aaa111', data: '2026-12-12',
      resultados: [res('a', 'verde'), res('b', 'pendente', 'roda no GitHub')],
    }));
    fs.writeFileSync(f2, JSON.stringify({
      perfil: 'ci-banco', commit: 'aaa111', data: '2026-12-12',
      resultados: [res('a', 'pendente', 'roda no GitHub'), res('b', 'verde')],
    }));
    let r = spawnSync(process.execPath, [CLI, f1, f2, '--commit', 'aaa111', '--ci'], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary },
    });
    assert.equal(r.status, 0, r.stderr);
    const pJson = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(pJson.geral, 'verde');
    assert.equal(pJson.commit, 'aaa111');
    assert.ok(fs.existsSync(path.join(dir, 'docs', 'projeto', 'PAINEL.md')));
    assert.match(fs.readFileSync(summary, 'utf8'), /Verde/);

    // painel misturado (commits diferentes) -> vermelho e exit 1
    fs.writeFileSync(f2, JSON.stringify({
      perfil: 'ci-banco', commit: 'bbb222', data: '2026-12-12',
      resultados: [res('b', 'verde')],
    }));
    r = spawnSync(process.execPath, [CLI, f1, f2, '--commit', 'aaa111', '--ci'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1);
    const mist = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(mist.geral, 'vermelho');
    assert.match(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.md'), 'utf8'), /painel misturado/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI: --fatia --ci, --commit sem valor e --dir --ci saem com código 2', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-args-'));
  try {
    const f1 = path.join(dir, 'resultados-app.json');
    fs.writeFileSync(f1, JSON.stringify({
      perfil: 'ci-app', commit: 'aaa111', data: '2026-12-13',
      resultados: [res('a', 'verde'), res('b', 'pendente', 'roda no GitHub')],
    }));
    const casos = [
      ['--fatia --ci', [f1, '--commit', 'aaa111', '--fatia', '--ci']],
      ['--commit sem valor', [f1, '--commit']],
      ['--dir --ci', [f1, '--commit', 'aaa111', '--dir', '--ci']],
    ];
    for (const [nome, args] of casos) {
      const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
      assert.equal(r.status, 2, `${nome} deveria sair com 2 (saiu com ${r.status})`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('S3: resultados.json com só 1 prova verde (e semaforo.config.json com mais provas) não gera geral verde', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-s3-'));
  try {
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify({
      provas: [
        { id: 'a', titulo: 'a', perfil: 'local', seFalhar: 'vermelho' },
        { id: 'b', titulo: 'b', perfil: 'local', seFalhar: 'vermelho' },
        { id: 'c', titulo: 'c', perfil: 'ci-banco', seFalhar: 'vermelho' },
      ],
    }));
    const f1 = path.join(dir, 'resultados.json');
    fs.writeFileSync(f1, JSON.stringify({ resultados: [res('a', 'verde')] }));
    let r = spawnSync(process.execPath, [CLI, f1, '--commit', 'aaa111'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    let p = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.notEqual(p.geral, 'verde');
    assert.equal(p.geral, 'verde-parcial');
    assert.equal(p.resultados.length, 3);
    // no CI, prova ausente vira vermelho
    r = spawnSync(process.execPath, [CLI, f1, '--commit', 'aaa111', '--ci'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1);
    p = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(p.geral, 'vermelho');
    // todas presentes e verdes continua verde
    fs.writeFileSync(f1, JSON.stringify({ resultados: [res('a', 'verde'), res('b', 'verde'), res('c', 'verde')] }));
    r = spawnSync(process.execPath, [CLI, f1, '--commit', 'aaa111', '--ci'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    p = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(p.geral, 'verde');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('S4: o painel também esconde valor de variável secreta e canario- vindos de um resultados.json antigo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-s4-'));
  try {
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify({
      variaveisSecretas: ['VAR_SECRETA_INVENTADA'],
      provas: [{ id: 'a', titulo: 'a', perfil: 'local', seFalhar: 'vermelho' }],
    }));
    const f1 = path.join(dir, 'resultados.json');
    fs.writeFileSync(f1, JSON.stringify({ commit: 'aaa111', resultados: [res('a', 'vermelho', 'Error: valor-inventado-7788 e canario-xyz')] }));
    const r = spawnSync(process.execPath, [CLI, f1, '--commit', 'aaa111'], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, VAR_SECRETA_INVENTADA: ['valor', 'inventado', '7788'].join('-') },
    });
    assert.equal(r.status, 1);
    const tudo = r.stdout + r.stderr
      + fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8')
      + fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.md'), 'utf8');
    assert.doesNotMatch(tudo, /valor-inventado-7788|canario-xyz/);
    assert.match(tudo, /\*\*\*/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
