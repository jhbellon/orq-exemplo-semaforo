// Filtro de dados pessoais e chaves. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  validarCpf, validarCnpj, REGEX_CNPJ, REGEX_CNPJ_ALFA, REGEX_CPF, REGEX_EMAIL, REGEX_TELEFONES,
  REGEX_CHAVES, REGEX_CAMPO_SENSIVEL, REGEX_MARCADOR_FIM, pareceSegredo,
} from './padroes-dados-pessoais.mjs';

/**
 * @typedef {{ tipo: 'cpf'|'cnpj'|'email'|'telefone'|'chave', linha: number, trecho: string }} Achado
 */

export class ErroLeitura extends Error {
  /** @param {string} mensagem */
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroLeitura';
  }
}

const DOMINIOS_RESERVADOS = new Set(['example.com', 'example.org', 'example.net']);
const LIMITE_BYTES = 2 * 1024 * 1024;
const MASCARA_CNPJ = /^[0-9A-Za-z]{2}\.[0-9A-Za-z]{3}\.[0-9A-Za-z]{3}\/[0-9A-Za-z]{4}-\d{2}$/;
export const PASTAS_PULADAS = new Set(['.git', 'node_modules', '_backup_skills_originais', '.next', '.vercel', 'dist', 'coverage']);
const EXT_TEXTO = new Set('.md .txt .json .js .mjs .cjs .ts .tsx .jsx .csv .log .yaml .yml .env .sql .html .css .ps1 .sh .xml .toml .ini .pem .key .crt .cer'.split(' '));

export { validarCpf, validarCnpj };

/** @param {string} s */
const mascarar = (s) => s.slice(0, 3) + '***';

/**
 * Procura dados pessoais e chaves no texto.
 * @param {string} texto
 * @param {{ permitirMarcador?: boolean }} [opcoes] marcador só vale com true (CLI: só em *.test.*)
 * @returns {Achado[]}
 */
export function encontrarDadosPessoais(texto, opcoes = {}) {
  /** @type {Achado[]} */
  const achados = [];
  const linhas = texto.split(/\r\n|\n|\r/);
  linhas.forEach((conteudo, idx) => {
    if (opcoes.permitirMarcador && REGEX_MARCADOR_FIM.test(conteudo)) return;
    const linha = idx + 1;
    /** @type {Array<[number, number]>} */
    const usados = [];
    const livre = (/** @type {number} */ ini, /** @type {number} */ fim) =>
      !usados.some(([a, b]) => ini < b && fim > a);
    const add = (/** @type {Achado['tipo']} */ tipo, /** @type {RegExpMatchArray} */ m) => {
      const ini = m.index ?? 0;
      const fim = ini + m[0].length;
      if (!livre(ini, fim)) return false;
      usados.push([ini, fim]);
      achados.push({ tipo, linha, trecho: mascarar(m[0]) });
      return true;
    };
    for (const re of [REGEX_CNPJ, REGEX_CNPJ_ALFA])
      for (const m of conteudo.matchAll(re)) {
        // minúscula só com a máscara oficial: sem ela, palavras como "escalonados160" viram falso alarme
        if (/[a-z]/.test(m[0]) && !MASCARA_CNPJ.test(m[0])) continue;
        if (validarCnpj(m[0].replace(/[^0-9A-Za-z]/g, '').toUpperCase())) add('cnpj', m);
      }
    for (const m of conteudo.matchAll(REGEX_CPF))
      if (validarCpf(m[0].replace(/\D/g, ''))) add('cpf', m);
    // chaves antes do e-mail: URL com usuario:senha@host não vira e-mail
    for (const re of REGEX_CHAVES) for (const m of conteudo.matchAll(re)) add('chave', m);
    for (const m of conteudo.matchAll(REGEX_CAMPO_SENSIVEL)) if (pareceSegredo(m[1])) add('chave', m);
    for (const m of conteudo.matchAll(REGEX_EMAIL))
      if (!DOMINIOS_RESERVADOS.has(m[1].toLowerCase())) add('email', m);
    for (const re of REGEX_TELEFONES) for (const m of conteudo.matchAll(re)) add('telefone', m);
  });
  return achados;
}

/**
 * Decodifica UTF-8, UTF-8 com BOM e UTF-16 LE/BE com BOM.
 * @param {Buffer} buf
 * @param {string} caminho
 * @returns {string}
 */
function decodificar(buf, caminho) {
  try {
    if (buf[0] === 0xff && buf[1] === 0xfe) {
      if ((buf.length - 2) % 2 !== 0) throw new Error('tamanho ímpar');
      return buf.subarray(2).toString('utf16le');
    }
    if (buf[0] === 0xfe && buf[1] === 0xff) {
      if ((buf.length - 2) % 2 !== 0) throw new Error('tamanho ímpar');
      return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
    }
    const util = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? buf.subarray(3) : buf;
    return new TextDecoder('utf-8', { fatal: true }).decode(util);
  } catch {
    throw new ErroLeitura(`Não consegui ler: ${caminho}`);
  }
}

/**
 * Lê um arquivo de texto. Lança ErroLeitura se não conseguir.
 * @param {string} caminho
 * @returns {string}
 */
export function lerTexto(caminho) {
  let buf;
  try {
    buf = fs.readFileSync(caminho);
  } catch {
    throw new ErroLeitura(`Não consegui ler: ${caminho}`);
  }
  return decodificar(buf, caminho);
}

/** @param {Buffer} buf */
const temBomUtf16 = (buf) =>
  (buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff);

/** @param {Buffer} buf */
const temBomUtf32 = (buf) =>
  (buf[0] === 0xff && buf[1] === 0xfe && buf[2] === 0 && buf[3] === 0) ||
  (buf[0] === 0 && buf[1] === 0 && buf[2] === 0xfe && buf[3] === 0xff);

/** @param {string} arq */
const extensaoDeTexto = (arq) => {
  const nome = path.basename(arq).toLowerCase();
  const ext = path.extname(nome);
  return nome.startsWith('.env') || ext === '' || EXT_TEXTO.has(ext);
};

/**
 * Todas as leituras plausíveis do conteúdo como texto (para procurar um texto dentro dele):
 * UTF-8 e Latin-1 crus, mais a decodificação do filtro (BOM UTF-8 e UTF-16 LE/BE) e UTF-16 sem BOM.
 * @param {Buffer} buf
 * @returns {string[]}
 */
export function leiturasDeTexto(buf) {
  const lista = [buf.toString('utf8'), buf.toString('latin1')];
  try { lista.push(decodificar(buf, '')); } catch { /* não é texto com BOM válido */ }
  const sem = utf16SemBom(buf);
  if (sem !== null) lista.push(sem);
  return lista;
}

/**
 * UTF-16 sem BOM: os nulos precisam ser claramente maioria numa só paridade de posição.
 * @param {Buffer} buf
 * @returns {string | null} texto, ou null se não parecer UTF-16
 */
function utf16SemBom(buf) {
  if (buf.length % 2 !== 0) return null;
  let pares = 0, impares = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 0) (i % 2 ? impares++ : pares++);
  const nulos = pares + impares;
  if (nulos < buf.length * 0.25) return null;
  if (impares >= nulos * 0.9) return buf.toString('utf16le');
  if (pares >= nulos * 0.9) return Buffer.from(buf).swap16().toString('utf16le');
  return null;
}

/**
 * Lista arquivos a verificar; caminhos que não existem viram erro.
 * @param {string[]} entradas
 * @returns {{ arquivos: string[], ilegiveis: string[] }}
 */
function listar(entradas) {
  /** @type {string[]} */ const arquivos = [];
  /** @type {string[]} */ const ilegiveis = [];
  const visitar = (/** @type {string} */ p) => {
    let st;
    try { st = fs.statSync(p); } catch { ilegiveis.push(p); return; }
    if (st.isDirectory()) {
      let nomes;
      try { nomes = fs.readdirSync(p); } catch { ilegiveis.push(p); return; }
      for (const n of nomes.sort()) if (!PASTAS_PULADAS.has(n)) visitar(path.join(p, n));
    } else if (st.isFile()) arquivos.push(p);
  };
  entradas.forEach(visitar);
  return { arquivos, ilegiveis };
}

/**
 * Roda o filtro e devolve o código de saída.
 * @param {string[]} entradas
 * @returns {number}
 */
export function executar(entradas) {
  const { arquivos, ilegiveis } = listar(entradas);
  /** @type {string[]} */ const saida = [];
  for (const arq of arquivos) {
    let buf;
    try {
      if (fs.statSync(arq).size > LIMITE_BYTES) { saida.push(`Pulado (maior que 2 MB, confira à mão): ${arq}`); continue; }
      buf = fs.readFileSync(arq);
    } catch { ilegiveis.push(arq); continue; }
    let texto;
    if (buf.includes(0)) {
      if (temBomUtf32(buf)) { ilegiveis.push(arq); continue; }
      if (temBomUtf16(buf)) {
        try { texto = decodificar(buf, arq); } catch { ilegiveis.push(arq); continue; }
      } else if (extensaoDeTexto(arq)) {
        texto = utf16SemBom(buf) ?? undefined;
        if (texto === undefined) { ilegiveis.push(arq); continue; }
      } else continue; // imagem, pdf, zip etc.
    } else {
      try { texto = decodificar(buf, arq); } catch { ilegiveis.push(arq); continue; }
    }
    const permitirMarcador = /\.test\./.test(path.basename(arq));
    for (const a of encontrarDadosPessoais(texto, { permitirMarcador }))
      saida.push(`${arq}:${a.linha} · ${a.tipo} · ${a.trecho}`);
  }
  if (saida.length) console.log(saida.join('\n'));
  if (ilegiveis.length) {
    for (const i of ilegiveis) console.log(`Não consegui ler: ${i}`);
    return 2;
  }
  if (saida.length) return 1;
  console.log('Nenhum dado pessoal ou chave encontrado.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const entradas = process.argv.slice(2);
  if (!entradas.length) {
    console.log('Uso: node filtro-dados-pessoais.mjs <caminho...>');
    process.exitCode = 2;
  } else {
    process.exitCode = executar(entradas);
  }
}
