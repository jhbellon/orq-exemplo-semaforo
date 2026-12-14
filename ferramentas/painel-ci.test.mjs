import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./painel-ci.mjs', import.meta.url));
const SHA_OK = 'a'.repeat(40);
const res = (id, cor, frase = 'ok', perfil = 'local') => ({ id, titulo: id, perfil, cor, frase });

function criarPastaBase(appRes, bancoRes, commit = SHA_OK) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-ci-'));
  fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify({
    provas: [
      { id: 'a', titulo: 'a', perfil: 'local', seFalhar: 'vermelho' },
      { id: 'b', titulo: 'b', perfil: 'ci-banco', seFalhar: 'vermelho' },
    ],
  }));
  if (appRes !== null) {
    fs.writeFileSync(path.join(dir, 'resultados-app.json'), JSON.stringify({
      perfil: 'ci-app', commit, data: '2026-12-13', resultados: appRes,
    }));
  }
  if (bancoRes !== null) {
    fs.writeFileSync(path.join(dir, 'resultados-banco.json'), JSON.stringify({
      perfil: 'ci-banco', commit, data: '2026-12-13', resultados: bancoRes,
    }));
  }
  return dir;
}

function rodar(cwd, { args = [], env = {} } = {}) {
  const ambiente = { ...process.env, GITHUB_SHA: SHA_OK, RES_SEMAFORO: 'success', RES_BANCO: 'success', ...env };
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: ambiente });
}

test('painel-ci: sai com 2 se receber qualquer argumento', () => {
  const dir = criarPastaBase([res('a', 'verde')], [res('b', 'verde', 'ok', 'ci-banco')]);
  try {
    for (const args of [['--ci'], ['resultados-app.json'], ['qualquer']]) {
      const r = rodar(dir, { args });
      assert.equal(r.status, 2, `esperava código 2 com args ${JSON.stringify(args)}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('painel-ci: sai com 1 se faltar arquivo, GITHUB_SHA inválido, resultado diferente de success ou prova pendente', () => {
  // Falta resultados-app.json
  let dir = criarPastaBase(null, [res('b', 'verde', 'ok', 'ci-banco')]);
  try {
    assert.equal(rodar(dir).status, 1, 'sem resultados-app.json');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  // Falta resultados-banco.json
  dir = criarPastaBase([res('a', 'verde')], null);
  try {
    assert.equal(rodar(dir).status, 1, 'sem resultados-banco.json');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  // GITHUB_SHA inválido
  dir = criarPastaBase([res('a', 'verde')], [res('b', 'verde', 'ok', 'ci-banco')]);
  try {
    for (const sha of ['', 'abc1234', 'z'.repeat(40), 'a'.repeat(39), 'a'.repeat(41)]) {
      const r = rodar(dir, { env: { GITHUB_SHA: sha } });
      assert.equal(r.status, 1, `GITHUB_SHA inválido "${sha}" deve sair com 1`);
    }

    // RES_SEMAFORO ou RES_BANCO fora de "success"
    for (const ruim of ['failure', 'cancelled', 'skipped', '']) {
      assert.equal(rodar(dir, { env: { RES_SEMAFORO: ruim } }).status, 1, `RES_SEMAFORO=${ruim}`);
      assert.equal(rodar(dir, { env: { RES_BANCO: ruim } }).status, 1, `RES_BANCO=${ruim}`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  // Prova pendente no CI -> vermelho -> sai com 1
  dir = criarPastaBase(
    [res('a', 'verde'), res('b', 'pendente', 'roda no GitHub', 'ci-banco')],
    [res('a', 'pendente', 'roda no GitHub'), res('b', 'pendente', 'roda no GitHub', 'ci-banco')],
  );
  try {
    const r = rodar(dir);
    assert.equal(r.status, 1, 'prova pendente deve sair com 1');
    const pJson = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(pJson.geral, 'vermelho');
    assert.equal(pJson.noCi, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('painel-ci: sai com 0 quando tudo está verde e ambos os jobs deram success, gravando PAINEL.md, PAINEL.json e resumo', () => {
  const dir = criarPastaBase(
    [res('a', 'verde'), res('b', 'pendente', 'roda no GitHub', 'ci-banco')],
    [res('a', 'pendente', 'roda no GitHub'), res('b', 'verde', 'ok', 'ci-banco')],
  );
  const summary = path.join(dir, 'summary.md');
  try {
    const r = rodar(dir, { env: { GITHUB_STEP_SUMMARY: summary } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const pJson = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(pJson.geral, 'verde');
    assert.equal(pJson.noCi, true);
    assert.equal(pJson.commit, SHA_OK);
    assert.ok(fs.existsSync(path.join(dir, 'docs', 'projeto', 'PAINEL.md')));
    assert.match(fs.readFileSync(summary, 'utf8'), /Verde/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const PROVAS_CONFIG_TESTE = [
  { id: 'prova-local', titulo: 'Prova local inventada', perfil: 'local', seFalhar: 'vermelho' },
  { id: 'prova-aviso', titulo: 'Aviso local inventado', perfil: 'local', seFalhar: 'amarelo' },
  { id: 'prova-app', titulo: 'Prova app inventada', perfil: 'ci-app', seFalhar: 'vermelho' },
  { id: 'prova-banco', titulo: 'Prova banco inventada', perfil: 'ci-banco', seFalhar: 'vermelho' },
];

function resultadosBase(overrides = {}) {
  return PROVAS_CONFIG_TESTE.map((p) => {
    const cor = overrides[p.id] ?? 'verde';
    const frase = cor === 'pendente' ? 'roda no GitHub' : (cor === 'amarelo' ? 'aviso esperado' : 'ok');
    return { id: p.id, titulo: p.titulo, perfil: p.perfil, cor, frase };
  });
}

function criarCenarioConfig({ config, app, banco } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-ci-cfg-'));
  const cfg = config === undefined ? { provas: PROVAS_CONFIG_TESTE } : config;
  const arqApp = {
    perfil: 'ci-app',
    commit: SHA_OK,
    data: '2026-12-13',
    resultados: resultadosBase({ 'prova-banco': 'pendente' }),
    ...app,
  };
  const arqBanco = {
    perfil: 'ci-banco',
    commit: SHA_OK,
    data: '2026-12-13',
    resultados: resultadosBase({ 'prova-local': 'pendente', 'prova-aviso': 'pendente', 'prova-app': 'pendente' }),
    ...banco,
  };
  if (cfg !== null) {
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify(cfg, null, 2));
  }
  fs.writeFileSync(path.join(dir, 'resultados-app.json'), JSON.stringify(arqApp, null, 2));
  fs.writeFileSync(path.join(dir, 'resultados-banco.json'), JSON.stringify(arqBanco, null, 2));
  return dir;
}

test('painel-ci: sai com 1 quando resultados ou semaforo.config.json violam as regras de responsabilidade e integridade', () => {
  const outroSha = 'b'.repeat(40);
  const casos = [
    ['banco com resultados vazios', () => criarCenarioConfig({
      app: { resultados: [res('prova-local', 'verde', 'ok', 'local')] },
      banco: { resultados: [] },
    })],
    ['prova ci-banco ausente no banco mas verde no app', () => criarCenarioConfig({
      app: { resultados: resultadosBase() },
      banco: { resultados: resultadosBase({ 'prova-local': 'pendente', 'prova-aviso': 'pendente', 'prova-app': 'pendente' }).filter((x) => x.id !== 'prova-banco') },
    })],
    ['prova ci-banco verde no app e pendente no banco', () => criarCenarioConfig({
      app: { resultados: resultadosBase() },
      banco: { resultados: resultadosBase({ 'prova-local': 'pendente', 'prova-aviso': 'pendente', 'prova-app': 'pendente', 'prova-banco': 'pendente' }) },
    })],
    ['prova local pendente no app', () => criarCenarioConfig({
      app: { resultados: resultadosBase({ 'prova-local': 'pendente', 'prova-banco': 'pendente' }) },
    })],
    ['arquivo sem commit', () => criarCenarioConfig({
      app: { commit: undefined },
    })],
    ['commit diferente do GITHUB_SHA', () => criarCenarioConfig({
      banco: { commit: outroSha },
    })],
    ['perfil trocado entre os arquivos', () => criarCenarioConfig({
      app: { perfil: 'ci-banco' },
      banco: { perfil: 'ci-app' },
    })],
    ['id desconhecido verde', () => criarCenarioConfig({
      app: { resultados: [...resultadosBase({ 'prova-banco': 'pendente' }), res('prova-intrusa', 'verde', 'ok', 'local')] },
    })],
    ['semaforo.config.json ausente', () => criarCenarioConfig({ config: null })],
    ['semaforo.config.json com provas vazias', () => criarCenarioConfig({ config: { provas: [] } })],
  ];

  for (const [nome, montarDir] of casos) {
    const dir = montarDir();
    try {
      const r = rodar(dir);
      assert.equal(r.status, 1, `esperava código 1 para "${nome}" (saiu ${r.status}): ${r.stdout} ${r.stderr}`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('painel-ci: sai com 0 quando todas as provas estão verdes nos arquivos responsáveis ou quando prova seFalhar amarelo dá amarelo', () => {
  let dir = criarCenarioConfig();
  try {
    const r = rodar(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const pJson = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(pJson.geral, 'verde');
    assert.deepEqual(pJson.resultados.map((x) => x.id), PROVAS_CONFIG_TESTE.map((p) => p.id));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  dir = criarCenarioConfig({
    app: { resultados: resultadosBase({ 'prova-aviso': 'amarelo', 'prova-banco': 'pendente' }) },
  });
  try {
    const r = rodar(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const pJson = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
    assert.equal(pJson.geral, 'amarelo');
    assert.deepEqual(pJson.resultados.map((x) => x.id), PROVAS_CONFIG_TESTE.map((p) => p.id));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('painel-ci: sai com 1 quando prova com seFalhar vermelho vem amarela no arquivo responsável (local e ci-banco)', () => {
  const casos = [
    ['prova local vermelho-se-falhar amarela no app', () => criarCenarioConfig({
      app: { resultados: resultadosBase({ 'prova-local': 'amarelo', 'prova-banco': 'pendente' }) },
    })],
    ['prova ci-banco vermelho-se-falhar amarela no banco', () => criarCenarioConfig({
      app: { resultados: resultadosBase({ 'prova-banco': 'pendente' }) },
      banco: { resultados: resultadosBase({ 'prova-local': 'pendente', 'prova-aviso': 'pendente', 'prova-app': 'pendente', 'prova-banco': 'amarelo' }) },
    })],
  ];
  for (const [nome, montarDir] of casos) {
    const dir = montarDir();
    try {
      const r = rodar(dir);
      assert.equal(r.status, 1, `esperava código 1 para "${nome}" (saiu ${r.status}): ${r.stdout} ${r.stderr}`);
      const pJson = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
      assert.equal(pJson.geral, 'vermelho');
      assert.ok(pJson.resultados.some((x) => /amarelo não permitido/.test(x.frase)), nome);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('S2: com resultados verdes e um job que não deu success, o PAINEL.json gravado sai vermelho com o motivo', () => {
  for (const [nome, env] of [['semaforo', { RES_SEMAFORO: 'failure' }], ['banco', { RES_BANCO: 'cancelled' }]]) {
    const dir = criarPastaBase(
      [res('a', 'verde'), res('b', 'pendente', 'roda no GitHub', 'ci-banco')],
      [res('a', 'pendente', 'roda no GitHub'), res('b', 'verde', 'ok', 'ci-banco')],
    );
    try {
      const r = rodar(dir, { env });
      assert.equal(r.status, 1, `job ${nome} ruim deve sair com 1`);
      const pJson = JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.json'), 'utf8'));
      assert.equal(pJson.geral, 'vermelho', `PAINEL.json não pode ficar verde com o job ${nome} ruim`);
      const md = fs.readFileSync(path.join(dir, 'docs', 'projeto', 'PAINEL.md'), 'utf8');
      assert.match(md.split('\n')[0], new RegExp(`job "${nome}"`));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
