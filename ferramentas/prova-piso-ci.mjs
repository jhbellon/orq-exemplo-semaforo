// Prova do semáforo: piso de segurança e estrutura dos workflows do GitHub (seção 6.8). Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { conferirJobPainel, ehObjetoSimples, temAlways } from './prova-piso-ci-painel.mjs';

const RE_SHA = /@[0-9a-f]{40}$/i;
const RE_ENV_GLOBAL_PROIBIDO = /^(?:(?:BASH_ENV|ENV|NODE_OPTIONS)$|GITHUB_)/i;
const RE_ENV_TOPO_PROIBIDO = /^(?:(?:RES_SEMAFORO|RES_BANCO|BASH_ENV|ENV|NODE_OPTIONS)$|GITHUB_)/i;
const RE_UPLOAD_PATH = /^resultados-[a-z]+\.json$/;
const ehSempreFalso = (v) => v === false || /^(?:\$\{\{\s*)?false(?:\s*\}\})?$/i.test(String(v ?? '').trim());
const ehContinueOnError = (v) => v !== undefined && v !== false && String(v).trim().toLowerCase() !== 'false';

function conferirEnvProibido(env, local, regex, problemas) {
  if (env === undefined) return;
  if (!ehObjetoSimples(env)) { problemas.push(`${local}: "env" deve ser um objeto.`); return; }
  for (const chave of Object.keys(env)) {
    if (regex.test(chave)) {
      problemas.push(`${local}: "env" não pode definir "${chave}".`);
    }
  }
}

function nomesGatilhos(onVal) {
  if (typeof onVal === 'string') return [onVal];
  if (Array.isArray(onVal)) return onVal.map(String);
  if (onVal && typeof onVal === 'object') return Object.keys(onVal);
  return [];
}

function conferirPermissoes(perms, local, ehJobPainel, problemas) {
  if (perms === undefined) { problemas.push(`${local}: falta o campo "permissions".`); return; }
  if (typeof perms === 'string') {
    problemas.push(`${local}: permissions "${perms}" não é permitido; declare cada permissão explicitamente (read ou none).`);
    return;
  }
  if (!perms || typeof perms !== 'object' || Array.isArray(perms)) {
    problemas.push(`${local}: "permissions" deve ser um objeto.`);
    return;
  }
  for (const [chave, valor] of Object.entries(perms)) {
    if (valor === 'read' || valor === 'none') continue;
    if (ehJobPainel && chave === 'pull-requests' && valor === 'write') continue;
    problemas.push(`${local}: permissão "${chave}: ${valor}" não é permitida (só read ou none; pull-requests: write só no job painel).`);
  }
}

function conferirSeguranca(caminho, wf, problemas) {
  conferirPermissoes(wf.permissions, `${caminho} (topo)`, false, problemas);
  conferirEnvProibido(wf.env, `${caminho} (topo)`, RE_ENV_TOPO_PROIBIDO, problemas);
  const gatilhos = nomesGatilhos(wf.on);
  if (gatilhos.includes('pull_request_target')) {
    problemas.push(`${caminho}: gatilho proibido "pull_request_target".`);
  }
  if (wf?.defaults?.run?.shell !== undefined) {
    problemas.push(`${caminho}: "defaults.run.shell" não é permitido.`);
  }
  if (wf?.defaults?.run?.['working-directory'] !== undefined) {
    problemas.push(`${caminho}: "defaults.run.working-directory" não é permitido.`);
  }
  const jobs = wf.jobs;
  if (!jobs || typeof jobs !== 'object' || Array.isArray(jobs)) {
    problemas.push(`${caminho}: falta a seção "jobs".`);
    return;
  }
  for (const [id, job] of Object.entries(jobs)) {
    const loc = `${caminho} [job ${id}]`;
    conferirPermissoes(job?.permissions, loc, id === 'painel', problemas);
    conferirEnvProibido(job?.env, loc, RE_ENV_GLOBAL_PROIBIDO, problemas);
    if (job?.defaults?.run?.shell !== undefined) problemas.push(`${loc}: "defaults.run.shell" não é permitido.`);
    if (job?.defaults?.run?.['working-directory'] !== undefined) problemas.push(`${loc}: "defaults.run.working-directory" não é permitido.`);
    if (ehSempreFalso(job?.if)) problemas.push(`${loc}: condição "if" sempre falsa.`);
    if (ehContinueOnError(job?.['continue-on-error'])) problemas.push(`${loc}: "continue-on-error" ativo ou em expressão não é permitido.`);
    if (typeof job?.uses === 'string' && !RE_SHA.test(job.uses)) problemas.push(`${loc}: "uses" sem SHA completo de 40 caracteres (${job.uses}).`);
    conferirEnvProibido(job?.container?.env, `${loc} (container)`, RE_ENV_GLOBAL_PROIBIDO, problemas);
    if (ehObjetoSimples(job?.services)) {
      for (const [nomeSrv, srv] of Object.entries(job.services)) {
        conferirEnvProibido(srv?.env, `${loc} (service ${nomeSrv})`, RE_ENV_GLOBAL_PROIBIDO, problemas);
      }
    }
    for (const passo of job?.steps ?? []) {
      conferirEnvProibido(passo?.env, `${loc} (passo)`, RE_ENV_GLOBAL_PROIBIDO, problemas);
      if (typeof passo?.uses === 'string' && !RE_SHA.test(passo.uses)) {
        problemas.push(`${loc}: ação sem SHA completo de 40 caracteres (${passo.uses}).`);
      }
      if (ehSempreFalso(passo?.if)) problemas.push(`${loc}: passo com "if" sempre falso.`);
      if (ehContinueOnError(passo?.['continue-on-error'])) problemas.push(`${loc}: passo com "continue-on-error" ativo ou em expressão.`);
    }
  }
}

function conferirEstruturaSemaforo(caminho, wf, projeto, problemas) {
  const onVal = wf.on;
  const gatilhos = nomesGatilhos(onVal);
  if (!gatilhos.includes('pull_request')) problemas.push(`${caminho}: falta o gatilho "pull_request".`);
  const pushCfg = onVal && typeof onVal === 'object' && !Array.isArray(onVal) ? onVal.push : undefined;
  const temPushMain = gatilhos.includes('push')
    && (!pushCfg || !Array.isArray(pushCfg.branches) || pushCfg.branches.includes('main'));
  if (!temPushMain) problemas.push(`${caminho}: falta o gatilho "push" na branch "main".`);
  // Filtros que fariam o semáforo deixar de rodar na main ou em PRs (S7).
  for (const gatilho of ['push', 'pull_request']) {
    const cfg = onVal && typeof onVal === 'object' && !Array.isArray(onVal) ? onVal[gatilho] : undefined;
    if (!cfg || typeof cfg !== 'object') continue;
    for (const filtro of ['branches-ignore', 'paths', 'paths-ignore', 'tags', 'tags-ignore']) {
      if (Object.hasOwn(cfg, filtro)) problemas.push(`${caminho}: o gatilho "${gatilho}" não pode ter o filtro "${filtro}" (o semáforo precisa rodar em toda mudança).`);
    }
  }

  const jobs = wf.jobs ?? {};
  for (const obrigatorio of ['semaforo', 'banco', 'painel']) {
    const j = jobs[obrigatorio];
    if (!j) { problemas.push(`${caminho}: falta o job obrigatório "${obrigatorio}".`); continue; }
    const temRun = (j.steps ?? []).some((s) => typeof s?.run === 'string' && s.run.trim() !== '');
    if (!temRun) problemas.push(`${caminho}: o job "${obrigatorio}" não tem nenhum passo "run".`);
  }

  conferirJobPainel(caminho, wf, problemas);

  let viuUpload = false;
  for (const [id, job] of Object.entries(jobs)) {
    for (const passo of job?.steps ?? []) {
      const usaUpload = typeof passo?.uses === 'string' && /upload-artifact/i.test(passo.uses);
      const caminhoArq = String(passo?.with?.path ?? '');
      if (usaUpload || /resultados/i.test(caminhoArq)) {
        viuUpload = true;
        if (!temAlways(passo?.if)) problemas.push(`${caminho} [job ${id}]: passo de envio de resultados precisa de "if: always()".`);
      }
      if (usaUpload) {
        const rawPath = passo?.with?.path;
        const linhas = typeof rawPath === 'string' ? rawPath.split(/\r?\n/) : [];
        if (linhas.length === 0 || !linhas.every((l) => RE_UPLOAD_PATH.test(l))) {
          problemas.push(`${caminho} [job ${id}]: passo de envio (upload-artifact) só pode enviar arquivos no formato "resultados-<letras>.json".`);
        }
      }
    }
  }
  if (!viuUpload) problemas.push(`${caminho}: falta passo de envio dos resultados-*.json com "if: always()".`);

  const jobGitleaks = Object.values(jobs).find((j) => (j?.steps ?? []).some((s) => /gitleaks|ci-app/i.test(String(s?.run ?? '')))) ?? jobs.semaforo;
  if (jobGitleaks) {
    const checkoutCompleto = (jobGitleaks.steps ?? []).some((s) => typeof s?.uses === 'string' && /actions\/checkout@/i.test(s.uses) && s?.with?.['fetch-depth'] === 0);
    if (!checkoutCompleto) problemas.push(`${caminho}: o job que roda o gitleaks precisa de checkout com "fetch-depth: 0".`);
  }

  for (const sub of ['isolamento', 'e2e']) {
    if (!projeto.temArquivoTeste(sub)) {
      problemas.push(`Falta arquivo *.test.* ou *.spec.* com conteúdo em ${projeto.pastaTestes}/${sub}/.`);
    }
  }
}

/** Confere todos os workflows contra o piso da seção 6.8. */
export function conferirPisoCi(arquivos, projeto) {
  const problemas = [];
  let viuSemaforo = false;
  for (const { caminho, texto } of arquivos) {
    const base = path.basename(caminho).toLowerCase();
    let wf;
    try { wf = JSON.parse(texto); } catch {
      problemas.push(`${caminho}: workflow fora do formato do kit (deve ser JSON válido).`);
      continue;
    }
    if (!wf || typeof wf !== 'object' || Array.isArray(wf)) {
      problemas.push(`${caminho}: workflow fora do formato do kit.`);
      continue;
    }
    conferirSeguranca(caminho, wf, problemas);
    if (base === 'semaforo.yml' || base === 'semaforo.yaml') {
      viuSemaforo = true;
      conferirEstruturaSemaforo(caminho, wf, projeto, problemas);
    } else if (base === 'armadilhas.yml' || base === 'armadilhas.yaml') {
      const g = nomesGatilhos(wf.on);
      if (g.length !== 1 || g[0] !== 'workflow_dispatch') {
        problemas.push(`${caminho}: armadilhas.yml só pode ter o gatilho "workflow_dispatch".`);
      }
    }
  }
  if (!viuSemaforo) problemas.push('Falta o workflow .github/workflows/semaforo.yml.');
  return { ok: problemas.length === 0, problemas };
}

function temTesteEmPasta(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
  const pilha = [dir];
  while (pilha.length) {
    const atual = pilha.pop();
    for (const e of fs.readdirSync(atual, { withFileTypes: true })) {
      const full = path.join(atual, e.name);
      if (e.isDirectory()) pilha.push(full);
      else if (e.isFile() && /\.(?:test|spec)\.[^.]+$/i.test(e.name) && fs.readFileSync(full, 'utf8').trim() !== '') return true;
    }
  }
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const idxPasta = args.indexOf('--pasta-testes');
  const pastaTestes = idxPasta >= 0 ? args[idxPasta + 1] : 'tests';
  const raiz = path.resolve(args.find((a, i) => !a.startsWith('--') && (idxPasta < 0 || i !== idxPasta + 1)) ?? '.');
  try {
    const dirWf = path.join(raiz, '.github', 'workflows');
    if (!fs.existsSync(dirWf)) {
      console.log('Falta a pasta .github/workflows.');
      process.exitCode = 1;
    } else {
      const arquivos = fs.readdirSync(dirWf).filter((n) => /\.ya?ml$/i.test(n)).map((n) => ({
        caminho: `.github/workflows/${n}`,
        texto: fs.readFileSync(path.join(dirWf, n), 'utf8'),
      }));
      const r = conferirPisoCi(arquivos, {
        pastaTestes,
        temArquivoTeste: (sub) => temTesteEmPasta(path.join(raiz, pastaTestes, sub)),
      });
      if (r.ok) {
        console.log('Piso de segurança e estrutura do CI conferidos.');
        process.exitCode = 0;
      } else {
        for (const p of r.problemas) console.log(p);
        process.exitCode = 1;
      }
    }
  } catch (e) {
    console.error(`Não consegui conferir o piso do CI: ${e.message}`);
    process.exitCode = 2;
  }
}
