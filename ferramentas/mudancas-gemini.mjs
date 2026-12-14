// O que o Gemini mudou na cópia: apagar pela lista, montar o pacote (patch) e conferir antes de entregar. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ehCaminhoSegredo } from './caminho-segredo.mjs';
import { executar, leiturasDeTexto } from './filtro-dados-pessoais.mjs';

/** Git na cópia sem rodar nada que o Gemini possa ter plantado no .git (fsmonitor, ganchos). `vazia` é uma pasta vazia fora da cópia. */
const git = (cwd, args, vazia, opcoes = {}) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${vazia}`, ...args],
  { cwd, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, ...opcoes });
const normalizar = (t) => String(t ?? '').normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
const EXCLUIDOS = ['PEDIDO-GEMINI.txt', 'LISTA-DE-ARQUIVOS.txt', 'APAGAR.txt', 'node_modules/'];

/** Roda o filtro de dados pessoais num caminho sem escrever na tela. */
export function filtrar(caminho) {
  const antes = console.log;
  const linhas = [];
  console.log = (...a) => linhas.push(a.join(' '));
  let codigo;
  try { codigo = executar([caminho]); } finally { console.log = antes; }
  return { codigo, linhas };
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Resumo de .git/config, de tudo em .git/hooks e de tudo em .git/info (attributes, exclude...): o que o Gemini não pode mexer. */
export function fotografarGit(copia) {
  const g = path.join(copia, '.git');
  const ler = (p) => (fs.existsSync(p) ? sha(fs.readFileSync(p)) : null);
  const hooks = [];
  const andar = (d, rel) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) andar(path.join(d, e.name), r); else hooks.push(`${r}:${ler(path.join(d, e.name))}`);
    }
  };
  andar(path.join(g, 'hooks'), '');
  const info = [];
  const andarInfo = (d, rel) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) andarInfo(path.join(d, e.name), r); else info.push(`${r}:${ler(path.join(d, e.name))}`);
    }
  };
  andarInfo(path.join(g, 'info'), '');
  return { config: ler(path.join(g, 'config')), hooks: hooks.sort(), hooksExiste: fs.existsSync(path.join(g, 'hooks')), attributes: ler(path.join(g, 'info', 'attributes')), info: info.sort() };
}

/** Algum trecho do caminho (dentro da cópia) é link simbólico ou junção? */
function temLink(copia, rel) {
  let atual = copia;
  for (const p of rel.split('/')) {
    atual = path.join(atual, p);
    let st; try { st = fs.lstatSync(atual); } catch { return false; }
    if (st.isSymbolicLink()) return true;
  }
  return false;
}

/** Apaga na cópia os caminhos de APAGAR.txt. Tudo ou nada: qualquer linha ruim vira problema e nada é apagado. */
export function aplicarApagar(copia) {
  const arq = path.join(copia, 'APAGAR.txt');
  if (!fs.existsSync(arq)) return { apagados: [], problemas: [] };
  const raiz = path.resolve(copia);
  const alvos = []; const problemas = [];
  for (const bruta of fs.readFileSync(arq, 'utf8').split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha) continue;
    const norm = linha.replace(/\\/g, '/');
    const segs = norm.split('/').filter(Boolean);
    const completo = path.resolve(raiz, ...segs);
    if (path.isAbsolute(linha) || /^[A-Za-z]:/.test(linha) || norm.startsWith('/')) problemas.push(`APAGAR.txt: caminho absoluto recusado (${linha}).`);
    else if (segs.includes('..') || !(completo + path.sep).startsWith(raiz + path.sep) || completo === raiz) problemas.push(`APAGAR.txt: caminho fora da cópia recusado (${linha}).`);
    else if (segs.some((s) => s.toLowerCase() === '.git')) problemas.push(`APAGAR.txt: caminho dentro de .git recusado (${linha}).`);
    else if (segs.some((s) => s.includes(':') || /[. ]$/.test(s))) problemas.push(`APAGAR.txt: trecho de caminho inválido recusado (${linha}).`);
    else if (ehCaminhoSegredo(linha, { raiz })) problemas.push(`APAGAR.txt: arquivo de segredo recusado (${linha}).`);
    else if (temLink(raiz, segs.join('/'))) problemas.push(`APAGAR.txt: link ou junção recusado (${linha}).`);
    else alvos.push({ rel: segs.join('/'), completo });
  }
  if (problemas.length) return { apagados: [], problemas };
  const apagados = [];
  for (const a of alvos) {
    if (!fs.existsSync(a.completo)) continue;
    fs.rmSync(a.completo, { recursive: true, force: true });
    apagados.push(a.rel);
  }
  return { apagados, problemas };
}

/**
 * Diferença da cópia contra o commit inicial (`base`: o hash guardado antes da chamada, para o que o Gemini salvar na cópia não escapar). Os arquivos do pedido e node_modules ficam de fora (.git/info/exclude).
 * @returns {{ patch: string, patchBytes: Buffer, arquivos: { caminho: string, tipo: 'criado' | 'alterado' | 'apagado' }[] }}
 */
export function coletarMudancas(copia, { base = 'HEAD' } = {}) {
  const info = path.join(copia, '.git', 'info');
  const exc = path.join(info, 'exclude');
  for (const alvo of [path.join(copia, '.git'), info, exc]) {
    let st; try { st = fs.lstatSync(alvo); } catch { continue; } // ainda não existe: será criado por nós
    if (st.isSymbolicLink()) throw new Error(`Recusei: "${path.relative(copia, alvo).replace(/\\/g, '/')}" é um link simbólico ou junção; não escrevo por ele.`);
  }
  fs.mkdirSync(info, { recursive: true });
  const atual = fs.existsSync(exc) ? fs.readFileSync(exc, 'utf8') : '';
  fs.writeFileSync(exc, `${atual}${atual && !atual.endsWith('\n') ? '\n' : ''}${EXCLUIDOS.join('\n')}\n`);
  const vazia = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-hooks-vazia-'));
  try {
    git(copia, ['add', '-A'], vazia);
    const patchBytes = git(copia, ['diff', '--cached', '--binary', '--no-renames', '--no-ext-diff', '--no-textconv', base], vazia);
    const nomes = git(copia, ['diff', '--cached', '--name-status', '--no-renames', '--no-ext-diff', '--no-textconv', '-z', base], vazia, { encoding: 'utf8' }).split('\0').filter(Boolean);
    const arquivos = [];
    for (let i = 0; i + 1 < nomes.length; i += 2) {
      const tipo = { A: 'criado', M: 'alterado', D: 'apagado' }[nomes[i][0]] ?? 'alterado';
      arquivos.push({ caminho: nomes[i + 1], tipo });
    }
    return { patch: patchBytes.toString('utf8'), patchBytes, arquivos };
  } finally { fs.rmSync(vazia, { recursive: true, force: true }); }
}

const normCaminho = (p) => {
  const s = String(p ?? '').replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
};
const casa = (rel, itens) => {
  const r = normCaminho(rel);
  return itens.some((p) => { const q = normCaminho(p); return q !== '' && (q.endsWith('/') ? r.startsWith(q) : r === q || r.startsWith(`${q}/`)); });
};

/**
 * Problema: segredo, link, dado pessoal, texto protegido ou arquivo protegido mudado. Fora do escopo: só aviso.
 * @param {{ protegidos: string[], escopo?: string[], textosProtegidos?: string[] }} opcoes
 */
export function conferirMudancas(copia, arquivos, { protegidos, escopo = [], textosProtegidos = [] }) {
  const problemas = []; const avisos = [];
  const textos = textosProtegidos.map(normalizar);
  for (const { caminho, tipo } of arquivos) {
    if (casa(caminho, protegidos)) { problemas.push(`Arquivo protegido mudou (${tipo}): ${caminho}`); continue; }
    if (tipo !== 'apagado') {
      const completo = path.join(copia, ...caminho.split('/'));
      if (temLink(copia, caminho)) { problemas.push(`Link simbólico ou junção na mudança: ${caminho}`); continue; }
      if (ehCaminhoSegredo(caminho, { raiz: copia })) { problemas.push(`Arquivo de segredo na mudança: ${caminho}`); continue; }
      let buf;
      try { buf = fs.readFileSync(completo); } catch { problemas.push(`Não consegui ler o arquivo na mudança: ${caminho}`); continue; }
      if (buf.includes(0)) { problemas.push(`Arquivo binário não permitido no modo construir: ${caminho}`); continue; }
      const f = filtrar(completo);
      if (f.codigo !== 0) { problemas.push(`O filtro achou dado pessoal ou chave (ou não leu) em ${caminho}.`); continue; }
      if (textos.length) {
        if (leiturasDeTexto(buf).some((bruto) => { const t = normalizar(bruto); return textos.some((x) => t.includes(x)); })) {
          problemas.push(`A mudança traz texto protegido do projeto: ${caminho}`); continue;
        }
      }
    }
    if (escopo.length && !casa(caminho, escopo)) avisos.push(`Arquivo fora do escopo (${tipo}): ${caminho}`);
  }
  return { problemas, avisos };
}
