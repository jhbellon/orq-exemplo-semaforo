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

/** Texto tem curinga de arquivo? */
export const temCuringa = (/** @type {string} */ s) => /[*?[{]/.test(s);

function globParaRegex(/** @type {string} */ g) {
  let r = '';
  for (const c of g) {
    if (c === '*') r += '[^/]*';
    else if (c === '?') r += '.';
    else if (c === '{') r += '(?:';
    else if (c === '}') r += ')';
    else if (c === ',') r += '|';
    else if (c === '[' || c === ']') r += c;
    else r += c.replace(/[.+^$()|\\]/g, '\\$&');
  }
  return new RegExp(`^${r}$`, 'i');
}

/**
 * Olha o último trecho do glob e diz se ele pode casar nome de segredo.
 * @param {string} glob
 * @returns {'nenhum'|'so-segredo'|'misto'}
 */
export function globPodeCasarSegredo(glob) {
  const ult = glob.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '';
  if (!ult) return 'nenhum';
  if (!temCuringa(ult)) return nomeEhSegredo(ult) ? 'so-segredo' : 'nenhum';
  let re;
  try { re = globParaRegex(ult); } catch { return 'misto'; } // glob estranho: trata como suspeito
  const seg = SEGREDO_AMOSTRA.some((n) => re.test(n));
  if (!seg) return 'nenhum';
  return COMUM_AMOSTRA.some((n) => re.test(n)) ? 'misto' : 'so-segredo';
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
