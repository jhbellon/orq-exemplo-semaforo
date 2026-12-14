// Padrões e validadores do filtro de dados pessoais. Só módulos nativos do Node.

/**
 * @param {string} digitos 11 dígitos, sem máscara
 * @returns {boolean}
 */
export function validarCpf(digitos) {
  if (!/^\d{11}$/.test(digitos) || /^(\d)\1{10}$/.test(digitos)) return false;
  for (const n of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(digitos[i]) * (n + 1 - i);
    const dv = ((soma * 10) % 11) % 10;
    if (dv !== Number(digitos[n])) return false;
  }
  return true;
}

/**
 * CNPJ numérico ou alfanumérico (IN RFB 2.229/2024): 12 primeiros caracteres 0-9A-Z,
 * 2 últimos dígitos. Valor do caractere = código ASCII - 48.
 * @param {string} chars 14 caracteres, sem máscara
 * @returns {boolean}
 */
export function validarCnpj(chars) {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(chars) || /^(.)\1{13}$/.test(chars)) return false;
  for (const n of [12, 13]) {
    let soma = 0;
    let peso = n - 7;
    for (let i = 0; i < n; i++) {
      soma += (chars.charCodeAt(i) - 48) * peso;
      peso = peso === 2 ? 9 : peso - 1;
    }
    const resto = soma % 11;
    const dv = resto < 2 ? 0 : 11 - resto;
    if (dv !== Number(chars[n])) return false;
  }
  return true;
}

// Separadores aceitos entre grupos de CPF/CNPJ: espaço, tabulação, U+00A0, ponto, hífen, meia-risca, travessão.
const SEP = '[ \\t\\u00A0.\\-\\u2013\\u2014]?';
export const REGEX_CNPJ = new RegExp(
  `(?<!\\d)\\d{2}${SEP}\\d{3}${SEP}\\d{3}(?:\\/|${SEP})\\d{4}${SEP}\\d{2}(?!\\d)`, 'g');
export const REGEX_CNPJ_ALFA = new RegExp(
  `(?<![0-9A-Za-z])[0-9A-Za-z]{2}${SEP}[0-9A-Za-z]{3}${SEP}[0-9A-Za-z]{3}(?:\\/|${SEP})[0-9A-Za-z]{4}${SEP}\\d{2}(?![0-9A-Za-z])`, 'g');
export const REGEX_CPF = new RegExp(`(?<!\\d)\\d{3}${SEP}\\d{3}${SEP}\\d{3}${SEP}\\d{2}(?!\\d)`, 'g');
export const REGEX_EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;

const NUM = '9?[\\s\\-\\u2013\\u2014]?\\d{4}[\\s\\-\\u2013\\u2014]?\\d{4}(?!\\d)'; // celular (com 9) ou fixo
export const REGEX_TELEFONES = [
  new RegExp(`(?<!\\d)\\(0?\\d{2}\\)\\s?${NUM}`, 'g'), // DDD entre parênteses, com ou sem zero
  new RegExp(`(?<!\\d)(?:\\+\\s?55|55)[\\s-]?\\(?0?\\d{2}\\)?[\\s-]?${NUM}`, 'g'), // com +55 ou 55, separado ou grudado
  new RegExp(`(?<!\\d)0?\\d{2}[\\s-]${NUM}`, 'g'), // DDD sem parênteses, separado por espaço ou hífen
];

export const REGEX_CHAVES = [
  /sk-[A-Za-z0-9_-]{20,}/g,
  /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /whsec_[A-Za-z0-9+\/=_-]{16,}/g,
  /sbp_[A-Za-z0-9]{20,}/g,
  /sb_secret_[A-Za-z0-9_-]{10,}/g,
  /\$aact_[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sntrys_[A-Za-z0-9+\/=_-]{20,}/g,
  /(?<![A-Za-z0-9_])re_(?=[A-Za-z0-9_]*\d)[A-Za-z0-9_]{24,}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /BEGIN [A-Z0-9 -]*PRIVATE KEY/g,
  /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:\/@'"]*:(?![<{$*])[^\s@'"\/]+@/g,
];

// Campo sensível (nome seguido de : ou =) com valor de 16+ caracteres sem espaço.
export const REGEX_CAMPO_SENSIVEL =
  /(?:asaas-access-token|access_?token|auth_?token|api_?key|client_?secret|secret|password|senha|token)["']?\s*[:=]\s*["']?([^\s"',;()<>{}\[\]]{16,})/gi;

/** Valor de campo sensível só vale se parecer segredo: tem dígito e não é referência a variável. */
export const pareceSegredo = (/** @type {string} */ v) =>
  /\d/.test(v) && !/^(?:process\.env|import\.meta|os\.environ|env\.|\$|%|\*+$)/i.test(v);

/** Marcador de exceção: comentário no FIM da linha. */
export const REGEX_MARCADOR_FIM = /(?:\/\/|#)\s*filtro:permitido\s*$/;
