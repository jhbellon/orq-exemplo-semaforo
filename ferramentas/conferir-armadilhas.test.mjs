import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { conferirArmadilha, dependentes, validarEntrada } from './conferir-armadilhas.mjs';

const CLI = fileURLToPath(new URL('./conferir-armadilhas.mjs', import.meta.url));
const res = (id, cor, frase = 'ok') => ({ id, titulo: id, perfil: 'ci-banco', cor, frase });
const PROVAS = [
  { id: 'migracoes' },
  { id: 'isolamento', dependeDe: ['migracoes'] },
  { id: 'build', dependeDe: ['migracoes'] },
  { id: 'pacote-navegador', dependeDe: ['build'] },
  { id: 'estilo' },
];
const normal = { patch: '05-x.patch', perfil: 'local', prova: 'estilo', frase: 'no-console' };
const silenciosa = { patch: '13-x.patch', perfil: 'local', prova: 'testes', classe: 'silenciosa' };
const base = () => [res('migracoes', 'verde'), res('isolamento', 'verde'), res('build', 'verde'), res('pacote-navegador', 'verde'), res('estilo', 'verde')];
const com = (...trocas) => { const m = new Map(base().map((r) => [r.id, r])); for (const t of trocas) m.set(t.id, t); return [...m.values()]; };

test('dependentes: pega os diretos e os indiretos, sem se perder em ciclo', () => {
  assert.deepEqual([...dependentes(PROVAS, 'migracoes')].sort(), ['build', 'isolamento', 'pacote-navegador']);
  assert.deepEqual([...dependentes(PROVAS, 'estilo')], []);
  const ciclo = [{ id: 'a', dependeDe: ['b'] }, { id: 'b', dependeDe: ['a'] }];
  assert.deepEqual([...dependentes(ciclo, 'a')].sort(), ['b']);
});

test('classe normal: passa quando a prova esperada fica vermelha com a frase certa', () => {
  const r = conferirArmadilha({ id: '05', entrada: normal, resultados: com(res('estilo', 'vermelho', "Unexpected console statement (no-console)")), provas: PROVAS });
  assert.equal(r.ok, true);
  assert.match(r.texto, /Armadilha 05/);
  assert.match(r.texto, /PEGOU/);
  assert.doesNotMatch(r.texto, /NÃO PEGOU/);
  assert.match(r.texto, /Unexpected console statement/); // mostra a frase real
});

test('classe normal: a frase compara sem diferença de maiúscula e acento', () => {
  const e = { ...normal, frase: 'NÃO CONFERE' };
  const r = conferirArmadilha({ id: '05', entrada: e, resultados: com(res('estilo', 'vermelho', 'o valor nao confere')), provas: PROVAS });
  assert.equal(r.ok, true);
});

test('classe normal: vermelho pelo motivo errado não conta', () => {
  const r = conferirArmadilha({ id: '05', entrada: normal, resultados: com(res('estilo', 'vermelho', 'Parsing error: algo')), provas: PROVAS });
  assert.equal(r.ok, false);
  assert.match(r.texto, /NÃO PEGOU/);
  assert.match(r.texto, /frase/i);
});

test('classe normal: a prova esperada verde, pendente ou ausente reprova', () => {
  for (const lista of [base(), com(res('estilo', 'pendente', 'roda no GitHub')), base().filter((x) => x.id !== 'estilo'), com(res('estilo', 'amarelo', 'no-console'))]) {
    const r = conferirArmadilha({ id: '05', entrada: normal, resultados: lista, provas: PROVAS });
    assert.equal(r.ok, false);
    assert.match(r.texto, /NÃO PEGOU/);
  }
});

test('classe normal: "não consegui rodar" em qualquer prova reprova, mesmo com a esperada certa', () => {
  const r = conferirArmadilha({
    id: '05', entrada: normal, provas: PROVAS,
    resultados: com(res('estilo', 'vermelho', 'no-console'), res('build', 'vermelho', 'não consegui rodar: ENOENT')),
  });
  assert.equal(r.ok, false);
  assert.match(r.texto, /não consegui rodar/);
  assert.match(r.texto, /build/);
});

test('classe normal: só pode estar bloqueada a prova que depende da esperada', () => {
  const e = { patch: '09-x.patch', perfil: 'ci-banco', prova: 'migracoes', frase: 'syntax error' };
  const bloqueadas = [res('isolamento', 'bloqueada', 'não rodou porque migracoes falhou'), res('build', 'bloqueada', 'não rodou porque migracoes falhou'), res('pacote-navegador', 'bloqueada', 'não rodou porque build falhou')];
  const ok = conferirArmadilha({ id: '09', entrada: e, resultados: com(res('migracoes', 'vermelho', 'syntax error at or near "xx"'), ...bloqueadas), provas: PROVAS });
  assert.equal(ok.ok, true, ok.texto);
  const ruim = conferirArmadilha({ id: '09', entrada: e, resultados: com(res('migracoes', 'vermelho', 'syntax error'), res('estilo', 'bloqueada', 'não rodou porque x falhou')), provas: PROVAS });
  assert.equal(ruim.ok, false);
  assert.match(ruim.texto, /estilo/);
});

test('classe normal: outras provas vermelhas aparecem como aviso, sem reprovar', () => {
  const r = conferirArmadilha({ id: '05', entrada: normal, resultados: com(res('estilo', 'vermelho', 'no-console'), res('isolamento', 'vermelho', 'outro motivo')), provas: PROVAS });
  assert.equal(r.ok, true);
  assert.match(r.texto, /isolamento/);
});

test('painel que não bate com os resultados reprova a classe normal', () => {
  const resultados = com(res('estilo', 'vermelho', 'no-console'));
  const painelBom = { geral: 'vermelho', commit: 'c1', resultados };
  assert.equal(conferirArmadilha({ id: '05', entrada: normal, resultados, painel: painelBom, commit: 'c1', provas: PROVAS }).ok, true);
  const painelRuim = { geral: 'verde', commit: 'c1', resultados: base() };
  const r = conferirArmadilha({ id: '05', entrada: normal, resultados, painel: painelRuim, commit: 'c1', provas: PROVAS });
  assert.equal(r.ok, false);
  assert.match(r.texto, /painel/i);
  const outroCommit = conferirArmadilha({ id: '05', entrada: normal, resultados, painel: { ...painelBom, commit: 'c2' }, commit: 'c1', provas: PROVAS });
  assert.equal(outroCommit.ok, false);
});

test('classe silenciosa: nunca reprova; diz PEGOU e a prova que pegou, ou NÃO PEGOU e "nenhuma"', () => {
  const pegou = conferirArmadilha({ id: '13', entrada: silenciosa, resultados: com(res('estilo', 'vermelho', 'achou algo')), provas: PROVAS });
  assert.equal(pegou.ok, true);
  assert.match(pegou.texto, /^Armadilha 13 \(silenciosa\): PEGOU/m);
  assert.match(pegou.texto, /Prova que pegou: estilo/);
  const nao = conferirArmadilha({ id: '13', entrada: silenciosa, resultados: base(), provas: PROVAS });
  assert.equal(nao.ok, true);
  assert.match(nao.texto, /^Armadilha 13 \(silenciosa\): NÃO PEGOU/m);
  assert.match(nao.texto, /Prova que pegou: nenhuma/);
});

test('classe silenciosa: amarelo conta como pega; "não consegui rodar" não conta e é avisado', () => {
  const amarelo = conferirArmadilha({ id: '15', entrada: { ...silenciosa, prova: 'desempenho' }, resultados: com(res('desempenho', 'amarelo', 'abaixo do orçamento')), provas: PROVAS });
  assert.match(amarelo.texto, /PEGOU/);
  assert.doesNotMatch(amarelo.texto, /NÃO PEGOU/);
  const naoRodou = conferirArmadilha({ id: '15', entrada: silenciosa, resultados: com(res('build', 'vermelho', 'não consegui rodar: ENOENT')), provas: PROVAS });
  assert.equal(naoRodou.ok, true);
  assert.match(naoRodou.texto, /NÃO PEGOU/);
  assert.match(naoRodou.texto, /build/);
  assert.match(naoRodou.texto, /não consegui rodar/i);
});

test('validarEntrada: aponta campos que faltam', () => {
  assert.deepEqual(validarEntrada('05', normal), []);
  assert.deepEqual(validarEntrada('13', silenciosa), []);
  assert.ok(validarEntrada('05', { ...normal, frase: '' }).length > 0);
  assert.ok(validarEntrada('05', { ...normal, prova: undefined }).length > 0);
  assert.ok(validarEntrada('05', { ...normal, patch: '../fora.patch' }).length > 0);
  assert.ok(validarEntrada('05', { ...normal, perfil: 'nuvem' }).length > 0);
  assert.ok(validarEntrada('05', { ...normal, classe: 'outra' }).length > 0);
  assert.ok(validarEntrada('05', null).length > 0);
});

function escrever(dir, nome, obj) { const f = path.join(dir, nome); fs.writeFileSync(f, JSON.stringify(obj)); return f; }

test('linha de comando: códigos 0, 1 e 2', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conf-arm-'));
  try {
    const esperado = escrever(dir, 'esperado.json', { armadilhas: { '05': normal, 13: silenciosa } });
    const config = escrever(dir, 'semaforo.config.json', { provas: PROVAS });
    const pegou = escrever(dir, 'pegou.json', { perfil: 'local', commit: 'c1', resultados: com(res('estilo', 'vermelho', 'no-console')) });
    const passou = escrever(dir, 'passou.json', { perfil: 'local', commit: 'c1', resultados: base() });
    const rodar = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' });
    const comum = ['--esperado', esperado, '--config', config];
    assert.equal(rodar('05', ...comum, '--resultados', pegou).status, 0);
    const falhou = rodar('05', ...comum, '--resultados', passou);
    assert.equal(falhou.status, 1);
    assert.match(falhou.stdout, /NÃO PEGOU/);
    assert.equal(rodar('13', ...comum, '--resultados', passou).status, 0);
    assert.equal(rodar('99', ...comum, '--resultados', passou).status, 2);
    assert.equal(rodar('05', ...comum).status, 2);
    assert.equal(rodar('05', ...comum, '--resultados', path.join(dir, 'nao-existe.json')).status, 2);
    fs.writeFileSync(path.join(dir, 'ruim.json'), '{ não é json');
    assert.equal(rodar('05', ...comum, '--resultados', path.join(dir, 'ruim.json')).status, 2);
    const comPainel = escrever(dir, 'painel.json', { geral: 'vermelho', commit: 'c1', resultados: com(res('estilo', 'vermelho', 'no-console')) });
    assert.equal(rodar('05', ...comum, '--resultados', pegou, '--painel', comPainel).status, 0);
    assert.equal(rodar('05', ...comum, '--resultados', pegou, '--painel', path.join(dir, 'sem-painel.json')).status, 2, 'painel informado e ausente é erro (G-R15); sem --painel segue sem painel');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('classe normal: "não consegui rodar" na prova esperada não é pega, mesmo que o texto traga a frase esperada', () => {
  const r = conferirArmadilha({ id: '05', entrada: normal, resultados: com(res('estilo', 'vermelho', 'Não consegui rodar: a regra no-console não existe nesta configuração')), provas: PROVAS });
  assert.equal(r.ok, false);
  assert.match(r.texto, /NÃO PEGOU/);
  assert.match(r.texto, /não consegui rodar/i);
});

// ---- Lote 3, I3: pegar pelo motivo certo ----
const e06 = { patch: '06-x.patch', perfil: 'local', prova: 'testes', frase: 'expected 200 to be 401' };
const semaforo06 = res('testes', 'vermelho', '3 teste(s) falharam de 58.');

test('I3 (A-R08): a frase só no título do teste que falhou não conta; tem de estar na mensagem', () => {
  const soTitulo = { testes: [{ titulo: 'rota sem token responde 401 (expected 200 to be 401)', mensagem: 'Error: Test timed out in 5000ms.' }] };
  const r = conferirArmadilha({ id: '06', entrada: e06, resultados: com(semaforo06), provas: PROVAS, falhas: soTitulo });
  assert.equal(r.ok, false);
  assert.match(r.texto, /NÃO PEGOU/);
  assert.match(r.texto, /mensagem/);
  const naMensagem = { testes: [{ titulo: 'sem token responde 401', mensagem: 'AssertionError: expected 200 to be 401 // Object.is equality' }] };
  const bom = conferirArmadilha({ id: '06', entrada: e06, resultados: com(semaforo06), provas: PROVAS, falhas: naMensagem });
  assert.equal(bom.ok, true, bom.texto);
});

test('I3 (A-R08): falha só por tempo esgotado ou erro de ambiente não é pega, mesmo com a frase na mensagem', () => {
  for (const mensagem of ['Error: Test timed out in 5000ms. expected 200 to be 401', 'Error: connect ECONNREFUSED 127.0.0.1:54321 expected 200 to be 401', 'Timeout: expected 200 to be 401']) {
    const r = conferirArmadilha({ id: '06', entrada: e06, resultados: com(semaforo06), provas: PROVAS, falhas: { testes: [{ titulo: 't', mensagem }] } });
    assert.equal(r.ok, false, mensagem);
    assert.match(r.texto, /tempo esgotado|ambiente/);
  }
  // outra falha de verdade, com a frase, basta
  const mista = { testes: [{ titulo: 'a', mensagem: 'Error: Test timed out in 5000ms.' }, { titulo: 'b', mensagem: 'AssertionError: expected 200 to be 401' }] };
  assert.equal(conferirArmadilha({ id: '06', entrada: e06, resultados: com(semaforo06), provas: PROVAS, falhas: mista }).ok, true);
});

test('I3 (A-R09): vazamento esperado mais um ataque "não consegui rodar" nos detalhes reprova (armadilha inconclusiva)', () => {
  const e03 = { patch: '03-x.patch', perfil: 'ci-banco', prova: 'isolamento', frase: 'VAZAMENTO: o dono de B tentou select em public.pedidos' };
  const sem = res('isolamento', 'vermelho', '1 teste(s) falharam de 4.');
  const limpa = { isolamento: [{ titulo: 'ataques', mensagem: 'VAZAMENTO: o dono de B tentou select em public.pedidos do cliente A (1 linha)' }] };
  assert.equal(conferirArmadilha({ id: '03', entrada: e03, resultados: com(sem), provas: PROVAS, falhas: limpa }).ok, true);
  const inconclusiva = { isolamento: [{ titulo: 'ataques', mensagem: 'VAZAMENTO: o dono de B tentou select em public.pedidos do cliente A (1 linha)\nnão consegui rodar: anon tentou update em public.pedidos: erro inesperado' }] };
  const r = conferirArmadilha({ id: '03', entrada: e03, resultados: com(sem), provas: PROVAS, falhas: inconclusiva });
  assert.equal(r.ok, false);
  assert.match(r.texto, /armadilha inconclusiva/);
  // vale também para falhas de outra prova
  const outra = conferirArmadilha({ id: '03', entrada: e03, resultados: com(sem), provas: PROVAS, falhas: { ...limpa, testes: [{ titulo: 'x', mensagem: 'Não consegui rodar: banco fora do ar' }] } });
  assert.equal(outra.ok, false);
  assert.match(outra.texto, /armadilha inconclusiva/);
});

test('I3 (A-R13): fraseDetalhe exige a segunda frase (ex.: no-console) na saída completa da prova', () => {
  const e05 = { ...normal, frase: 'depurar.ts', fraseDetalhe: 'no-console' };
  const rs = com(res('estilo', 'vermelho', '/x/src/lib/depurar.ts'));
  const sem = conferirArmadilha({ id: '05', entrada: e05, resultados: rs, provas: PROVAS });
  assert.equal(sem.ok, false);
  assert.match(sem.texto, /saída completa/);
  const errada = conferirArmadilha({ id: '05', entrada: e05, resultados: rs, provas: PROVAS, saidas: { estilo: '/x/src/lib/depurar.ts\n  2:3  error  Parsing error  ' } });
  assert.equal(errada.ok, false);
  assert.match(errada.texto, /no-console/);
  const bom = conferirArmadilha({ id: '05', entrada: e05, resultados: rs, provas: PROVAS, saidas: { estilo: '/x/src/lib/depurar.ts\n  2:3  error  Unexpected console statement  no-console' } });
  assert.equal(bom.ok, true, bom.texto);
  assert.equal(validarEntrada('05', e05).length, 0);
  assert.ok(validarEntrada('05', { ...e05, fraseDetalhe: '' }).length > 0);
  assert.ok(validarEntrada('05', { ...e05, fraseDetalhe: 7 }).length > 0);
});

test('I3 (G-R15): --painel informado com arquivo que não existe dá erro claro (código 2)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conf-painel-'));
  try {
    const esperado = escrever(dir, 'esperado.json', { armadilhas: { '05': normal } });
    const config = escrever(dir, 'semaforo.config.json', { provas: PROVAS });
    const pegou = escrever(dir, 'pegou.json', { perfil: 'local', commit: 'c1', resultados: com(res('estilo', 'vermelho', 'no-console')) });
    const r = spawnSync(process.execPath, [CLI, '05', '--esperado', esperado, '--config', config, '--resultados', pegou, '--painel', path.join(dir, 'sem-painel.json')], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /painel/i);
    assert.match(r.stderr, /sem-painel\.json/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
