import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { conferirPisoCi } from './prova-piso-ci.mjs';

const CLI = fileURLToPath(new URL('./prova-piso-ci.mjs', import.meta.url));
const KIT = fileURLToPath(new URL('..', import.meta.url));
const SHA = 'a'.repeat(40);
const PROJ_OK = { pastaTestes: 'tests', temArquivoTeste: () => true };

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

const testar = (obj) => conferirPisoCi(
  [{ caminho: '.github/workflows/semaforo.yml', texto: JSON.stringify(obj) }],
  PROJ_OK,
);

test('prova-piso-ci: recusa brechas de env global, campos do job painel, checkout com with e setup-node com with extra', () => {
  const casos = [
    ['BASH_ENV no env de um passo do job semaforo', (w) => { w.jobs.semaforo.steps[1].env = { BASH_ENV: 'scripts/falso.sh' }; }],
    ['NODE_OPTIONS no env do job banco', (w) => { w.jobs.banco.env = { NODE_OPTIONS: '--require ./falso.cjs' }; }],
    ['ENV no env do topo do workflow', (w) => { w.env = { ENV: 'scripts/falso.sh' }; }],
    ['GITHUB_PATH no env de um passo do job banco', (w) => { w.jobs.banco.steps[1].env = { GITHUB_PATH: '/tmp/falso' }; }],
    ['container no job painel', (w) => { w.jobs.painel.container = 'node:24'; }],
    ['services no job painel', (w) => { w.jobs.painel.services = { db: { image: 'postgres:16' } }; }],
    ['runs-on self-hosted no job painel', (w) => { w.jobs.painel['runs-on'] = 'self-hosted'; }],
    ['env no job painel', (w) => { w.jobs.painel.env = { QUALQUER: '1' }; }],
    ['checkout do painel com with.repository', (w) => { w.jobs.painel.steps[0].with = { repository: 'outro/repo' }; }],
    ['checkout do painel com with.ref', (w) => { w.jobs.painel.steps[0].with = { ref: 'outra-branch' }; }],
    ['setup-node do painel com with extra', (w) => { w.jobs.painel.steps[1].with = { 'node-version': '24', 'registry-url': 'https://exemplo.invalido' }; }],
  ];

  for (const [nome, alterar] of casos) {
    const w = wfValido();
    alterar(w);
    const r = testar(w);
    assert.equal(r.ok, false, `deveria recusar: ${nome}`);
  }
});

test('prova-piso-ci: aceita wfValido() e o semaforo.yml real do kit', () => {
  const rMem = testar(wfValido());
  assert.equal(rMem.ok, true, rMem.problemas.join(' | '));
  const pastaTestes = fs.existsSync(path.join(KIT, 'testes-modelo')) ? 'testes-modelo' : 'tests';
  const rCli = spawnSync(process.execPath, [CLI, KIT, '--pasta-testes', pastaTestes], { encoding: 'utf8' });
  assert.equal(rCli.status, 0, rCli.stdout + rCli.stderr);
});

test('prova-piso-ci: recusa env proibido em container e em services do job', () => {
  const casos = [
    ['BASH_ENV em banco.container.env', (w) => { w.jobs.banco.container = { image: 'node:24', env: { BASH_ENV: 'x.sh' } }; }],
    ['ENV em banco.services.db.env', (w) => { w.jobs.banco.services = { db: { image: 'postgres:16', env: { ENV: 'x.sh' } } }; }],
  ];
  for (const [nome, alterar] of casos) {
    const w = wfValido();
    alterar(w);
    assert.equal(testar(w).ok, false, `deveria recusar: ${nome}`);
  }
});

test('prova-piso-ci: nomes de env inocentes passam e os exatos continuam recusados', () => {
  for (const nome of ['ENVIRONMENT', 'NODE_OPTIONS_EXTRA']) {
    const w = wfValido();
    w.jobs.semaforo.steps[1].env = { [nome]: 'valor' };
    const r = testar(w);
    assert.equal(r.ok, true, `${nome} deveria passar: ${r.problemas.join(' | ')}`);
  }
  for (const nome of ['BASH_ENV', 'NODE_OPTIONS', 'GITHUB_TOKEN_X', 'bash_env']) {
    const w = wfValido();
    w.jobs.semaforo.steps[1].env = { [nome]: 'valor' };
    assert.equal(testar(w).ok, false, `${nome} deveria ser recusado`);
  }
});
