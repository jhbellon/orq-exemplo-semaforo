// Quais caminhos são segredo. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';

const nomeBase = (/** @type {string} */ c) => c.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? '';

/** Regra por nome de arquivo (sem olhar o disco). */
export function nomeEhSegredo(/** @type {string} */ base) {
  // O Windows ignora ponto e espaço no fim do nome e aceita ".env::$DATA".
  const b = base.toLowerCase().split(':')[0].replace(/[. ]+$/, '');
  if (!b || b === '.env.example') return false;
  return b === '.env' || b.startsWith('.env.') || b.endsWith('.env') || b === '.envrc' || b === '.npmrc'
    || /\.(pem|key|p12|pfx)$/.test(b) || b.startsWith('id_rsa') || b.startsWith('id_ed25519');
}

/**
 * @param {string} caminho
 * @param {{ raiz?: string }} [opcoes]
 * @returns {boolean}
 */
export function ehCaminhoSegredo(caminho, opcoes = {}) {
  if (typeof caminho !== 'string' || !caminho.trim()) return false;
  if (nomeEhSegredo(nomeBase(caminho.trim()))) return true;
  try {
    const real = fs.realpathSync(path.resolve(opcoes.raiz ?? process.cwd(), caminho.trim()));
    return nomeEhSegredo(nomeBase(real));
  } catch {
    return false; // não existe no disco: vale só o nome
  }
}

const SEGREDO_AMOSTRA = ['.env', '.env.local', 'x.env', '.envrc', 'a.pem', 'a.key', 'a.p12', 'a.pfx',
  'id_rsa', 'id_rsa.pub', 'id_ed25519', '.npmrc'];
const COMUM_AMOSTRA = ['a.txt', 'a.ts', 'README.md', '.env.example', 'x'];
// Nomes de segredo plausíveis (prefixos e sufixos comuns), para testar o glob "de trás para frente".
const PREFIXOS = ['', 'x', 'prod', 'cliente-', 'app.', 'chave_'];
const EXTENSOES = ['env', 'pem', 'key', 'p12', 'pfx'];
const SEGREDO_PLAUSIVEL = [...new Set([
  '.env', '.envrc', '.npmrc', 'id_rsa', 'id_rsa.pub', 'id_ed25519', 'id_ed25519.pub',
  ...['local', 'prod', 'production', 'development', 'dev', 'test', 'staging', 'x', 'a'].map((s) => `.env.${s}`),
  ...PREFIXOS.flatMap((p) => EXTENSOES.map((e) => `${p}.${e}`)),
  ...PREFIXOS.flatMap((p) => EXTENSOES.map((e) => `${p}x.${e}`)),
])].filter((n) => nomeEhSegredo(n));
const LIMITE_CANDIDATOS = 400;

/** Texto tem curinga de arquivo? */
export const temCuringa = (/** @type {string} */ s) => /[*?[{]/.test(s);

function globParaRegex(/** @type {string} */ g) {
  let r = '';
  let classe = false;
  for (const c of g) {
    if (classe) {
      if (c === ']') { classe = false; r += ']'; } else if (c === '!' && r.endsWith('[')) r += '^'; else r += c.replace(/[\\^]/g, '\\$&');
      continue;
    }
    if (c === '*') r += '[^/]*';
    else if (c === '?') r += '.';
    else if (c === '{') r += '(?:';
    else if (c === '}') r += ')';
    else if (c === ',') r += '|';
    else if (c === '[') { classe = true; r += '['; }
    else r += c.replace(/[.+^$()|\\\]]/g, '\\$&');
  }
  if (classe) throw new Error('classe aberta');
  return new RegExp(`^${r}$`, 'i');
}

/** Abre as chaves {a,b} em alternativas (com limite). */
function expandirChaves(/** @type {string} */ g, /** @type {number} */ limite = 64) {
  const ini = g.indexOf('{');
  if (ini < 0) return [g];
  let nivel = 0; let fim = -1;
  for (let i = ini; i < g.length; i++) {
    if (g[i] === '{') nivel++;
    else if (g[i] === '}' && --nivel === 0) { fim = i; break; }
  }
  if (fim < 0) return [g.replace('{', '')];
  const partes = []; let atual = ''; let n = 0;
  for (const c of g.slice(ini + 1, fim)) {
    if (c === '{') n++; else if (c === '}') n--;
    if (c === ',' && n === 0) { partes.push(atual); atual = ''; } else atual += c;
  }
  partes.push(atual);
  const saida = [];
  for (const p of partes) {
    for (const r of expandirChaves(g.slice(fim + 1), limite)) {
      for (const m of expandirChaves(p, limite)) { saida.push(g.slice(0, ini) + m + r); if (saida.length >= limite) return saida; }
    }
  }
  return saida;
}

/** Expansões plausíveis do glob: `*` vira '', 'x' ou 'prod'; `?` vira '', letra ou dígito; `[...]` vira cada caractere da classe. */
function candidatos(/** @type {string} */ g) {
  let lista = [''];
  for (let i = 0; i < g.length; i++) {
    let opcoes;
    const c = g[i];
    if (c === '*') { while (g[i + 1] === '*') i++; opcoes = ['', 'x', 'prod']; }
    else if (c === '?') opcoes = ['', 'a', '1'];
    else if (c === '[') {
      const fim = g.indexOf(']', i + 2);
      if (fim < 0) opcoes = ['['];
      else {
        let corpo = g.slice(i + 1, fim); i = fim;
        const nega = /^[!^]/.test(corpo); if (nega) corpo = corpo.slice(1);
        const chars = [];
        for (let k = 0; k < corpo.length && chars.length < 40; k++) {
          if (corpo[k + 1] === '-' && corpo[k + 2]) {
            for (let x = corpo.charCodeAt(k); x <= corpo.charCodeAt(k + 2) && chars.length < 40; x++) chars.push(String.fromCharCode(x));
            k += 2;
          } else chars.push(corpo[k]);
        }
        opcoes = nega ? ['x', '1'] : chars;
      }
    } else opcoes = [c];
    const nova = [];
    for (const l of lista) for (const o of opcoes) { if (nova.length < LIMITE_CANDIDATOS) nova.push(l + o); }
    lista = nova;
  }
  return lista;
}

/** A parte depois do último ponto literal tem curinga e pode virar uma extensão de segredo (env, pem, key, p12, pfx)? */
function extensaoComCuringaPodeSerSegredo(/** @type {string} */ alt) {
  const ponto = alt.lastIndexOf('.');
  if (ponto < 0) return false;
  const ext = alt.slice(ponto + 1);
  if (!/[?*[]/.test(ext)) return false;
  try {
    const re = globParaRegex(ext);
    return EXTENSOES.some((e) => re.test(e));
  } catch { return true; }
}

/**
 * Olha o último trecho do glob e diz se ele pode casar nome de segredo.
 * Suspeito se alguma expansão plausível dele é nome de segredo, ou se ele casa um nome de segredo plausível.
 * Glob negativo (começa com "!") é sempre suspeito (casa tudo menos o que está escrito).
 * @param {string} glob
 * @returns {'nenhum'|'so-segredo'|'misto'}
 */
export function globPodeCasarSegredo(glob) {
  const bruto = String(glob ?? '').trim();
  if (bruto.startsWith('!')) return 'misto';
  const ult = bruto.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '';
  if (!ult) return 'nenhum';
  if (!temCuringa(ult)) return nomeEhSegredo(ult) ? 'so-segredo' : 'nenhum';
  let achouSegredo = false;
  let tudoSegredo = true;
  let comum = false;
  let extensaoSuspeita = false;
  for (const alt of expandirChaves(ult)) {
    let re;
    try { re = globParaRegex(alt); } catch { return 'misto'; } // glob estranho: trata como suspeito
    if (extensaoComCuringaPodeSerSegredo(alt)) extensaoSuspeita = true;
    const cands = candidatos(alt);
    const forward = cands.filter((n) => nomeEhSegredo(n));
    const reverso = [...SEGREDO_AMOSTRA, ...SEGREDO_PLAUSIVEL].some((n) => re.test(n));
    if (forward.length || reverso) achouSegredo = true;
    if (forward.length !== cands.length) tudoSegredo = false;
    if (COMUM_AMOSTRA.some((n) => re.test(n))) comum = true;
  }
  if (!achouSegredo) return extensaoSuspeita ? 'misto' : 'nenhum';
  return tudoSegredo && !comum ? 'so-segredo' : 'misto';
}

/** A pasta (e o que há dentro dela) tem algum arquivo de segredo? Passou do limite: considera que tem. */
export function pastaTemSegredo(/** @type {string} */ dir, limite = 5000) {
  const fila = [dir];
  let vistos = 0;
  while (fila.length) {
    const atual = /** @type {string} */ (fila.pop());
    let itens;
    try { itens = fs.readdirSync(atual, { withFileTypes: true }); } catch { return true; }
    for (const it of itens) {
      if (++vistos > limite) return true;
      const cheio = path.join(atual, it.name);
      if (it.isDirectory()) {
        if (it.name !== 'node_modules' && it.name !== '.git') fila.push(cheio);
      } else if (nomeEhSegredo(it.name) || (it.isSymbolicLink() && ehCaminhoSegredo(cheio))) {
        return true;
      }
    }
  }
  return false;
}
