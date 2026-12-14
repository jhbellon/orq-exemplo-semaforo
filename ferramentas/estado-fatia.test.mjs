import test from 'node:test';
import assert from 'node:assert/strict';
import { aplicarEvento, lerFatia, escreverFatia, proximoPasso, ESTADOS } from './estado-fatia.mjs';

const base = { id: '01', estado: 'ORDEM', critica: false, temas: [], correcoesAntes: 0, emergenciaUsada: false,
               correcoesDepois: 0, amarelos: 0, degradadaAutorizada: false };
const seq = (f, ...ev) => ev.reduce(aplicarEvento, f);

test('não crítica verde conclui', () =>
  assert.equal(seq(base, 'iniciar', 'entregar', 'verde').estado, 'CONCLUIDA'));
test('teto antes da revisão: 2 correções + 1 emergência, depois PARADA', () => {
  const v = ['entregar', 'vermelho'];
  const f = seq(base, 'iniciar', ...v, ...v, ...v);
  assert.equal(f.estado, 'CORRECAO');
  assert.equal(f.emergenciaUsada, true);
  assert.equal(aplicarEvento(aplicarEvento(f, 'entregar'), 'vermelho').estado, 'PARADA');
});
test('crítica passa por revisão, correção, semáforo e pontual', () => {
  const c = { ...base, critica: true };
  const f = seq(c, 'iniciar', 'entregar', 'verde', 'revisao_com_achados', 'entregar', 'verde');
  assert.equal(f.estado, 'REVISAO_PONTUAL');
  assert.equal(aplicarEvento(f, 'pontual_falhou').estado, 'PARADA');
});
test('vermelho depois da revisão para', () => {
  const c = { ...base, critica: true };
  assert.equal(seq(c, 'iniciar', 'entregar', 'verde', 'revisao_com_achados', 'entregar', 'vermelho').estado, 'PARADA');
});
test('degradada proibida em dinheiro', () => {
  const c = { ...base, critica: true, temas: ['dinheiro'] };
  const f = seq(c, 'iniciar', 'entregar', 'verde', 'revisao_indisponivel');
  assert.throws(() => aplicarEvento(f, 'degradada_autorizada'), /proibida/);
});
test('amarelo bloqueia conclusão de crítica', () => {
  const c = { ...base, critica: true };
  const f = seq(c, 'iniciar', 'amarelo', 'entregar', 'verde');
  assert.throws(() => aplicarEvento(f, 'revisao_ok'), /amarelo/);
});
test('evento inválido lança erro em português', () =>
  assert.throws(() => aplicarEvento(base, 'verde'), /não pode/));
test('lerFatia aceita CRLF', () =>
  assert.equal(lerFatia('---\r\nid: 01\r\nestado: SEMAFORO\r\ncritica: sim\r\ntemas: login\r\ncorrecoesAntes: 1\r\nemergenciaUsada: nao\r\ncorrecoesDepois: 0\r\namarelos: 0\r\ndegradadaAutorizada: nao\r\n---\r\n').estado, 'SEMAFORO'));
test('lerFatia recusa estado inválido ou contador ausente, sem supor ORDEM', () => {
  assert.throws(() => lerFatia('---\nid: 01\nestado: PRONTA\n---\n'), /Estado inválido/);
  assert.throws(() => lerFatia('---\nid: 01\nestado: SEMAFORO\ncritica: nao\n---\n'), /correcoesAntes/);
});
test('escreverFatia acrescenta ao histórico e relê igual', () => {
  const t = '---\nid: 01\nestado: ORDEM\ncritica: nao\ntemas:\ncorrecoesAntes: 0\nemergenciaUsada: nao\ncorrecoesDepois: 0\namarelos: 0\ndegradadaAutorizada: nao\n---\n# Fatia 01\n\n## Histórico\n- criada\n\n## Outra\ntexto\n';
  const f = { ...base, estado: 'EM_CONSTRUCAO', critica: true, temas: ['login', 'dinheiro'], amarelos: 2 };
  const novo = escreverFatia(t, f, 'x');
  assert.deepEqual(lerFatia(novo), f);
  assert.match(novo, /## Histórico\n- criada\n- x\n/);
  assert.ok(novo.indexOf('- x') < novo.indexOf('## Outra'));
  assert.ok(novo.includes('temas: login, dinheiro'));
});
test('escreverFatia cria a seção Histórico se faltar, e mantém CRLF', () => {
  const t = '---\r\nid: 01\r\nestado: ORDEM\r\ncritica: nao\r\ntemas:\r\ncorrecoesAntes: 0\r\nemergenciaUsada: nao\r\ncorrecoesDepois: 0\r\namarelos: 0\r\ndegradadaAutorizada: nao\r\n---\r\n';
  const novo = escreverFatia(t, base, 'y');
  assert.match(novo, /## Histórico\r\n- y/);
  assert.deepEqual(lerFatia(novo), base);
});
test('lerFatia recusa booleano e contador inválidos', () => {
  const c = (extra) => `---\nid: 01\nestado: ORDEM\ncritica: talvez\ntemas:\ncorrecoesAntes: 0\nemergenciaUsada: nao\ncorrecoesDepois: 0\namarelos: 0\ndegradadaAutorizada: nao\n${extra}---\n`;
  assert.throws(() => lerFatia(c('')), /critica/);
  assert.throws(() => lerFatia(c('').replace('talvez', 'sim').replace('amarelos: 0', 'amarelos: -1')), /amarelos/);
  assert.throws(() => lerFatia('sem cabeçalho'), /Cabeçalho/);
});
test('concluída e parada têm regras próprias', () => {
  const c = seq(base, 'iniciar', 'entregar', 'verde');
  assert.throws(() => aplicarEvento(c, 'parar'), /não pode/);
  assert.throws(() => aplicarEvento(c, 'amarelo'), /não pode/);
  const p = seq(base, 'iniciar', 'parar');
  assert.equal(p.estado, 'PARADA');
  const n = aplicarEvento({ ...p, correcoesAntes: 2, emergenciaUsada: true, amarelos: 3 }, 'nova_ordem');
  assert.deepEqual(n, base);
});
test('amarelo_resolvido nunca fica abaixo de zero; função não altera a original', () => {
  const f = aplicarEvento(base, 'amarelo_resolvido');
  assert.equal(f.amarelos, 0);
  aplicarEvento(base, 'amarelo');
  assert.equal(base.amarelos, 0);
});
test('revisão degradada permitida fora dos temas proibidos', () => {
  const c = { ...base, critica: true, temas: ['tela'] };
  const f = seq(c, 'iniciar', 'entregar', 'verde', 'revisao_indisponivel', 'degradada_autorizada');
  assert.equal(f.estado, 'REVISAO');
  assert.equal(f.degradadaAutorizada, true);
});
test('proximoPasso responde para todos os estados', () => {
  for (const estado of ESTADOS) assert.ok(proximoPasso({ ...base, estado }).length > 10);
});

// ---- Rodada X2: cabeçalho estrito, vocabulário, regras entre campos, CLI ----
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exigeReferencia, ErroLeitura } from './estado-fatia.mjs';

const cab = (campos = {}) => {
  const v = { id: '01', estado: 'ORDEM', critica: 'nao', temas: '', correcoesAntes: '0', emergenciaUsada: 'nao',
    correcoesDepois: '0', amarelos: '0', degradadaAutorizada: 'nao', ...campos };
  return `---\n${Object.entries(v).map(([k, x]) => `${k}: ${x}`).join('\n')}\n---\n\n## Histórico\n`;
};

test('cabeçalho estrito: lista YAML, colchetes, ponto e vírgula, aspas', () => {
  const lista = cab().replace('temas: \n', 'temas:\n  - login\n  - dinheiro\n');
  assert.throws(() => lerFatia(lista), ErroLeitura);
  assert.throws(() => lerFatia(cab({ temas: '[login, dinheiro]' })), /tema/i);
  assert.throws(() => lerFatia(cab({ temas: 'login; dinheiro' })), /tema/i);
  assert.throws(() => lerFatia(cab({ temas: '"login"' })), /tema/i);
});
test('cabeçalho estrito: chave repetida, chave desconhecida, id vazio', () => {
  assert.throws(() => lerFatia(cab().replace('correcoesAntes: 0\n', 'correcoesAntes: 2\ncorrecoesAntes: 0\n')), /repetid/i);
  assert.throws(() => lerFatia(cab().replace('amarelos: 0\n', 'amarelos: 0\nextra: 1\n')), /desconhecid/i);
  assert.throws(() => lerFatia(cab({ id: '' })), /id/);
});
test('temas: vocabulário fechado, sinônimos e acentos viram o nome canônico', () => {
  assert.throws(() => lerFatia(cab({ temas: 'relatorio' })), /fora do vocabulário/);
  const f = lerFatia(cab({ critica: 'sim', temas: 'Sessão, pagamento, Migração, PIX, lgpd, tela' }));
  assert.deepEqual(f.temas, ['login', 'dinheiro', 'banco', 'dado-pessoal', 'tela']);
  assert.deepEqual(lerFatia(cab()).temas, []);
});
test('regras entre campos na leitura', () => {
  assert.throws(() => lerFatia(cab({ estado: 'SEMAFORO', critica: 'nao', temas: 'login, rls, dinheiro' })), /crític/);
  assert.throws(() => lerFatia(cab({ estado: 'CORRECAO_POS_REVISAO', critica: 'sim', correcoesDepois: '0' })), /correcoesDepois/);
  assert.throws(() => lerFatia(cab({ estado: 'CONCLUIDA', critica: 'sim', amarelos: '1' })), /amarelo/);
  assert.throws(() => lerFatia(cab({ critica: 'sim', temas: 'login', degradadaAutorizada: 'sim' })), /degradada/);
  assert.throws(() => lerFatia(cab({ correcoesAntes: '3' })), /correcoesAntes/);
  assert.throws(() => lerFatia(cab({ emergenciaUsada: 'sim', correcoesAntes: '1' })), /emergenciaUsada/);
  assert.throws(() => lerFatia(cab({ correcoesDepois: '2' })), /correcoesDepois/);
  assert.throws(() => lerFatia(cab({ estado: 'REVISAO', critica: 'nao' })), /critica: sim/);
  assert.throws(() => lerFatia(cab({ estado: 'REVISAO_PONTUAL', critica: 'sim', correcoesDepois: '0' })), /correcoesDepois/);
});
test('fiscal e semaforo proíbem revisão degradada; semaforo é tema crítico; aplicarEvento revalida o resultado', () => {
  for (const tema of ['fiscal', 'semaforo']) {
    const c = { ...base, critica: true, temas: [tema] };
    const f = seq(c, 'iniciar', 'entregar', 'verde', 'revisao_indisponivel');
    assert.throws(() => aplicarEvento(f, 'degradada_autorizada'), /proibida/, tema);
  }
  assert.throws(() => lerFatia(cab({ critica: 'nao', temas: 'semáforo' })), /crític/);
  assert.deepEqual(lerFatia(cab({ critica: 'sim', temas: 'semáforo' })).temas, ['semaforo']);
  assert.throws(() => aplicarEvento({ ...base, estado: 'EM_CONSTRUCAO', temas: ['login'] }, 'amarelo'), /crític/);
});
test('exigeReferencia', () => {
  for (const e of ['revisao_ok', 'revisao_com_achados', 'pontual_ok', 'pontual_falhou']) assert.equal(exigeReferencia(e), 'relatorio');
  for (const e of ['degradada_autorizada', 'nova_ordem']) assert.equal(exigeReferencia(e), 'decisao');
  assert.equal(exigeReferencia('verde'), 'painel');
  for (const e of ['iniciar', 'amarelo']) assert.equal(exigeReferencia(e), null);
});
test('CLI exige relatório existente e decisão; grava a referência no histórico', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatia-'));
  const arq = path.join(dir, 'F.md');
  const rel = path.join(dir, 'rel.md');
  fs.writeFileSync(rel, 'Modelo: claude-sonnet-5-5\nx');
  fs.writeFileSync(path.join(dir, 'DECISOES.md'), '## D12\n');
  const rodar = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('./estado-fatia.mjs', import.meta.url)), arq, ...a], { encoding: 'utf8' });
  fs.writeFileSync(arq, cab({ estado: 'REVISAO', critica: 'sim' }));
  let r = rodar('revisao_ok');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /relatório/);
  r = rodar('revisao_ok', path.join(dir, 'nao-existe.md'));
  assert.equal(r.status, 1);
  assert.match(fs.readFileSync(arq, 'utf8'), /estado: REVISAO/);
  r = rodar('revisao_ok', rel);
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(arq, 'utf8'), /revisao_ok \(REVISAO -> CONCLUIDA\).*rel\.md/);
  fs.writeFileSync(arq, cab({ estado: 'PARADA' }));
  assert.equal(rodar('nova_ordem').status, 1);
  assert.equal(rodar('nova_ordem', '  ').status, 1);
  r = rodar('nova_ordem', path.join(dir, 'DECISOES.md') + '#D12');
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(arq, 'utf8'), /DECISOES\.md#D12/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- Micro-correção final: referências verificadas na CLI ----
test('CLI valida o conteúdo do relatório e a referência da decisão', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatia-ref-'));
  try {
    const arq = path.join(dir, 'F.md');
    const rodar = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('./estado-fatia.mjs', import.meta.url)), arq, ...a], { encoding: 'utf8', cwd: dir });
    const escrever = (nome, txt) => fs.writeFileSync(path.join(dir, nome), txt);
    fs.writeFileSync(arq, cab({ estado: 'REVISAO', critica: 'sim' }));
    escrever('vazio.md', '\n  \n');
    escrever('semmodelo.md', 'Parecer sem cabeçalho\n');
    escrever('ok.md', '\nModelo: claude-sonnet-5-5\nParecer.\n');
    assert.equal(rodar('revisao_ok', 'vazio.md').status, 1);
    assert.equal(rodar('revisao_ok', 'semmodelo.md').status, 1);
    assert.equal(rodar('revisao_ok', 'ok.md').status, 0);
    fs.writeFileSync(arq, cab({ estado: 'PARADA' }));
    escrever('DECISOES.md', '## D12 outra decisão\n');
    assert.equal(rodar('nova_ordem', 'DECISOES.md#D1').status, 1); // D1 não pode casar dentro de D12
    escrever('DECISOES.md', '## D1 decisão\n');
    assert.equal(rodar('nova_ordem', 'DECISOES.md#INEXISTENTE').status, 1);
    assert.equal(rodar('nova_ordem', 'NAOEXISTE.md#D1').status, 1);
    assert.equal(rodar('nova_ordem', 'DECISOES.md#D1').status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

import { execFileSync } from 'node:child_process';

test('CLI: evento verde exige PAINEL.json do commit atual (critica só verde; não critica aceita verde-parcial)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatia-painel-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 't'); git('config', 'user.email', 't@example.com');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify({ provas: [{ id: 'p1', titulo: 'P1', comando: ['echo'], seFalhar: 'vermelho', perfil: 'local' }] }));
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    const head = git('rev-parse', 'HEAD');
    const arq = path.join(dir, 'F.md');
    const painel = path.join(dir, 'PAINEL.json');
    const rodar = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('./estado-fatia.mjs', import.meta.url)), arq, ...a], { encoding: 'utf8', cwd: dir });

    // sem painel -> recusado
    fs.writeFileSync(arq, cab({ estado: 'SEMAFORO', critica: 'nao' }));
    assert.equal(rodar('verde').status, 1);

    // commit diferente -> recusado
    fs.writeFileSync(painel, JSON.stringify({ commit: '0000000', geral: 'verde' }));
    assert.equal(rodar('verde', painel).status, 1);

    // crítica com verde-parcial -> recusado; com verde do CI completo -> aceita
    fs.writeFileSync(arq, cab({ estado: 'SEMAFORO', critica: 'sim', temas: 'login' }));
    fs.writeFileSync(painel, JSON.stringify({ commit: head, geral: 'verde-parcial' }));
    assert.equal(rodar('verde', painel).status, 1);
    fs.writeFileSync(painel, JSON.stringify({ commit: head, geral: 'verde', noCi: true, resultados: [{ id: 'p1', cor: 'verde' }] }));
    assert.equal(rodar('verde', painel).status, 0);

    // não crítica com verde-parcial -> aceita; com vermelho -> recusado
    fs.writeFileSync(arq, cab({ estado: 'SEMAFORO', critica: 'nao' }));
    fs.writeFileSync(painel, JSON.stringify({ commit: head, geral: 'vermelho' }));
    assert.equal(rodar('verde', painel).status, 1);
    fs.writeFileSync(painel, JSON.stringify({ commit: head, geral: 'verde-parcial', resultados: [{ id: 'p1', cor: 'verde' }] })); // S3: painel não crítico precisa trazer as provas locais
    assert.equal(rodar('verde', painel).status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('achado 9: fatia crítica exige noCi true e todas as provas do semaforo.config.json presentes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatia-ci-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 't'); git('config', 'user.email', 't@example.com');
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify({
      provas: [
        { id: 'segredos', titulo: 'Segredos', comando: ['echo'], seFalhar: 'vermelho', perfil: 'local' },
        { id: 'isolamento', titulo: 'Isolamento', comando: ['echo'], seFalhar: 'vermelho', perfil: 'ci-banco' },
      ],
    }));
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    const head = git('rev-parse', 'HEAD');
    const arq = path.join(dir, 'F.md');
    const painel = path.join(dir, 'PAINEL.json');
    const rodar = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('./estado-fatia.mjs', import.meta.url)), arq, ...a], { encoding: 'utf8', cwd: dir });
    const resetFatia = () => fs.writeFileSync(arq, cab({ estado: 'SEMAFORO', critica: 'sim', temas: 'login' }));

    // painel local (noCi: false) com geral verde -> recusado
    resetFatia();
    fs.writeFileSync(painel, JSON.stringify({
      commit: head, geral: 'verde', noCi: false,
      resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'isolamento', cor: 'verde' }],
    }));
    assert.equal(rodar('verde', painel).status, 1, 'noCi false deve ser recusado em fatia crítica');

    // painel noCi: true mas faltando prova da config -> recusado
    resetFatia();
    fs.writeFileSync(painel, JSON.stringify({
      commit: head, geral: 'verde', noCi: true,
      resultados: [{ id: 'segredos', cor: 'verde' }],
    }));
    assert.equal(rodar('verde', painel).status, 1, 'falta prova isolamento da config');

    // painel noCi: true com todas as provas da config verdes -> aceito
    resetFatia();
    fs.writeFileSync(painel, JSON.stringify({
      commit: head, geral: 'verde', noCi: true,
      resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'isolamento', cor: 'verde' }],
    }));
    assert.equal(rodar('verde', painel).status, 0, 'painel CI completo deve ser aceito');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('S3: fatia não crítica exige todas as provas locais da config em resultados (verde, ou amarelo só com seFalhar amarelo)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatia-s3-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 't'); git('config', 'user.email', 't@example.com');
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify({
      provas: [
        { id: 'segredos', titulo: 'Segredos', comando: ['echo'], seFalhar: 'vermelho', perfil: 'local' },
        { id: 'duplicacao', titulo: 'Duplicação', comando: ['echo'], seFalhar: 'amarelo', perfil: 'local' },
        { id: 'isolamento', titulo: 'Isolamento', comando: ['echo'], seFalhar: 'vermelho', perfil: 'ci-banco' },
      ],
    }));
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    const head = git('rev-parse', 'HEAD');
    const arq = path.join(dir, 'F.md');
    const painel = path.join(dir, 'PAINEL.json');
    const rodar = () => spawnSync(process.execPath, [fileURLToPath(new URL('./estado-fatia.mjs', import.meta.url)), arq, 'verde', painel], { encoding: 'utf8', cwd: dir });
    const tentar = (obj) => {
      fs.writeFileSync(arq, cab({ estado: 'SEMAFORO', critica: 'nao' }));
      fs.writeFileSync(painel, JSON.stringify({ commit: head, ...obj }));
      return rodar();
    };
    // painel vazio -> recusado, com a lista do que falta
    const r = tentar({ geral: 'verde-parcial', resultados: [] });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /segredos/);
    assert.match(r.stderr, /duplicacao/);
    assert.doesNotMatch(r.stderr, /isolamento/);
    // sem o campo resultados -> recusado
    assert.equal(tentar({ geral: 'verde-parcial' }).status, 1);
    // falta uma
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }] }).status, 1);
    // prova vermelha dentro de painel que diz verde-parcial
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'vermelho' }, { id: 'duplicacao', cor: 'verde' }] }).status, 1);
    // amarelo em prova que NÃO tem seFalhar amarelo -> recusado
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'amarelo' }, { id: 'duplicacao', cor: 'verde' }] }).status, 1);
    // pendente local -> recusado
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'duplicacao', cor: 'pendente' }] }).status, 1);
    // locais verdes, ci-banco ausente -> aceito
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'duplicacao', cor: 'verde' }] }).status, 0);
    // amarelo em prova com seFalhar amarelo -> aceito
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'duplicacao', cor: 'amarelo' }] }).status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
