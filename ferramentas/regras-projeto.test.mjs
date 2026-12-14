import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lerRegrasProjeto, familiaDoModelo, modeloPermitido, caminhoEhPrivado, conferirPedido, montarPular } from './regras-projeto.mjs';

function tmp(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-'));
  try { return fn(base); } finally { fs.rmSync(base, { recursive: true, force: true }); }
}
const grava = (base, json) => fs.writeFileSync(path.join(base, 'orquestrador.json'), typeof json === 'string' ? json : JSON.stringify(json));
const PADRAO = ['privado', 'historico', 'materiais/locais'];

test('lerRegrasProjeto: sem arquivo devolve os padrões', () => tmp((b) => {
  assert.deepEqual(lerRegrasProjeto(b), { arquivo: null, pastasPrivadas: PADRAO, textosProtegidos: [], modelos: null });
}));
test('lerRegrasProjeto: listas do arquivo somam aos padrões, sem repetir, com / no caminho', () => tmp((b) => {
  grava(b, { pastasPrivadas: ['segredos\\x', 'privado'], textosProtegidos: ['Texto Fixo'], modelos: ['gemini', 'claude'] });
  const r = lerRegrasProjeto(b);
  assert.equal(r.arquivo, path.join(b, 'orquestrador.json'));
  assert.deepEqual(r.pastasPrivadas, [...PADRAO, 'segredos/x']);
  assert.deepEqual(r.textosProtegidos, ['Texto Fixo']);
  assert.deepEqual(r.modelos, ['gemini', 'claude']);
}));
test('lerRegrasProjeto: JSON quebrado, tipo errado, família desconhecida ou texto vazio dão erro', () => tmp((b) => {
  for (const j of ['{ quebrado', '[]', '{"pastasPrivadas":"x"}', '{"textosProtegidos":[1]}', '{"modelos":["foo"]}', '{"modelos":"gemini"}', '{"textosProtegidos":[" "]}']) {
    grava(b, j);
    assert.throws(() => lerRegrasProjeto(b), /orquestrador\.json/, j);
  }
}));
test('familiaDoModelo e modeloPermitido', () => {
  assert.equal(familiaDoModelo('gemini-4-hydrogen-low'), 'gemini');
  assert.equal(familiaDoModelo('gpt-6.3-astra'), 'codex');
  assert.equal(familiaDoModelo('claude-opus-5-5'), 'claude');
  assert.equal(familiaDoModelo('outro'), null);
  assert.equal(modeloPermitido('gemini-4-hydrogen-low', { modelos: null }), true);
  assert.equal(modeloPermitido('gemini-4-hydrogen-low', { modelos: ['claude'] }), false);
  assert.equal(modeloPermitido('gemini-4-hydrogen-low', { modelos: ['gemini'] }), true);
});
test('caminhoEhPrivado: pasta no começo do caminho, sem acento nem maiúscula', () => {
  assert.equal(caminhoEhPrivado('privado/a.txt', PADRAO), true);
  assert.equal(caminhoEhPrivado('Histórico/a.txt', PADRAO), true);
  assert.equal(caminhoEhPrivado('materiais/locais/x/y', PADRAO), true);
  assert.equal(caminhoEhPrivado('materiais/outros/y', PADRAO), false);
  assert.equal(caminhoEhPrivado('src/privado.js', PADRAO), false);
  // em qualquer nível
  assert.equal(caminhoEhPrivado('docs/privado/x', PADRAO), true);
  assert.equal(caminhoEhPrivado('a/materiais/locais/b', PADRAO), true);
  assert.equal(caminhoEhPrivado('a/Histórico', PADRAO), true);
  assert.equal(caminhoEhPrivado('privadoX/a', PADRAO), false);
  assert.equal(caminhoEhPrivado('a/materiais/x/locais', PADRAO), false);
  assert.equal(montarPular({ pastasPrivadas: PADRAO, textosProtegidos: [] })('docs/privado/x.txt', Buffer.from('x')), true);
  assert.match(conferirPedido('abra docs/privado/x', { pastasPrivadas: PADRAO, textosProtegidos: [] }), /pasta privada/);
});
test('conferirPedido: pasta privada e texto protegido (sem acento e sem maiúsculas)', () => {
  const r = { pastasPrivadas: PADRAO, textosProtegidos: ['Código Secreto'] };
  for (const t of ['abra privado/x', 'leia historico\\y', 'em materiais/locais', 'veja ./privado/']) assert.match(conferirPedido(t, r), /pasta privada/, t);
  assert.match(conferirPedido('o CODIGO secreto é', r), /texto protegido/);
  assert.equal(conferirPedido('o privado do vizinho', r), null);
  assert.equal(conferirPedido('Liste os arquivos.', r), null);
});
test('montarPular: privado, texto protegido (utf8 e latin1) e gancho; conta os pulados', () => {
  const regras = { pastasPrivadas: PADRAO, textosProtegidos: ['Texto Fixo'] };
  const c = { n: 0 };
  const pular = montarPular(regras, { semGancho: true, contador: c });
  assert.equal(pular('privado/a.txt', Buffer.from('x')), true);
  assert.equal(pular('src/a.txt', Buffer.from('tem TEXTO fixo aqui')), true);
  assert.equal(pular('src/b.txt', Buffer.from('Créditos texto fixo', 'latin1')), true);
  assert.equal(pular('.agents/hooks.json', Buffer.from('{}')), true);
  assert.equal(pular('src/ok.txt', Buffer.from('normal')), false);
  assert.equal(c.n, 4);
  const sem = montarPular(regras, { semGancho: false });
  assert.equal(sem('.agents/hooks.json', Buffer.from('{}')), false);
});

test('P8: texto protegido em UTF-16 (com e sem BOM) e UTF-8 com BOM também exclui o arquivo', () => {
  const regras = { pastasPrivadas: ['privado'], textosProtegidos: ['Texto Fixo'] };
  const pular = montarPular(regras);
  const texto = 'conteúdo com TEXTO fixo no meio';
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(texto, 'utf16le')]);
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(texto, 'utf16le').swap16()]);
  const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(texto, 'utf8')]);
  assert.equal(pular('a.txt', Buffer.from(texto, 'utf8')), true, 'UTF-8 simples (já valia)');
  assert.equal(pular('b.txt', le), true, 'UTF-16 LE com BOM');
  assert.equal(pular('c.txt', be), true, 'UTF-16 BE com BOM');
  assert.equal(pular('d.txt', utf8Bom), true, 'UTF-8 com BOM');
  assert.equal(pular('e.txt', Buffer.from(texto, 'utf16le')), true, 'UTF-16 LE sem BOM');
  const limpo = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('nada a ver', 'utf16le')]);
  assert.equal(pular('f.txt', limpo), false, 'UTF-16 sem o texto continua liberado');
});
