import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wfValido, testar } from './auxiliar-piso-ci-teste.mjs';

const KIT = fileURLToPath(new URL('..', import.meta.url));

test('S7: filtros branches-ignore, paths, paths-ignore e tags em push e pull_request do semaforo.yml reprovam', () => {
  const casos = [
    ['pull_request', 'branches-ignore', ['main']],
    ['pull_request', 'paths', ['docs/**']],
    ['pull_request', 'paths-ignore', ['**.md']],
    ['pull_request', 'tags', ['v*']],
    ['push', 'branches-ignore', ['main']],
    ['push', 'paths', ['src/**']],
    ['push', 'paths-ignore', ['docs/**']],
    ['push', 'tags', ['v*']],
  ];
  for (const [gatilho, filtro, valor] of casos) {
    const wf = wfValido();
    wf.on[gatilho] = { ...wf.on[gatilho], [filtro]: valor };
    const r = testar(wf);
    assert.equal(r.ok, false, `${gatilho}.${filtro} deveria reprovar`);
    assert.match(r.problemas.join('\n'), new RegExp(`${gatilho}.*${filtro}`));
  }
  // o exemplo do relatório: branches-ignore no PR e tags no push
  const wf = wfValido();
  wf.on = { pull_request: { 'branches-ignore': ['main'] }, push: { tags: ['v*'] } };
  assert.equal(testar(wf).ok, false);
  // sem filtros (ou só "branches") continua passando
  assert.equal(testar(wfValido()).ok, true);
  const ok = wfValido();
  ok.on.pull_request = { branches: ['main'] };
  assert.equal(testar(ok).ok, true);
});

test('S7: o semaforo.yml do kit e o armadilhas.yml da bancada seguem passando no piso', () => {
  const raiz = path.resolve(KIT, '..');
  const lerWf = (p) => ({ caminho: `.github/workflows/${path.basename(p)}`, texto: fs.readFileSync(p, 'utf8') });
  const semaforo = lerWf(path.join(KIT, '.github', 'workflows', 'semaforo.yml'));
  const wf = JSON.parse(semaforo.texto);
  for (const g of ['push', 'pull_request']) {
    for (const f of ['branches-ignore', 'paths', 'paths-ignore', 'tags']) assert.equal(wf.on[g]?.[f], undefined, `${g}.${f}`);
  }
  const arm = path.join(raiz, 'bancada', 'armadilhas', 'armadilhas.yml');
  if (fs.existsSync(arm)) {
    const w = JSON.parse(fs.readFileSync(arm, 'utf8'));
    assert.deepEqual(Object.keys(w.on), ['workflow_dispatch']);
  }
});

test('I4: no armadilhas.yml, a base falha com prova não verde, o diagnóstico fica no fim e o gitleaks e o supabase estão fixados', (t) => {
  // No Orquestrador o arquivo está na bancada; no projeto de exemplo, em .github/workflows. Sem nenhum dos dois, não há o que conferir.
  const arm = [path.join(path.resolve(KIT, '..'), 'bancada', 'armadilhas', 'armadilhas.yml'), path.join(KIT, '.github', 'workflows', 'armadilhas.yml')].find((c) => fs.existsSync(c));
  if (!arm) { t.skip('sem armadilhas.yml neste projeto'); return; }
  const w = JSON.parse(fs.readFileSync(arm, 'utf8'));
  const passos = w.jobs.base.steps;
  const nomes = passos.map((s) => s.name);
  const iBanco = nomes.indexOf('Rodar provas ci-banco, sem armadilha');
  const iExige = nomes.findIndex((n) => /^Falhar se alguma prova da base não ficou verde/i.test(n));
  const iMostrar = nomes.indexOf('Mostrar as provas que não ficaram verdes');
  assert.ok(iBanco >= 0 && iExige > iBanco, 'passo que exige tudo verde vem depois dos dois semáforos');
  assert.equal(iMostrar, nomes.length - 1, 'o diagnóstico é o último passo do job base');
  assert.equal(passos[iMostrar].if, 'always()');
  const exige = passos[iExige];
  assert.notEqual(exige.if, 'always()');
  assert.match(exige.run, /^node -e /);
  assert.match(exige.run, /process\.exit\(1\)|exitCode\s*=\s*1/);
  assert.match(exige.run, /resultados-app\.json/);
  assert.match(exige.run, /resultados-banco\.json/);
  assert.match(exige.run, /'verde'/);
  assert.match(exige.run, /'pendente'/);
  const cli = (j) => JSON.stringify(w.jobs[j].steps.filter((s) => /setup-cli/.test(s.uses ?? '')));
  for (const j of ['base', 'bancos']) {
    assert.doesNotMatch(cli(j), /latest/, `${j}: supabase/setup-cli sem "latest"`);
    assert.match(cli(j), /"version":"3\.6\.0"/);
  }
  const gl = passos.find((s) => /gitleaks/i.test(s.name ?? ''));
  assert.match(gl.run, /sha256sum -c/);
  assert.match(gl.run, /551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb/);
  assert.ok(gl.run.indexOf('sha256sum -c') < gl.run.indexOf('tar -xzf'), 'confere o sha256 antes de abrir o pacote');
});
