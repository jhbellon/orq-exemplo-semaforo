import test from 'node:test';
import assert from 'node:assert/strict';
import { conferirArmadilha, validarEntrada } from './conferir-armadilhas.mjs';
import { blocosDaSaidaEslint } from './detalhes-provas.mjs';

// M8 do lote 4: a armadilha 06 exige o TESTE certo; a 05 exige o no-console no bloco do ARQUIVO certo.
const res = (id, cor, frase = 'ok') => ({ id, titulo: id, perfil: 'local', cor, frase });
const PROVAS = [{ id: 'testes' }, { id: 'estilo' }];
const TESTE = 'sem token responde 401';
const e06 = { patch: '06-x.patch', perfil: 'local', prova: 'testes', frase: 'expected 200 to be 401', testeEsperado: TESTE };
const e05 = { patch: '05-x.patch', perfil: 'local', prova: 'estilo', frase: 'depurar.ts', fraseDetalhe: 'no-console', arquivoDetalhe: 'depurar.ts' };
const vermelhoTestes = [res('testes', 'vermelho', '1 teste(s) falharam de 58.'), res('estilo', 'verde')];
const conferir06 = (falhas) => conferirArmadilha({ id: '06', entrada: e06, resultados: vermelhoTestes, provas: PROVAS, falhas: { testes: falhas } });

test('06: a frase na mensagem do teste certo vale', () => {
  const r = conferir06([{ titulo: `rota aviso > ${TESTE}`, mensagem: 'AssertionError: expected 200 to be 401' }]);
  assert.equal(r.ok, true, r.texto);
});

test('06: a frase na mensagem de OUTRO teste não vale', () => {
  const r = conferir06([{ titulo: 'rota aviso > lista os avisos', mensagem: 'AssertionError: expected 200 to be 401' }]);
  assert.equal(r.ok, false);
  assert.match(r.texto, /sem token responde 401/);
});

test('06: teste certo falhando por outro motivo, ou só por tempo esgotado, não vale', () => {
  assert.equal(conferir06([{ titulo: TESTE, mensagem: 'TypeError: x is not a function' }]).ok, false);
  assert.equal(conferir06([{ titulo: TESTE, mensagem: 'Test timed out in 5000ms; expected 200 to be 401' }]).ok, false);
});

test('06: o teste certo falhou e outro teste também; basta a frase estar na mensagem do certo', () => {
  const r = conferir06([
    { titulo: 'rota aviso > lista os avisos', mensagem: 'TypeError: nada a ver' },
    { titulo: `rota aviso > ${TESTE}`, mensagem: 'AssertionError: expected 200 to be 401' },
  ]);
  assert.equal(r.ok, true, r.texto);
});

test('06: sem a lista de falhas do relatório não dá para saber o teste, então não pega', () => {
  const r = conferirArmadilha({ id: '06', entrada: e06, resultados: vermelhoTestes, provas: PROVAS, detalhes: { testes: `${TESTE}\nexpected 200 to be 401` } });
  assert.equal(r.ok, false);
});

const SAIDA_ESLINT = (arquivoDoConsole) => [
  '> lint', '',
  'C:\\projeto\\src\\depurar.ts',
  `  3:3  ${arquivoDoConsole === 'depurar.ts' ? 'error  Unexpected console statement  no-console' : 'warning  Variavel sem uso  no-unused-vars'}`,
  '',
  'C:\\projeto\\src\\outro.ts',
  `  8:1  ${arquivoDoConsole === 'outro.ts' ? 'error  Unexpected console statement  no-console' : 'warning  Variavel sem uso  no-unused-vars'}`,
  '', '✖ 2 problems (1 error, 1 warning)',
].join('\n');
const conferir05 = (saida) => conferirArmadilha({
  id: '05', entrada: e05, provas: PROVAS, saidas: { estilo: saida },
  resultados: [res('testes', 'verde'), res('estilo', 'vermelho', 'C:\\projeto\\src\\depurar.ts')],
});

test('05: no-console no bloco do depurar.ts vale', () => {
  assert.equal(conferir05(SAIDA_ESLINT('depurar.ts')).ok, true);
});

test('05: no-console só no bloco de outro arquivo não vale', () => {
  const r = conferir05(SAIDA_ESLINT('outro.ts'));
  assert.equal(r.ok, false);
  assert.match(r.texto, /depurar\.ts/);
});

test('05: arquivo com nome parecido (nao-depurar.ts) não vale como depurar.ts', () => {
  const saida = 'C:\\projeto\\src\\nao-depurar.ts\n  3:3  error  Unexpected console statement  no-console\n';
  assert.equal(conferir05(saida).ok, false);
});

test('blocosDaSaidaEslint separa por arquivo, com caminho do Windows ou do Linux', () => {
  const blocos = blocosDaSaidaEslint(SAIDA_ESLINT('depurar.ts'));
  const dep = blocos.find((b) => b.arquivo.endsWith('depurar.ts'));
  assert.ok(dep && dep.texto.includes('no-console'));
  const outro = blocos.find((b) => b.arquivo.endsWith('outro.ts'));
  assert.ok(outro && !outro.texto.includes('no-console'));
  assert.ok(blocosDaSaidaEslint('/a/b/depurar.ts\n  1:1  error  x  no-console\n').some((b) => b.arquivo === '/a/b/depurar.ts'));
});

test('validarEntrada: testeEsperado e arquivoDetalhe precisam ser texto não vazio', () => {
  assert.deepEqual(validarEntrada('06', e06), []);
  assert.deepEqual(validarEntrada('05', e05), []);
  assert.ok(validarEntrada('06', { ...e06, testeEsperado: '' }).some((m) => /testeEsperado/.test(m)));
  assert.ok(validarEntrada('06', { ...e06, testeEsperado: 3 }).some((m) => /testeEsperado/.test(m)));
  assert.ok(validarEntrada('05', { ...e05, arquivoDetalhe: ' ' }).some((m) => /arquivoDetalhe/.test(m)));
  assert.ok(validarEntrada('05', { patch: 'a.patch', perfil: 'local', classe: 'silenciosa', prova: 'x', testeEsperado: 'x' }).some((m) => /testeEsperado/.test(m)));
  assert.ok(validarEntrada('05', { ...e05, arquivoDetalhe: 'depurar.ts', fraseDetalhe: undefined }).some((m) => /arquivoDetalhe/.test(m)));
});
