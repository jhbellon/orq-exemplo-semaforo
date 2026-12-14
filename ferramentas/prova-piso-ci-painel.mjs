// Regras estritas do job "painel" no workflow semaforo.yml. Só módulos nativos do Node.

const CAMPOS_JOB_PAINEL = new Set(['name', 'runs-on', 'needs', 'if', 'permissions', 'steps']);
const CAMPOS_PASSO_PAINEL = new Set(['name', 'uses', 'with', 'run', 'env']);
const WITH_SETUP_NODE_ESPERADO = { 'node-version': '24' };
const WITH_DOWNLOAD_ESPERADO = { pattern: 'resultados-*', 'merge-multiple': true };
const ENV_PAINEL_ESPERADO = {
  RES_SEMAFORO: '${{ needs.semaforo.result }}',
  RES_BANCO: '${{ needs.banco.result }}',
};

export const ehObjetoSimples = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const temAlways = (v) => typeof v === 'string' && /^(?:always\s*\(\s*\)|\$\{\{\s*always\s*\(\s*\)\s*\}\})$/i.test(v.trim());

export function conferirObjetoExato(obj, esperado) {
  if (!ehObjetoSimples(obj)) return false;
  const chaves = Object.keys(obj);
  const chavesEsp = Object.keys(esperado);
  return chaves.length === chavesEsp.length
    && chavesEsp.every((k) => Object.prototype.hasOwnProperty.call(obj, k) && obj[k] === esperado[k]);
}

/** Confere a estrutura estrita do job "painel" no workflow semaforo.yml. */
export function conferirJobPainel(caminho, wf, problemas) {
  if (wf.defaults !== undefined) problemas.push(`${caminho}: "defaults" no topo do workflow não é permitido.`);
  const painel = wf.jobs?.painel;
  if (!painel) return;
  if (!ehObjetoSimples(painel)) {
    problemas.push(`${caminho} [job painel]: o job "painel" deve ser um objeto.`);
    return;
  }

  for (const campo of Object.keys(painel)) {
    if (!CAMPOS_JOB_PAINEL.has(campo)) {
      problemas.push(`${caminho} [job painel]: campo "${campo}" não é permitido no job "painel".`);
    }
  }
  if (painel['runs-on'] !== 'ubuntu-latest') {
    problemas.push(`${caminho} [job painel]: "runs-on" deve ser exatamente "ubuntu-latest".`);
  }

  const needs = Array.isArray(painel.needs) ? painel.needs : [painel.needs].filter(Boolean);
  if (!needs.includes('semaforo') || !needs.includes('banco')) {
    problemas.push(`${caminho}: o job "painel" precisa depender ("needs") de "semaforo" e "banco".`);
  }
  if (!temAlways(painel.if)) problemas.push(`${caminho}: o job "painel" precisa de "if: always()".`);

  const passos = painel.steps;
  if (!Array.isArray(passos) || passos.length !== 4) {
    problemas.push(`${caminho} [job painel]: o job "painel" tem de ter exatamente 4 passos (checkout, setup-node, download-artifact e painel-ci).`);
  }
  for (const passo of Array.isArray(passos) ? passos : []) {
    if (!ehObjetoSimples(passo)) {
      problemas.push(`${caminho} [job painel]: cada passo do painel deve ser um objeto.`);
      continue;
    }
    for (const campo of Object.keys(passo)) {
      if (!CAMPOS_PASSO_PAINEL.has(campo)) {
        problemas.push(`${caminho} [job painel]: campo "${campo}" não é permitido em passo do painel.`);
      }
    }
  }
  if (!Array.isArray(passos) || passos.length !== 4) return;

  const [p0, p1, p2, p3] = passos;
  const checkoutOk = typeof p0?.uses === 'string'
    && /^actions\/checkout@[0-9a-f]{40}$/i.test(p0.uses)
    && p0.with === undefined && p0.run === undefined && p0.env === undefined;
  if (!checkoutOk) {
    problemas.push(`${caminho} [job painel]: o 1º passo deve ser "actions/checkout@<SHA de 40>" sem "with", "run" ou "env".`);
  }

  const setupNodeOk = typeof p1?.uses === 'string'
    && /^actions\/setup-node@[0-9a-f]{40}$/i.test(p1.uses)
    && p1.run === undefined && p1.env === undefined
    && conferirObjetoExato(p1.with, WITH_SETUP_NODE_ESPERADO);
  if (!setupNodeOk) {
    problemas.push(`${caminho} [job painel]: o 2º passo deve ser "actions/setup-node@<SHA de 40>" com with exato { "node-version": "24" }.`);
  }

  const downloadOk = typeof p2?.uses === 'string'
    && /^actions\/download-artifact@[0-9a-f]{40}$/i.test(p2.uses)
    && p2.run === undefined && p2.env === undefined
    && conferirObjetoExato(p2.with, WITH_DOWNLOAD_ESPERADO);
  if (!downloadOk) {
    problemas.push(`${caminho} [job painel]: o 3º passo deve ser "actions/download-artifact@<SHA de 40>" com with exato { pattern: "resultados-*", merge-multiple: true }.`);
  }

  const painelOk = p3?.uses === undefined && p3?.with === undefined
    && typeof p3?.run === 'string' && p3.run.trim() === 'node ferramentas/painel-ci.mjs'
    && conferirObjetoExato(p3?.env, ENV_PAINEL_ESPERADO);
  if (!painelOk) {
    problemas.push(`${caminho} [job painel]: o 4º passo deve rodar exatamente "node ferramentas/painel-ci.mjs" com env exato de RES_SEMAFORO e RES_BANCO.`);
  }
}
