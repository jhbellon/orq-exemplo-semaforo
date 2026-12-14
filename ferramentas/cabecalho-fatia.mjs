// Leitura, validação e escrita do cabeçalho da fatia (seção 6.3 do desenho). Só módulos nativos do Node.

export const ESTADOS = ['ORDEM', 'EM_CONSTRUCAO', 'SEMAFORO', 'CORRECAO', 'REVISAO',
  'CORRECAO_POS_REVISAO', 'REVISAO_PONTUAL', 'AGUARDANDO_REVISAO', 'CONCLUIDA', 'PARADA'];

/**
 * @typedef {{ id: string, estado: string, critica: boolean, temas: string[], correcoesAntes: number,
 *   emergenciaUsada: boolean, correcoesDepois: number, amarelos: number, degradadaAutorizada: boolean }} Fatia
 */

export class ErroLeitura extends Error {
  /** @param {string} mensagem */
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroLeitura';
  }
}

export const CAMPOS = ['id', 'estado', 'critica', 'temas', 'correcoesAntes', 'emergenciaUsada',
  'correcoesDepois', 'amarelos', 'degradadaAutorizada'];

export const TEMAS_CRITICOS = ['login', 'rls', 'banco', 'segredo', 'dinheiro', 'fiscal', 'dado-pessoal', 'semaforo'];
const TEMAS_NAO_CRITICOS = ['tela', 'texto', 'acessibilidade', 'desempenho', 'outro'];
export const TEMAS_SEM_DEGRADADA = ['login', 'rls', 'dinheiro', 'fiscal', 'semaforo'];

/** @param {string} t */
const semAcento = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const SINONIMOS = new Map([
  ['sessao', 'login'], ['autenticacao', 'login'], ['auth', 'login'],
  ['permissoes-banco', 'rls'],
  ['migracao', 'banco'], ['politicas', 'banco'],
  ['service_role', 'segredo'], ['chave', 'segredo'],
  ['pagamento', 'dinheiro'], ['cobranca', 'dinheiro'], ['pix', 'dinheiro'],
  ['nfse', 'fiscal'], ['nota-fiscal', 'fiscal'],
  ['lgpd', 'dado-pessoal'], ['pii', 'dado-pessoal'],
]);

/**
 * Nome canônico do tema (minúsculas, sem acento, sinônimo resolvido), ou null se for desconhecido.
 * @param {string} tema @returns {string | null}
 */
export function normalizarTema(tema) {
  const t = semAcento(tema.trim());
  const canonico = SINONIMOS.get(t) ?? t;
  return [...TEMAS_CRITICOS, ...TEMAS_NAO_CRITICOS].includes(canonico) ? canonico : null;
}

/**
 * Confere as regras entre os campos. Devolve a lista de problemas (vazia = coerente).
 * @param {Fatia} f @returns {string[]}
 */
export function problemasDaFatia(f) {
  const p = [];
  const criticoPorTema = f.temas.some((t) => TEMAS_CRITICOS.includes(semAcento(t)));
  if (criticoPorTema && !f.critica) p.push('Tema crítico exige "critica: sim".');
  if (f.correcoesAntes < 0 || f.correcoesAntes > 2) p.push(`"correcoesAntes" deve ficar entre 0 e 2 (veio ${f.correcoesAntes}).`);
  if (f.emergenciaUsada && f.correcoesAntes !== 2) p.push('"emergenciaUsada: sim" só vale com "correcoesAntes: 2".');
  if (f.correcoesDepois !== 0 && f.correcoesDepois !== 1) p.push(`"correcoesDepois" deve ser 0 ou 1 (veio ${f.correcoesDepois}).`);
  if (['REVISAO', 'AGUARDANDO_REVISAO', 'CORRECAO_POS_REVISAO', 'REVISAO_PONTUAL'].includes(f.estado) && !f.critica) {
    p.push(`O estado ${f.estado} exige "critica: sim".`);
  }
  if (['CORRECAO_POS_REVISAO', 'REVISAO_PONTUAL'].includes(f.estado) && f.correcoesDepois !== 1) {
    p.push(`O estado ${f.estado} exige "correcoesDepois: 1".`);
  }
  if (f.estado === 'CONCLUIDA' && f.critica && f.amarelos > 0) {
    p.push(`Fatia crítica concluída não pode ter amarelos pendentes (veio ${f.amarelos}).`);
  }
  if (f.degradadaAutorizada && f.temas.some((t) => TEMAS_SEM_DEGRADADA.includes(semAcento(t)))) {
    p.push('"degradadaAutorizada: sim" é proibida com tema login, rls, dinheiro, fiscal ou semaforo.');
  }
  return p;
}

/**
 * @param {string} texto
 * @returns {{ valores: Map<string, string>, linhas: string[], fim: number, eol: string }}
 */
function separarCabecalho(texto) {
  const eol = texto.includes('\r\n') ? '\r\n' : '\n';
  const linhas = texto.replace(/^﻿/, '').split(/\r?\n/);
  if (linhas[0].trim() !== '---') throw new ErroLeitura('Cabeçalho da fatia ausente: o arquivo deve começar com "---".');
  const fim = linhas.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (fim === -1) throw new ErroLeitura('Cabeçalho da fatia sem a linha "---" de fechamento.');
  const valores = new Map();
  for (const linha of linhas.slice(1, fim)) {
    if (linha.trim() === '') continue;
    const m = /^([A-Za-z][A-Za-z0-9]*):[ \t]*(.*?)\s*$/.exec(linha);
    if (!m) throw new ErroLeitura(`Linha inválida no cabeçalho da fatia: "${linha.trim()}". Cada linha deve ser "chave: valor" (listas e recuos não são aceitos).`);
    if (!CAMPOS.includes(m[1])) throw new ErroLeitura(`Campo desconhecido no cabeçalho da fatia: ${m[1]}.`);
    if (valores.has(m[1])) throw new ErroLeitura(`Campo repetido no cabeçalho da fatia: ${m[1]}.`);
    valores.set(m[1], m[2]);
  }
  return { valores, linhas, fim, eol };
}

/** @param {string} campo @param {string} v */
function lerBool(campo, v) {
  if (v === 'sim') return true;
  if (v === 'nao') return false;
  throw new ErroLeitura(`Valor inválido em "${campo}": use sim ou nao (veio "${v}").`);
}

/** @param {string} campo @param {string} v */
function lerNumero(campo, v) {
  if (!/^\d+$/.test(v)) throw new ErroLeitura(`Valor inválido em "${campo}": use um número inteiro de 0 para cima (veio "${v}").`);
  return Number(v);
}

/** @param {string} bruto @returns {string[]} */
function lerTemas(bruto) {
  if (/[\[\]"'`;]/.test(bruto)) {
    throw new ErroLeitura(`Valor inválido em "temas": use nomes separados por vírgula, sem colchetes, aspas ou ponto e vírgula (veio "${bruto}").`);
  }
  const temas = [];
  for (const item of bruto.split(',').map((t) => t.trim()).filter(Boolean)) {
    const canonico = normalizarTema(item);
    if (!canonico) {
      throw new ErroLeitura(`Tema "${item}" fora do vocabulário. Use: ${[...TEMAS_CRITICOS, ...TEMAS_NAO_CRITICOS].join(', ')}.`);
    }
    if (!temas.includes(canonico)) temas.push(canonico);
  }
  return temas;
}

/**
 * Lê o cabeçalho da fatia. Nunca assume valores: o que faltar ou estiver errado é recusado.
 * @param {string} texto
 * @returns {Fatia}
 */
export function lerFatia(texto) {
  const { valores } = separarCabecalho(texto);
  const obter = (campo) => {
    if (!valores.has(campo)) throw new ErroLeitura(`Campo ausente no cabeçalho da fatia: ${campo}.`);
    return valores.get(campo);
  };
  const id = obter('id');
  if (id === '') throw new ErroLeitura('O campo "id" do cabeçalho da fatia está vazio.');
  const estado = obter('estado');
  if (!ESTADOS.includes(estado)) throw new ErroLeitura(`Estado inválido: ${estado}.`);
  // A ordem das leituras define qual campo ausente é apontado primeiro.
  const critica = lerBool('critica', obter('critica'));
  const correcoesAntes = lerNumero('correcoesAntes', obter('correcoesAntes'));
  const emergenciaUsada = lerBool('emergenciaUsada', obter('emergenciaUsada'));
  const correcoesDepois = lerNumero('correcoesDepois', obter('correcoesDepois'));
  const amarelos = lerNumero('amarelos', obter('amarelos'));
  const degradadaAutorizada = lerBool('degradadaAutorizada', obter('degradadaAutorizada'));
  const temas = lerTemas(obter('temas'));
  const fatia = { id, estado, critica, temas, correcoesAntes, emergenciaUsada, correcoesDepois, amarelos, degradadaAutorizada };
  const problemas = problemasDaFatia(fatia);
  if (problemas.length) throw new ErroLeitura(`Cabeçalho da fatia incoerente: ${problemas.join(' ')}`);
  return fatia;
}

const sn = (b) => (b ? 'sim' : 'nao');

/**
 * Reescreve o cabeçalho e acrescenta "- registro" ao fim da seção "## Histórico".
 * @param {string} texto
 * @param {Fatia} fatia
 * @param {string} registro
 * @returns {string}
 */
export function escreverFatia(texto, fatia, registro) {
  const { linhas, fim, eol } = separarCabecalho(texto);
  const cabecalho = ['---', `id: ${fatia.id}`, `estado: ${fatia.estado}`, `critica: ${sn(fatia.critica)}`,
    `temas: ${fatia.temas.join(', ')}`, `correcoesAntes: ${fatia.correcoesAntes}`,
    `emergenciaUsada: ${sn(fatia.emergenciaUsada)}`, `correcoesDepois: ${fatia.correcoesDepois}`,
    `amarelos: ${fatia.amarelos}`, `degradadaAutorizada: ${sn(fatia.degradadaAutorizada)}`, '---'];
  const corpo = linhas.slice(fim + 1);
  const ini = corpo.findIndex((l) => l.trim() === '## Histórico');
  if (ini === -1) {
    while (corpo.length && corpo[corpo.length - 1].trim() === '') corpo.pop();
    corpo.push('', '## Histórico', `- ${registro}`, '');
  } else {
    let fimSecao = corpo.findIndex((l, i) => i > ini && /^##\s/.test(l));
    if (fimSecao === -1) fimSecao = corpo.length;
    let pos = fimSecao;
    while (pos > ini + 1 && corpo[pos - 1].trim() === '') pos--;
    corpo.splice(pos, 0, `- ${registro}`);
    if (pos === corpo.length - 1) corpo.push('');
  }
  return [...cabecalho, ...corpo].join(eol);
}
