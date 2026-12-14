// Verifica se a passagem de turno está limpa: nada solto no git fora do que o ESTADO.md declara.
// Só módulos nativos do Node.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const TITULO_PENDENTES = '## Pendentes não gravados';

/** @param {string} caminho @returns {string} */
const normalizar = (caminho) => caminho.replace(/\\/g, '/');

/**
 * Lê a saída de `git status --porcelain=v1 -z -uall` (-uall lista cada arquivo novo, mesmo em pasta nova).
 * Na renomeação ou cópia, devolve o caminho novo e o antigo.
 * @param {string} saida
 * @returns {string[]}
 */
export function lerStatusZ(saida) {
  const partes = saida.split('\0');
  const caminhos = [];
  for (let i = 0; i < partes.length; i++) {
    const entrada = partes[i];
    if (entrada.length < 4) continue;
    caminhos.push(entrada.slice(3));
    if (/[RC]/.test(entrada.slice(0, 2)) && i + 1 < partes.length && partes[i + 1] !== '') {
      caminhos.push(partes[++i]);
    }
  }
  return caminhos;
}

/**
 * Lê os itens "- caminho" da seção "Pendentes não gravados" do ESTADO.md.
 * @param {string} textoEstado
 * @returns {string[]}
 */
export function lerPendentes(textoEstado) {
  const pendentes = [];
  let dentro = false;
  let cerca = null; // marcador do bloco de código aberto (``` ou ~~~)
  for (const linha of textoEstado.split(/\r?\n/)) {
    const abre = /^\s{0,3}(`{3,}|~{3,})/.exec(linha);
    if (cerca) {
      // fecha só com a mesma cerca, comprimento >= ao da abertura e nada além de espaços depois
      const fecha = /^\s{0,3}(`{3,}|~{3,})[ \t]*$/.exec(linha);
      if (fecha && fecha[1][0] === cerca[0] && fecha[1].length >= cerca.length) cerca = null;
      continue;
    }
    if (abre) {
      cerca = abre[1];
      continue;
    }
    if (/^\s{0,3}#{1,6}(\s|$)/.test(linha)) {
      dentro = linha.trim() === TITULO_PENDENTES;
      continue;
    }
    const m = dentro ? /^\s*[-*]\s+(.+?)\s*$/.exec(linha) : null;
    if (m) pendentes.push(m[1].replace(/^`(.*)`$/, '$1'));
  }
  return pendentes;
}

/**
 * @param {string[]} caminhos caminhos alterados segundo o git
 * @param {string[]} pendentes caminhos declarados no ESTADO.md
 * @param {string} [arquivoEstado] o próprio arquivo de estado: não precisa se declarar (pode ser absoluto)
 * @param {string} [raiz] raiz do repositório, para tornar relativo um arquivoEstado absoluto
 * @returns {{ valida: boolean, naoDeclarados: string[] }}
 */
export function verificarPassagem(caminhos, pendentes, arquivoEstado, raiz) {
  const declarados = new Set(pendentes.map(normalizar));
  let proprio = arquivoEstado ? normalizar(arquivoEstado).replace(/^\.\//, '') : null;
  if (proprio && raiz && /^(?:[A-Za-z]:)?\//.test(proprio)) {
    const base = normalizar(raiz).replace(/\/+$/, '') + '/';
    if (proprio.toLowerCase().startsWith(base.toLowerCase())) proprio = proprio.slice(base.length);
  }
  const naoDeclarados = caminhos.filter((c) => normalizar(c) !== proprio && !declarados.has(normalizar(c)));
  return { valida: naoDeclarados.length === 0, naoDeclarados };
}

/** @param {string[]} args @returns {number} */
function executarCli(args) {
  const arquivo = args[0] ?? 'docs/projeto/ESTADO.md';
  let texto;
  let saida;
  try {
    texto = fs.readFileSync(arquivo, 'utf8');
  } catch (erro) {
    console.error(`Não consegui ler "${arquivo}": ${erro.message}`);
    return 1;
  }
  try {
    saida = execFileSync('git', ['status', '--porcelain=v1', '-z', '-uall'], { encoding: 'utf8' });
  } catch (erro) {
    console.error(`Não consegui consultar o git: ${erro.message}`);
    return 1;
  }
  let raiz;
  try {
    raiz = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  } catch (erro) {
    console.error(`Não consegui descobrir a raiz do git: ${erro.message}`);
    return 1;
  }
  const resultado = verificarPassagem(lerStatusZ(saida), lerPendentes(texto), arquivo, raiz);
  if (resultado.valida) {
    console.log('Passagem válida: nada solto.');
    return 0;
  }
  console.log('Passagem inválida. Grave ou declare como pendente:');
  for (const c of resultado.naoDeclarados) console.log(`- ${c}`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = executarCli(process.argv.slice(2));
}
