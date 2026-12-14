import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { textoDasFalhas, lerDetalhes, falhasDosTestes, lerFalhas } from './detalhes-provas.mjs';
import { conferirArmadilha } from './conferir-armadilhas.mjs';

const vitest = {
  numTotalTests: 3,
  testResults: [{
    name: 'tests/isolamento/isolamento.test.ts',
    status: 'failed',
    assertionResults: [
      { fullName: 'isolamento a descoberta pelo catálogo', title: 'a descoberta', status: 'failed', failureMessages: ['AssertionError: O catálogo tem problemas:\n- Tabela public.notas está sem RLS ligada.'] },
      { fullName: 'isolamento outro teste', title: 'outro', status: 'passed', failureMessages: [] },
    ],
  }],
};
const playwright = {
  suites: [{ title: 'tela.spec.ts', specs: [], suites: [{ title: 'tela de pedidos', specs: [
    { title: 'sem Supabase configurado', ok: false, tests: [{ results: [{ status: 'failed', error: { message: '\u001b[31mexpect(received).not.toContain(expected)\u001b[39m\ncanario-ci-abc' }, errors: [] }] }] },
    { title: 'passou', ok: true, tests: [{ results: [{ status: 'passed' }] }] },
  ] }] }],
};

test('textoDasFalhas: pega título e mensagem só dos testes que falharam (Vitest)', () => {
  const t = textoDasFalhas(vitest);
  assert.match(t, /a descoberta pelo catálogo/);
  assert.match(t, /Tabela public\.notas está sem RLS ligada/);
  assert.doesNotMatch(t, /outro teste/);
});

test('textoDasFalhas: pega os testes que falharam no Playwright e tira as cores do terminal', () => {
  const t = textoDasFalhas(playwright);
  assert.match(t, /sem Supabase configurado/);
  assert.match(t, /canario-ci-abc/);
  assert.doesNotMatch(t, /\u001b/);
  assert.doesNotMatch(t, /passou/);
});

test('textoDasFalhas: relatório sem falhas ou de formato desconhecido devolve texto vazio', () => {
  assert.equal(textoDasFalhas({ numTotalTests: 1, testResults: [{ status: 'passed', assertionResults: [{ status: 'passed', title: 'x', failureMessages: [] }] }] }), '');
  assert.equal(textoDasFalhas(null), '');
  assert.equal(textoDasFalhas({ qualquer: 1 }), '');
});

test('lerDetalhes: acha o relatório de cada prova pelo --relatorio do comando e ignora arquivo ausente ou torto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'detalhes-'));
  try {
    fs.writeFileSync(path.join(dir, 'relatorio-isolamento.json'), JSON.stringify(vitest));
    fs.writeFileSync(path.join(dir, 'relatorio-torto.json'), '{ quebrado');
    const provas = [
      { id: 'isolamento', comando: ['node', 'x.mjs', '--', 'vitest', '--relatorio', 'relatorio-isolamento.json'] },
      { id: 'testes', comando: ['node', 'x.mjs', '--relatorio', 'relatorio-vitest.json'] },
      { id: 'torta', comando: ['--relatorio', 'relatorio-torto.json'] },
      { id: 'estilo', comando: ['eslint', '.'] },
    ];
    const d = lerDetalhes({ raiz: dir, provas });
    assert.match(d.isolamento, /sem RLS ligada/);
    assert.equal(d.testes, undefined);
    assert.equal(d.torta, undefined);
    assert.equal(d.estilo, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('conferir: a frase esperada pode vir do relatório de testes quando a frase do semáforo só conta falhas', () => {
  const entrada = { patch: '02-x.patch', perfil: 'ci-banco', prova: 'isolamento', frase: 'sem RLS ligada' };
  const resultados = [{ id: 'isolamento', cor: 'vermelho', frase: '1 teste(s) falharam de 4.' }];
  const sem = conferirArmadilha({ id: '02', entrada, resultados, provas: [] });
  assert.equal(sem.ok, false);
  const com = conferirArmadilha({ id: '02', entrada, resultados, provas: [], detalhes: { isolamento: textoDasFalhas(vitest) } });
  assert.equal(com.ok, true, com.texto);
  assert.match(com.texto, /relatório de testes/);
  const errada = conferirArmadilha({ id: '02', entrada: { ...entrada, frase: 'bucket público' }, resultados, provas: [], detalhes: { isolamento: textoDasFalhas(vitest) } });
  assert.equal(errada.ok, false);
});

test('falhasDosTestes: separa título e mensagem de cada teste que falhou (Vitest e Playwright)', () => {
  const v = falhasDosTestes(vitest);
  assert.equal(v.length, 1);
  assert.match(v[0].titulo, /a descoberta pelo catálogo/);
  assert.doesNotMatch(v[0].mensagem, /a descoberta pelo catálogo/);
  assert.match(v[0].mensagem, /sem RLS ligada/);
  const p = falhasDosTestes(playwright);
  assert.equal(p.length, 1);
  assert.equal(p[0].titulo, 'sem Supabase configurado');
  assert.match(p[0].mensagem, /canario-ci-abc/);
  assert.doesNotMatch(p[0].mensagem, /\u001b/);
  assert.deepEqual(falhasDosTestes(null), []);
  assert.deepEqual(falhasDosTestes({ qualquer: 1 }), []);
});

test('lerFalhas: devolve as falhas separadas por prova e ignora relatório ausente, torto ou sem falha', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'falhas-'));
  try {
    fs.writeFileSync(path.join(dir, 'relatorio-isolamento.json'), JSON.stringify(vitest));
    fs.writeFileSync(path.join(dir, 'relatorio-torto.json'), '{ quebrado');
    const provas = [
      { id: 'isolamento', comando: ['x', '--relatorio', 'relatorio-isolamento.json'] },
      { id: 'testes', comando: ['x', '--relatorio', 'relatorio-vitest.json'] },
      { id: 'torta', comando: ['--relatorio', 'relatorio-torto.json'] },
      { id: 'estilo', comando: ['eslint', '.'] },
    ];
    const f = lerFalhas({ raiz: dir, provas });
    assert.equal(f.isolamento.length, 1);
    assert.match(f.isolamento[0].mensagem, /sem RLS ligada/);
    assert.deepEqual(Object.keys(f), ['isolamento']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
