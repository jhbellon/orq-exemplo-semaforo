import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rodarProvas } from './semaforo.mjs';

const CLI = fileURLToPath(new URL('./semaforo.mjs', import.meta.url));

test('rodarProvas cobre as 5 cores (verde, amarelo, vermelho, bloqueada, pendente), perfil e dependeDe', () => {
  const provas = [
    { id: 'ok', titulo: 'Ok', comando: ['cmd-ok'], seFalhar: 'vermelho', perfil: 'local' },
    { id: 'aviso', titulo: 'Aviso', comando: ['cmd-aviso'], seFalhar: 'amarelo', perfil: 'local' },
    { id: 'quebra', titulo: 'Quebra', comando: ['cmd-quebra'], seFalhar: 'vermelho', perfil: 'local' },
    { id: 'erro2', titulo: 'Erro 2', comando: ['cmd-erro2'], seFalhar: 'amarelo', perfil: 'local' },
    { id: 'dep-ok', titulo: 'Dep ok', comando: ['cmd-dep-ok'], seFalhar: 'vermelho', perfil: 'local', dependeDe: ['ok'] },
    { id: 'dep-falha', titulo: 'Dep falha', comando: ['cmd-dep-falha'], seFalhar: 'vermelho', perfil: 'local', dependeDe: ['quebra'] },
    { id: 'ci', titulo: 'Só CI', comando: ['cmd-ci'], seFalhar: 'vermelho', perfil: 'ci-banco' },
  ];
  const chamados = [];
  const executar = (cmd) => {
    chamados.push(cmd[0]);
    if (cmd[0] === 'cmd-ok' || cmd[0] === 'cmd-dep-ok') return { codigo: 0 };
    if (cmd[0] === 'cmd-aviso') return { codigo: 1, saida: 'duplicação acima do limite' };
    if (cmd[0] === 'cmd-quebra') return { codigo: 1, saida: 'falhou' };
    if (cmd[0] === 'cmd-erro2') return { codigo: 2, saida: 'sem rede' };
    return { codigo: 0 };
  };
  const res = rodarProvas(provas, { perfil: 'local', executar });
  const por = Object.fromEntries(res.map((r) => [r.id, r]));
  assert.equal(por.ok.cor, 'verde');
  assert.equal(por.aviso.cor, 'amarelo');
  assert.equal(por.quebra.cor, 'vermelho');
  assert.equal(por.erro2.cor, 'vermelho');
  assert.match(por.erro2.frase, /não consegui rodar/);
  assert.equal(por['dep-ok'].cor, 'verde');
  assert.equal(por['dep-falha'].cor, 'bloqueada');
  assert.match(por['dep-falha'].frase, /não rodou porque quebra falhou/);
  assert.equal(por.ci.cor, 'pendente');
  assert.match(por.ci.frase, /GitHub/);
  assert.ok(!chamados.includes('cmd-dep-falha'));
  assert.ok(!chamados.includes('cmd-ci'));
});

test('rodarProvas: perfil ci-app roda provas local e ci-app; codigo null ou erro vira vermelho', () => {
  const provas = [
    { id: 'l', titulo: 'Local', comando: ['a'], seFalhar: 'vermelho', perfil: 'local' },
    { id: 'a', titulo: 'App', comando: ['b'], seFalhar: 'vermelho', perfil: 'ci-app' },
    { id: 'b', titulo: 'Banco', comando: ['c'], seFalhar: 'vermelho', perfil: 'ci-banco' },
  ];
  const res = rodarProvas(provas, {
    perfil: 'ci-app',
    executar: (cmd) => (cmd[0] === 'b' ? { codigo: null, erro: 'ENOENT' } : { codigo: 0 }),
  });
  const por = Object.fromEntries(res.map((r) => [r.id, r]));
  assert.equal(por.l.cor, 'verde');
  assert.equal(por.a.cor, 'vermelho');
  assert.match(por.a.frase, /não consegui rodar.*ENOENT/);
  assert.equal(por.b.cor, 'pendente');
});

test('CLI: grava o arquivo de saída também quando dá vermelho e sai com 1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-'));
  try {
    const cfg = path.join(dir, 'semaforo.config.json');
    const saida = path.join(dir, 'resultados-local.json');
    fs.writeFileSync(cfg, JSON.stringify({
      variaveisSecretas: [],
      provas: [
        { id: 'p1', titulo: 'Passa', comando: [process.execPath, '-e', 'process.exit(0)'], seFalhar: 'vermelho', perfil: 'local' },
        { id: 'p2', titulo: 'Falha', comando: [process.execPath, '-e', 'console.log("quebrou"); process.exit(1)'], seFalhar: 'vermelho', perfil: 'local' },
      ],
    }));
    const r = spawnSync(process.execPath, [CLI, '--perfil', 'local', '--saida', saida, '--config', cfg], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.ok(fs.existsSync(saida));
    const json = JSON.parse(fs.readFileSync(saida, 'utf8'));
    assert.equal(json.perfil, 'local');
    assert.equal(json.resultados.find((x) => x.id === 'p1').cor, 'verde');
    assert.equal(json.resultados.find((x) => x.id === 'p2').cor, 'vermelho');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('achado 9: config sem provas ou lista vazia falha (nunca sai com 0)', () => {
  assert.throws(() => rodarProvas([], { perfil: 'local', executar: () => ({ codigo: 0 }) }), /sem provas/i);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-vazio-'));
  try {
    const cfg = path.join(dir, 'semaforo.config.json');
    const saida = path.join(dir, 'resultados.json');
    fs.writeFileSync(cfg, JSON.stringify({ variaveisSecretas: [] }));
    const r = spawnSync(process.execPath, [CLI, '--perfil', 'local', '--saida', saida, '--config', cfg], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(r.status, 0, 'config sem provas não pode sair com 0');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('achado 11: semaforo executa comando npm sem EINVAL no Node 24 do Windows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-npm-'));
  try {
    const cfg = path.join(dir, 'semaforo.config.json');
    const saida = path.join(dir, 'resultados.json');
    fs.writeFileSync(cfg, JSON.stringify({
      variaveisSecretas: [],
      provas: [{ id: 'npm-v', titulo: 'Versão npm', comando: ['npm', '--version'], seFalhar: 'vermelho', perfil: 'local' }],
    }));
    const r = spawnSync(process.execPath, [CLI, '--perfil', 'local', '--saida', saida, '--config', cfg], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const json = JSON.parse(fs.readFileSync(saida, 'utf8'));
    assert.equal(json.resultados[0].cor, 'verde', json.resultados[0].frase);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a frase de uma prova vermelha é a linha de erro quando um aviso vem antes; sem linha de erro, é a primeira linha', () => {
  const prova = (id) => ({ id, titulo: id, comando: [id], seFalhar: 'vermelho', perfil: 'local' });
  const saidas = {
    aviso: 'WARN: campo antigo\nResetting local database...\nApplying migration 1.sql...\nERROR: syntax error at or near "tabela" (SQLSTATE 42601)\nAt statement: 0',
    erroPrimeiro: 'Error: não achei o arquivo\nERROR: outra coisa',
    semErro: 'N testes falharam de M\nmais detalhe',
    palavraSolta: 'terror de verdade\nlinha 2',
  };
  const executar = (cmd) => ({ codigo: 1, saida: saidas[cmd[0]] });
  const r = rodarProvas(Object.keys(saidas).map(prova), { perfil: 'local', executar });
  const por = Object.fromEntries(r.map((x) => [x.id, x.frase]));
  assert.equal(por.aviso, 'ERROR: syntax error at or near "tabela" (SQLSTATE 42601)');
  assert.equal(por.erroPrimeiro, 'Error: não achei o arquivo');
  assert.equal(por.semErro, 'N testes falharam de M');
  assert.equal(por.palavraSolta, 'terror de verdade');
});

test('S4: valor de variável secreta do ambiente e palavras canario- viram *** na frase (rodarProvas e CLI)', () => {
  const SEGREDO = 'valor-inventado-7788';
  const prova = { id: 'p', titulo: 'p', comando: ['x'], seFalhar: 'vermelho', perfil: 'local' };
  const executar = () => ({ codigo: 1, saida: `ERROR: falha ao conectar com ${SEGREDO} e canario-abc123 e curto abc` });
  const r = rodarProvas([prova], {
    perfil: 'local', executar,
    variaveisSecretas: ['VAR_SECRETA_INVENTADA', 'VAR_CURTA_INVENTADA', 'VAR_AUSENTE_INVENTADA'],
    env: { VAR_SECRETA_INVENTADA: SEGREDO, VAR_CURTA_INVENTADA: 'abc' },
  });
  assert.doesNotMatch(r[0].frase, /valor-inventado-7788/);
  assert.doesNotMatch(r[0].frase, /canario-abc123/);
  assert.match(r[0].frase, /\*\*\*/);
  assert.match(r[0].frase, /curto abc/, 'valor com menos de 6 caracteres não é trocado');

  // também na frase de "não consegui rodar"
  const r2 = rodarProvas([prova], {
    perfil: 'local', executar: () => ({ codigo: 2, saida: `canario-zzz9 ${SEGREDO}` }),
    variaveisSecretas: ['VAR_SECRETA_INVENTADA'], env: { VAR_SECRETA_INVENTADA: SEGREDO },
  });
  assert.doesNotMatch(r2[0].frase, /canario-zzz9|valor-inventado-7788/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-s4-'));
  try {
    const cfg = path.join(dir, 'semaforo.config.json');
    const saida = path.join(dir, 'resultados.json');
    fs.writeFileSync(cfg, JSON.stringify({
      variaveisSecretas: ['VAR_SECRETA_INVENTADA'],
      provas: [{ id: 'p1', titulo: 'Falha', comando: [process.execPath, '-e', 'console.error("Error: usei " + process.env.VAR_SECRETA_INVENTADA + " canario-qwe"); process.exit(1)'], seFalhar: 'vermelho', perfil: 'local' }],
    }));
    const env = { ...process.env, VAR_SECRETA_INVENTADA: SEGREDO };
    const rr = spawnSync(process.execPath, [CLI, '--perfil', 'local', '--saida', saida, '--config', cfg], { cwd: dir, encoding: 'utf8', env });
    assert.equal(rr.status, 1);
    const texto = fs.readFileSync(saida, 'utf8');
    assert.doesNotMatch(texto, /valor-inventado-7788|canario-qwe/);
    assert.match(JSON.parse(texto).resultados[0].frase, /\*\*\*/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
