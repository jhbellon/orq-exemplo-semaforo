import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { conferirPisoCi } from './prova-piso-ci.mjs';

const CLI = fileURLToPath(new URL('./prova-piso-ci.mjs', import.meta.url));
const KIT = fileURLToPath(new URL('..', import.meta.url));
const SHA = 'a'.repeat(40);

function wfValido() {
  return {
    name: 'Semáforo',
    on: { pull_request: {}, push: { branches: ['main'] } },
    permissions: { contents: 'read' },
    jobs: {
      semaforo: {
        'runs-on': 'ubuntu-latest',
        permissions: { contents: 'read' },
        steps: [
          { uses: `actions/checkout@${SHA}`, with: { 'fetch-depth': 0 } },
          { run: 'node ferramentas/semaforo.mjs --perfil ci-app --saida resultados-app.json' },
          { if: 'always()', uses: `actions/upload-artifact@${SHA}`, with: { name: 'res-app', path: 'resultados-app.json' } },
        ],
      },
      banco: {
        'runs-on': 'ubuntu-latest',
        permissions: { contents: 'read' },
        steps: [
          { uses: `actions/checkout@${SHA}` },
          { run: 'node ferramentas/semaforo.mjs --perfil ci-banco --saida resultados-banco.json' },
          { if: 'always()', uses: `actions/upload-artifact@${SHA}`, with: { name: 'res-banco', path: 'resultados-banco.json' } },
        ],
      },
      painel: {
        'runs-on': 'ubuntu-latest',
        needs: ['semaforo', 'banco'],
        if: 'always()',
        permissions: { contents: 'read', 'pull-requests': 'write' },
        steps: [
          { uses: `actions/checkout@${SHA}` },
          { uses: `actions/setup-node@${SHA}`, with: { 'node-version': '24' } },
          { uses: `actions/download-artifact@${SHA}`, with: { pattern: 'resultados-*', 'merge-multiple': true } },
          {
            env: { RES_SEMAFORO: '${{ needs.semaforo.result }}', RES_BANCO: '${{ needs.banco.result }}' },
            run: 'node ferramentas/painel-ci.mjs',
          },
        ],
      },
    },
  };
}

const PROJ_OK = { pastaTestes: 'tests', temArquivoTeste: () => true };
const testar = (obj, extraArqs = [], proj = PROJ_OK) => conferirPisoCi(
  [{ caminho: '.github/workflows/semaforo.yml', texto: typeof obj === 'string' ? obj : JSON.stringify(obj) }, ...extraArqs],
  proj,
);

test('workflow válido passa no piso do CI', () => {
  const r = testar(wfValido());
  assert.equal(r.ok, true, r.problemas.join(' | '));
  assert.deepEqual(r.problemas, []);
});

test('workflow que não é JSON válido falha com mensagem do kit', () => {
  const r = testar('name: Semáforo\non: [push]\n');
  assert.equal(r.ok, false);
  assert.match(r.problemas.join(' '), /fora do formato do kit/);
});

test('regras de segurança: uses sem SHA, permissions ausente/write-all/write fora do painel, pull_request_target, if false, continue-on-error', () => {
  // uses @v4
  let w = wfValido(); w.jobs.banco.steps[0].uses = 'actions/checkout@v4';
  assert.equal(testar(w).ok, false, 'uses @v4');

  // sem permissions no topo
  w = wfValido(); delete w.permissions;
  assert.equal(testar(w).ok, false, 'sem permissions no topo');

  // sem permissions no job
  w = wfValido(); delete w.jobs.banco.permissions;
  assert.equal(testar(w).ok, false, 'sem permissions no job');

  // write-all
  w = wfValido(); w.permissions = 'write-all';
  assert.equal(testar(w).ok, false, 'write-all');

  // pull-requests: write fora do painel
  w = wfValido(); w.jobs.semaforo.permissions['pull-requests'] = 'write';
  assert.equal(testar(w).ok, false, 'pull-requests write fora do painel');

  // contents: write no painel
  w = wfValido(); w.jobs.painel.permissions.contents = 'write';
  assert.equal(testar(w).ok, false, 'contents write no painel');

  // pull_request_target
  w = wfValido(); w.on.pull_request_target = {};
  assert.equal(testar(w).ok, false, 'pull_request_target');

  // if: false e if: ${{ false }}
  w = wfValido(); w.jobs.banco.steps[1].if = false;
  assert.equal(testar(w).ok, false, 'if false');
  w = wfValido(); w.jobs.banco.if = '${{ false }}';
  assert.equal(testar(w).ok, false, 'if ${{ false }}');

  // continue-on-error: true
  w = wfValido(); w.jobs.banco.steps[1]['continue-on-error'] = true;
  assert.equal(testar(w).ok, false, 'continue-on-error');
});

test('regras de estrutura do semaforo.yml: gatilhos, jobs, needs/always, run, upload always, fetch-depth 0 e pastas de teste', () => {
  // falta pull_request ou push na main
  let w = wfValido(); delete w.on.pull_request;
  assert.equal(testar(w).ok, false, 'sem pull_request');
  w = wfValido(); w.on.push = { branches: ['dev'] };
  assert.equal(testar(w).ok, false, 'push sem main');

  // falta job banco
  w = wfValido(); delete w.jobs.banco;
  assert.equal(testar(w).ok, false, 'sem banco');

  // painel sem needs ou sem if always()
  w = wfValido(); w.jobs.painel.needs = ['semaforo'];
  assert.equal(testar(w).ok, false, 'painel sem banco em needs');
  w = wfValido(); delete w.jobs.painel.if;
  assert.equal(testar(w).ok, false, 'painel sem if always');

  // job sem run
  w = wfValido(); w.jobs.banco.steps = [w.jobs.banco.steps[0], w.jobs.banco.steps[2]];
  assert.equal(testar(w).ok, false, 'job sem run');

  // upload de resultados sem if: always()
  w = wfValido(); delete w.jobs.semaforo.steps[2].if;
  assert.equal(testar(w).ok, false, 'upload sem always()');

  // gitleaks/ci-app sem fetch-depth: 0
  w = wfValido(); delete w.jobs.semaforo.steps[0].with;
  assert.equal(testar(w).ok, false, 'sem fetch-depth 0');

  // pasta de testes vazia ou ausente
  assert.equal(testar(wfValido(), [], { pastaTestes: 'tests', temArquivoTeste: (sub) => sub !== 'isolamento' }).ok, false, 'sem isolamento');
  assert.equal(testar(wfValido(), [], { pastaTestes: 'tests', temArquivoTeste: (sub) => sub !== 'e2e' }).ok, false, 'sem e2e');
});

test('achado 1: if do painel e do upload exige exatamente always() ou ${{ always() }}', () => {
  for (const valido of ['always()', '${{ always() }}']) {
    const w = wfValido();
    w.jobs.painel.if = valido;
    w.jobs.semaforo.steps[2].if = valido;
    assert.equal(testar(w).ok, true, `deveria aceitar ${valido}`);
  }
  for (const falso of ['always() && false', '${{ !always() }}', '${{ always() && false }}', 'false || always()']) {
    let w = wfValido(); w.jobs.painel.if = falso;
    assert.equal(testar(w).ok, false, `painel não pode aceitar ${falso}`);
    w = wfValido(); w.jobs.semaforo.steps[2].if = falso;
    assert.equal(testar(w).ok, false, `upload não pode aceitar ${falso}`);
  }
});

test('achado 10: painel exige painel-ci.mjs e env exato; proíbe defaults.run.shell, if em passo do painel e continue-on-error em expressão', () => {
  // painel com echo ok
  let w = wfValido(); w.jobs.painel.steps[3] = { run: 'echo ok' };
  assert.equal(testar(w).ok, false, 'painel com echo ok');

  // painel com painel.mjs --ci mas sem conferir needs.*.result
  w = wfValido();
  w.jobs.painel.steps[3] = { run: 'node ferramentas/painel.mjs a.json --commit "$GITHUB_SHA" --ci' };
  assert.equal(testar(w).ok, false, 'painel sem needs.*.result');

  // defaults.run.shell no topo e no job
  w = wfValido(); w.defaults = { run: { shell: 'true {0}' } };
  assert.equal(testar(w).ok, false, 'defaults.run.shell no topo');
  w = wfValido(); w.jobs.painel.defaults = { run: { shell: 'true {0}' } };
  assert.equal(testar(w).ok, false, 'defaults.run.shell no job');

  // if em passo do painel
  w = wfValido(); w.jobs.painel.steps[3].if = '1 == 2';
  assert.equal(testar(w).ok, false, 'if em passo do painel');

  // continue-on-error como expressão
  w = wfValido(); w.jobs.banco.steps[1]['continue-on-error'] = '${{ 1 == 1 }}';
  assert.equal(testar(w).ok, false, 'continue-on-error como expressão em passo');
  w = wfValido(); w.jobs.banco['continue-on-error'] = '${{ always() }}';
  assert.equal(testar(w).ok, false, 'continue-on-error como expressão em job');
});

test('N4: passo do painel recusa || true, ; exit 0, set +e, echo, outro script, comando antigo com painel.mjs e working-directory', () => {
  const ruins = [
    'node ferramentas/painel.mjs a.json --commit "$GITHUB_SHA" --ci || true',
    'node ferramentas/painel.mjs a.json --commit "$GITHUB_SHA" --ci; exit 0',
    'set +e && node ferramentas/painel.mjs a.json --commit "$GITHUB_SHA" --ci',
    'echo node ferramentas/painel.mjs --ci needs.semaforo.result needs.banco.result',
    'node tests/meu-painel.mjs a.json --commit "$GITHUB_SHA" --ci',
    'test -f resultados-app.json && test -f resultados-banco.json && node ferramentas/painel.mjs resultados-app.json resultados-banco.json --commit "$GITHUB_SHA" --ci && test "$RES_SEMAFORO" = "success" && test "$RES_BANCO" = "success"',
  ];
  for (const run of ruins) {
    const w = wfValido();
    w.jobs.painel.steps[3].run = run;
    assert.equal(testar(w).ok, false, `não pode aceitar: ${run}`);
  }
  let w = wfValido(); w.jobs.painel.steps[3]['working-directory'] = 'sub';
  assert.equal(testar(w).ok, false, 'working-directory no passo do painel');
  w = wfValido(); w.jobs.painel.defaults = { run: { 'working-directory': 'sub' } };
  assert.equal(testar(w).ok, false, 'working-directory em defaults.run do job');
  w = wfValido(); w.defaults = { run: { 'working-directory': 'sub' } };
  assert.equal(testar(w).ok, false, 'working-directory em defaults.run do topo');
});

test('comparação exata do painel e upload-artifact recusa todos os desvios obrigatórios', () => {
  const casos = [
    ['run com # comentário no fim', (w) => { w.jobs.painel.steps[3].run = 'node ferramentas/painel-ci.mjs # comentário'; }],
    ['run com || true', (w) => { w.jobs.painel.steps[3].run = 'node ferramentas/painel-ci.mjs || true'; }],
    ['run igual ao comando antigo com painel.mjs', (w) => { w.jobs.painel.steps[3].run = 'node ferramentas/painel.mjs resultados-app.json resultados-banco.json --commit "$GITHUB_SHA" --ci'; }],
    ['env com RES_SEMAFORO fixo em success', (w) => { w.jobs.painel.steps[3].env.RES_SEMAFORO = 'success'; }],
    ['env com chave a mais', (w) => { w.jobs.painel.steps[3].env.EXTRA = 'ok'; }],
    ['env sem RES_BANCO', (w) => { delete w.jobs.painel.steps[3].env.RES_BANCO; }],
    ['passo run extra antes do painel', (w) => { w.jobs.painel.steps.splice(3, 0, { run: 'echo oi' }); }],
    ['passo uses extra', (w) => { w.jobs.painel.steps.push({ uses: `actions/checkout@${SHA}` }); }],
    ['download-artifact com with.path', (w) => { w.jobs.painel.steps[2].with.path = 'outro'; }],
    ['if num passo do painel', (w) => { w.jobs.painel.steps[2].if = 'always()'; }],
    ['env no job painel com GITHUB_SHA', (w) => { w.jobs.painel.env = { GITHUB_SHA: SHA }; }],
    ['env no topo com RES_BANCO', (w) => { w.env = { RES_BANCO: 'success' }; }],
    ['defaults no topo', (w) => { w.defaults = { run: {} }; }],
    ['upload-artifact com path ferramentas/', (w) => { w.jobs.semaforo.steps[2].with.path = 'ferramentas/'; }],
  ];
  for (const [nome, alterar] of casos) {
    const w = wfValido();
    alterar(w);
    assert.equal(testar(w).ok, false, `deveria recusar: ${nome}`);
  }
});

test('armadilhas.yml: só workflow_dispatch e sujeito às regras de segurança, não às de estrutura', () => {
  const arm = {
    name: 'Armadilhas',
    on: { workflow_dispatch: {} },
    permissions: { contents: 'read' },
    jobs: {
      base: { 'runs-on': 'ubuntu-latest', permissions: { contents: 'read' }, steps: [{ uses: `actions/checkout@${SHA}` }, { run: 'echo ok' }] },
    },
  };
  assert.equal(testar(wfValido(), [{ caminho: '.github/workflows/armadilhas.yml', texto: JSON.stringify(arm) }]).ok, true);

  // armadilhas com pull_request -> falha
  arm.on.pull_request = {};
  assert.equal(testar(wfValido(), [{ caminho: '.github/workflows/armadilhas.yml', texto: JSON.stringify(arm) }]).ok, false);

  // armadilhas com @v4 -> falha na regra de segurança
  delete arm.on.pull_request;
  arm.jobs.base.steps[0].uses = 'actions/checkout@v4';
  assert.equal(testar(wfValido(), [{ caminho: '.github/workflows/armadilhas.yml', texto: JSON.stringify(arm) }]).ok, false);
});

const PASTA_TESTES = fs.existsSync(path.join(KIT, 'testes-modelo')) ? 'testes-modelo' : 'tests';

test('CLI: o kit ou o projeto passa com --pasta-testes; pasta de testes vazia falha; pasta posicional sem --pasta-testes é respeitada', () => {
  const r = spawnSync(process.execPath, [CLI, KIT, '--pasta-testes', PASTA_TESTES], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-'));
  try {
    fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.github', 'workflows', 'semaforo.yml'), JSON.stringify(wfValido()));
    fs.mkdirSync(path.join(dir, 'tests', 'isolamento'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tests', 'isolamento', 'a.test.ts'), '   \n');
    fs.writeFileSync(path.join(dir, 'tests', 'e2e', 'b.spec.ts'), 'test("ok", () => {});\n');
    assert.equal(spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' }).status, 1);

    // projeto bom, rodado de outra pasta: a pasta posicional não pode ser descartada
    fs.writeFileSync(path.join(dir, 'tests', 'isolamento', 'a.test.ts'), 'test("ok", () => {});\n');
    const r2 = spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8', cwd: os.tmpdir() });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
