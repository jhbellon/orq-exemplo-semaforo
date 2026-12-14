import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliarAcao } from './regras-bloqueio.mjs';
import { globPodeCasarSegredo } from './caminho-segredo.mjs';

const bash = (command) => ({ ferramenta: 'Bash', entrada: { command } });
const grep = (glob) => ({ ferramenta: 'Grep', entrada: { pattern: 'x', glob } });

// M4 do lote 4: curinga na extensão (depois do último ponto) que pode virar env, pem, key, p12 ou pfx.
const suspeitos = [
  ['loja.en?', bash('cat loja.en?')],
  ['app.en?', bash('cat app.en?')],
  ['banco.pe?', bash('cat banco.pe?')],
  ['Grep com glob cert.ke*', grep('cert.ke*')],
  ['Grep com glob chave.p1[0-9]', grep('chave.p1[0-9]')],
  ['Grep com glob x.{pe?,md}', grep('x.{pe?,md}')],
  ['Grep com glob pasta/sub/loja.en?', grep('pasta/sub/loja.en?')],
];
for (const [nome, acao] of suspeitos) {
  test(`extensão com curinga: ${nome} não é liberado`, () => {
    assert.notEqual(avaliarAcao(acao).decisao, 'permitir');
  });
}

const comuns = ['*.md', '*.test.mjs', 'src/**/*.ts', '*.json', '*.en', '*.k', '*.env.example', 'README.m?', 'a.t?s', '*.js?'];
for (const glob of comuns) {
  test(`extensão com curinga: glob comum "${glob}" segue liberado`, () => {
    assert.equal(avaliarAcao(grep(glob)).decisao, 'permitir');
    assert.equal(globPodeCasarSegredo(glob), 'nenhum');
  });
}

test('extensão com curinga: a regra antiga continua negando o que já negava', () => {
  assert.equal(avaliarAcao(grep('*.env')).decisao, 'negar');
  assert.equal(avaliarAcao(bash('cat *.env')).decisao, 'negar');
});
