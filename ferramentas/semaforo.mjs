// Motor do semáforo por perfis (local, ci-app, ci-banco). Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PERFIS_VALIDOS = new Set(['local', 'ci-app', 'ci-banco']);

/** No perfil ci-app também rodam as provas local. */
function entraNoPerfil(provaPerfil, perfilAtual) {
  if (perfilAtual === 'ci-app') return provaPerfil === 'local' || provaPerfil === 'ci-app';
  return provaPerfil === perfilAtual;
}

/** Resolve npm/npx para `node <npm-cli.js>` sem shell (evita EINVAL com .cmd no Node 24 do Windows). */
export function resolverComando(prog, args = []) {
  if (prog === 'npm' || prog === 'npx') {
    const cli = prog === 'npx' ? 'npx-cli.js' : 'npm-cli.js';
    const base = path.dirname(process.execPath);
    const achado = [
      path.join(base, 'node_modules', 'npm', 'bin', cli),
      path.join(base, '..', 'lib', 'node_modules', 'npm', 'bin', cli),
    ].find((c) => fs.existsSync(c));
    if (achado) return { bin: process.execPath, args: [achado, ...args] };
  }
  return { bin: prog, args };
}

function executarComando(comando) {
  const [prog, ...args] = comando;
  const { bin, args: argsResolvidos } = resolverComando(prog, args);
  const r = spawnSync(bin, argsResolvidos, { encoding: 'utf8', shell: false, maxBuffer: 32 * 1024 * 1024 });
  const saida = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim();
  return { codigo: r.status, erro: r.error?.message, saida };
}

/**
 * Troca por *** o valor de cada variável secreta que exista no ambiente (valor com 6 caracteres ou mais)
 * e qualquer palavra que comece com "canario-". Não deixa segredo ir parar em frase, artefato ou painel.
 */
export function ocultarSegredos(texto, nomes = [], env = process.env) {
  let saida = String(texto ?? '');
  const valores = (Array.isArray(nomes) ? nomes : [])
    .map((n) => env?.[n])
    .filter((v) => typeof v === 'string' && v.length >= 6)
    .sort((a, b) => b.length - a.length);
  for (const v of valores) saida = saida.split(v).join('***');
  return saida.replace(/canario-\S*/gi, '***');
}

function primeiraLinha(texto) {
  return String(texto ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
}

// A frase de uma prova que falhou: a primeira linha de erro (ERROR/Error/erro, ou SQLSTATE), porque avisos e logs
// costumam vir antes do erro de verdade. Sem linha de erro, vale a primeira linha.
const LINHA_DE_ERRO = /^\[?(error|erro)\b|sqlstate/i;
function fraseDaFalha(texto) {
  const linhas = String(texto ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return linhas.find((l) => LINHA_DE_ERRO.test(l)) ?? linhas[0] ?? '';
}

/**
 * Roda as provas de um perfil, respeitando `dependeDe` e `seFalhar`.
 * @param {Array<{ id: string, titulo: string, comando: string[], seFalhar: 'vermelho'|'amarelo', perfil: string, dependeDe?: string[] }>} provas
 * @param {{ perfil: string, variaveisSecretas?: string[], env?: object, executar?: (cmd: string[]) => { codigo: number|null, erro?: string, saida?: string } }} opcoes
 */
export function rodarProvas(provas, { perfil, executar = executarComando, variaveisSecretas = [], env = process.env }) {
  if (!PERFIS_VALIDOS.has(perfil)) throw new Error(`Perfil inválido: "${perfil}". Use local, ci-app ou ci-banco.`);
  if (!Array.isArray(provas) || provas.length === 0) throw new Error('Configuração sem provas cadastradas.');
  const resultados = [];
  const porId = new Map();

  for (const p of provas) {
    let res;
    if (!entraNoPerfil(p.perfil, perfil)) {
      res = { id: p.id, titulo: p.titulo, perfil: p.perfil, cor: 'pendente', frase: 'roda no GitHub' };
    } else {
      const depRuim = (p.dependeDe ?? []).find((d) => porId.get(d)?.cor !== 'verde');
      if (depRuim) {
        res = { id: p.id, titulo: p.titulo, perfil: p.perfil, cor: 'bloqueada', frase: `não rodou porque ${depRuim} falhou` };
      } else {
        const r = executar(p.comando);
        if (r.erro || r.codigo === null || r.codigo === undefined || (r.codigo !== 0 && r.codigo !== 1)) {
          const detalhe = r.erro ?? (primeiraLinha(r.saida) || `código ${r.codigo ?? 'desconhecido'}`);
          res = { id: p.id, titulo: p.titulo, perfil: p.perfil, cor: 'vermelho', frase: `não consegui rodar: ${detalhe}` };
        } else if (r.codigo === 0) {
          res = { id: p.id, titulo: p.titulo, perfil: p.perfil, cor: 'verde', frase: 'ok' };
        } else {
          res = { id: p.id, titulo: p.titulo, perfil: p.perfil, cor: p.seFalhar === 'amarelo' ? 'amarelo' : 'vermelho', frase: fraseDaFalha(r.saida) || 'falhou' };
        }
      }
    }
    res = { ...res, frase: ocultarSegredos(res.frase, variaveisSecretas, env) };
    resultados.push(res);
    porId.set(p.id, res);
  }
  return resultados;
}

function commitAtual(cwd) {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch { return 'sem-commit'; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pega = (flag) => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : undefined; };
  const perfil = pega('--perfil');
  const saida = pega('--saida');
  const arqConfig = pega('--config') ?? 'semaforo.config.json';
  if (!perfil || !saida) {
    console.error('Uso: node ferramentas/semaforo.mjs --perfil local|ci-app|ci-banco --saida <arquivo.json> [--config semaforo.config.json]');
    process.exitCode = 2;
  } else {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.resolve(arqConfig), 'utf8'));
      const resultados = rodarProvas(cfg.provas ?? [], { perfil, variaveisSecretas: cfg.variaveisSecretas ?? [] });
      const registro = { perfil, commit: commitAtual(process.cwd()), data: new Date().toISOString(), resultados };
      fs.mkdirSync(path.dirname(path.resolve(saida)), { recursive: true });
      fs.writeFileSync(path.resolve(saida), JSON.stringify(registro, null, 2) + '\n', 'utf8');
      const falhou = resultados.some((r) => r.cor === 'vermelho' || r.cor === 'bloqueada');
      console.log(`Semáforo (${perfil}): ${resultados.filter((r) => r.cor === 'verde').length} verde(s), ${resultados.filter((r) => r.cor === 'amarelo').length} amarelo(s), ${resultados.filter((r) => r.cor === 'vermelho' || r.cor === 'bloqueada').length} vermelho/bloqueada(s), ${resultados.filter((r) => r.cor === 'pendente').length} pendente(s).`);
      process.exitCode = falhou ? 1 : 0;
    } catch (e) {
      console.error(`Não consegui rodar o semáforo: ${e.message}`);
      process.exitCode = 2;
    }
  }
}
