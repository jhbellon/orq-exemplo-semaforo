// Análise de comandos de terminal: segredo, envio ao GitHub, código embutido. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { ehCaminhoSegredo, globPodeCasarSegredo, temCuringa } from './caminho-segredo.mjs';

const nega = (/** @type {string} */ motivo) => ({ decisao: /** @type {const} */ ('negar'), motivo });
const pergunta = (/** @type {string} */ motivo) => ({ decisao: /** @type {const} */ ('perguntar'), motivo });
const LIBERA = { decisao: /** @type {const} */ ('permitir'), motivo: 'Comando sem risco conhecido.' };

const CLIENTES_HTTP = new Set(['curl', 'wget', 'invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm']);
const LEITORES = new Set(['cat', 'type', 'gc', 'get-content', 'head', 'tail', 'less', 'more', 'cp', 'copy', 'copy-item',
  'mv', 'move', 'move-item', 'xxd', 'od', 'strings', 'sed', 'awk', 'grep', 'rg', 'select-string', 'findstr', 'base64', 'tee']);
const ENVOLTORIOS = new Set(['env', 'command', 'call', 'start', 'start-process', 'nohup', 'time', 'exec', 'sudo', 'xargs', 'nice']);
const OPCOES_GIT_COM_VALOR = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix']);
const MUDA_DIRETORIO = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd', 'popd']);
const NOME_SUBCOMANDO = /^[a-z][a-z0-9-]*$/;

/** Separa em subcomandos (; & | quebra de linha e parênteses) e palavras, respeitando aspas. */
export function varrer(/** @type {string} */ texto) {
  /** @type {string[][]} */ const subs = [];
  /** @type {string[]} */ let args = [];
  let atual = '';
  let tem = false;
  /** @type {string|null} */ let aspa = null;
  const fimPalavra = () => { if (tem) args.push(atual); atual = ''; tem = false; };
  const fimSub = () => { fimPalavra(); if (args.length) subs.push(args); args = []; };
  for (const c of texto) {
    if (aspa) { if (c === aspa) aspa = null; else atual += c; continue; }
    if (c === '"' || c === "'") { aspa = c; tem = true; continue; }
    if (';\n\r|&()`'.includes(c)) { fimSub(); continue; }
    if (/\s/.test(c)) { fimPalavra(); continue; }
    atual += c;
    tem = true;
  }
  fimSub();
  return subs;
}

/** Nome do executável: sem pasta, sem extensão, em minúsculas. */
export const nomeExe = (/** @type {string} */ p) =>
  (p.split(/[<>]/)[0] ?? '').replace(/\\/g, '/').split('/').pop().toLowerCase()
    .replace(/^[({$@!]+/, '').replace(/\.(exe|cmd|bat|ps1)$/, '');

const palavrasSegredo = (/** @type {string[]} */ args) =>
  args.flatMap((a) => a.split(/[<>=:,]/)).map((p) => p.trim()).filter(Boolean);
const achatar = (/** @type {string[]} */ args) =>
  args.join(' ').split(/[\s"'`,;()<>=:|&{}[\]]+/).filter((t) => t && t !== 'process.env');

/** Diretório em que os caminhos relativos do comando valem (muda com cd, Set-Location e pushd). */
function novoEstado() {
  const base = process.cwd();
  return { cwd: base, base, desconhecido: false };
}

/** Vale o diretório atual da análise e também o da partida (um subshell "(cd x; ...)" não deixa o cd valer fora dele). */
function acharSegredo(/** @type {string[]} */ palavras, /** @type {{cwd:string, base:string}} */ estado = novoEstado()) {
  return palavras.find((p) => ehCaminhoSegredo(p, { raiz: estado.cwd }) || (estado.cwd !== estado.base && ehCaminhoSegredo(p, { raiz: estado.base })));
}

/** Acompanha o cd: muda o diretório da análise ou marca que ele não dá para saber. */
function aplicarMudancaDeDiretorio(/** @type {string} */ exe, /** @type {string[]} */ args, /** @type {{cwd:string, desconhecido:boolean}} */ estado) {
  const alvo = exe === 'popd' ? undefined : args.slice(1).filter((a) => !/^\/d$/i.test(a)).find((a) => !a.startsWith('-'));
  if (!alvo || /[$%~`*?]/.test(alvo)) { estado.desconhecido = true; return; }
  const absoluto = path.isAbsolute(alvo) || /^[A-Za-z]:/.test(alvo);
  let novo = path.resolve(estado.cwd, alvo);
  try { novo = fs.realpathSync(novo); } catch { /* ainda não existe: vale o caminho escrito */ }
  estado.cwd = novo;
  if (absoluto) estado.desconhecido = false;
}

/**
 * Posição do ")" que fecha uma substituição, a partir do texto logo depois do "(".
 * Respeita aspas simples, aspas duplas (com $(...) aninhado), barra invertida e parênteses de dentro. -1 se não fechar.
 */
function acharFechamento(/** @type {string} */ texto, /** @type {number} */ inicio) {
  for (let i = inicio; i < texto.length; i++) {
    const c = texto[i];
    if (c === '\\') { i++; continue; }
    if (c === ')') return i;
    if (c === '(') { i = acharFechamento(texto, i + 1); if (i < 0) return -1; continue; }
    if (c === "'") { i = texto.indexOf("'", i + 1); if (i < 0) return -1; continue; }
    if (c === '"') {
      let fechou = false;
      for (i++; i < texto.length; i++) {
        const d = texto[i];
        if (d === '\\') { i++; continue; }
        if (d === '"') { fechou = true; break; }
        if (d === '$' && texto[i + 1] === '(') { i = acharFechamento(texto, i + 2); if (i < 0) return -1; }
      }
      if (!fechou) return -1;
    }
  }
  return -1;
}

/** Acha $(...), <(...) e crases dentro de aspas duplas (o shell expande ali). Aspas simples não expandem. */
function substituicoesEntreAspas(/** @type {string} */ texto) {
  /** @type {string[]} */ const itens = [];
  /** @type {string|null} */ let aspa = null;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspa === "'") { if (c === "'") aspa = null; continue; }
    if (aspa === '"') {
      if (c === '\\' && '"$`\\'.includes(texto[i + 1] ?? '')) { i++; continue; }
      if (c === '"') { aspa = null; continue; }
      if ((c === '$' || c === '<') && texto[i + 1] === '(') {
        const j = acharFechamento(texto, i + 2);
        if (j < 0) return { itens, falhou: true };
        itens.push(texto.slice(i + 2, j));
        i = j;
      } else if (c === '`') {
        const j = texto.indexOf('`', i + 1);
        if (j > i) { itens.push(texto.slice(i + 1, j)); i = j; } // crase sem par: escape do PowerShell
      }
      continue;
    }
    if (c === '"' || c === "'") aspa = c;
  }
  return { itens, falhou: false };
}

const prefixoDe = (/** @type {string} */ a, /** @type {string} */ nome, /** @type {number} */ min) => a.length >= min && nome.startsWith(a);
const decodificarBase64 = (/** @type {string} */ b64) => {
  try { return Buffer.from(b64, 'base64').toString('utf16le'); } catch { return ''; } // o PowerShell usa UTF-16
};

/** Código do PowerShell: -Command (qualquer prefixo), -EncodedCommand (qualquer prefixo) ou o primeiro argumento solto. */
function codigoPowershell(/** @type {string[]} */ args) {
  const COM_VALOR = [['executionpolicy', 2], ['windowstyle', 1], ['inputformat', 1], ['outputformat', 1], ['version', 1],
    ['configurationname', 3], ['workingdirectory', 2], ['settingsfile', 3], ['psconsolefile', 2]];
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    const m = /^-([a-z]+)(?:[:=]([\s\S]*))?$/i.exec(a);
    if (!m) {
      if (a.startsWith('-')) continue;
      return { texto: args.slice(i).join(' '), shell: true }; // argumento solto = comando
    }
    const nome = m[1].toLowerCase();
    const colado = m[2];
    if (prefixoDe(nome, 'file', 1)) return null; // -File: o resto é o script e os argumentos dele
    if (prefixoDe(nome, 'command', 1) && nome[0] === 'c') return { texto: [colado, ...args.slice(i + 1)].filter((x) => x !== undefined).join(' '), shell: true };
    if (nome === 'ec' || prefixoDe(nome, 'encodedcommand', 1)) return { texto: decodificarBase64(colado ?? args[i + 1] ?? ''), shell: true };
    if (colado === undefined && COM_VALOR.some(([n, min]) => prefixoDe(nome, /** @type {string} */ (n), /** @type {number} */ (min)))) i++;
  }
  return null;
}

/** Código embutido: devolve o texto de dentro e se dá para olhar como comando de terminal. */
function codigoEmbutido(/** @type {string} */ exe, /** @type {string[]} */ args) {
  if (['powershell', 'pwsh'].includes(exe)) return codigoPowershell(args);
  const resto = (/** @type {number} */ i, /** @type {string} */ colado = '') => [colado, ...args.slice(i + 1)].filter(Boolean).join(' ');
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    let m;
    if (['node', 'nodejs'].includes(exe)) {
      if ((m = /^(?:-pe|-e|-p|--eval|--print)(?:=([\s\S]*))?$/i.exec(a))) return { texto: resto(i, m[1]), shell: false };
      if ((m = /^-(?:pe|e|p)([^-][\s\S]*)$/i.exec(a))) return { texto: resto(i, m[1]), shell: false };
    }
    if (['python', 'python3', 'py'].includes(exe) && (m = /^-c([\s\S]*)$/.exec(a))) return { texto: resto(i, m[1]), shell: false };
    if (['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(exe)) {
      if (/^-\w*c$/.test(a)) return { texto: resto(i), shell: true };
      if ((m = /^-c([\s\S]+)$/.exec(a))) return { texto: resto(i, m[1]), shell: true };
    }
    if (exe === 'cmd' && (m = /^\/[ckr]([\s\S]*)$/i.exec(a))) return { texto: resto(i, m[1]), shell: true };
  }
  return null;
}

/** Acha o subcomando do git, pulando as opções globais (as que levam valor também). */
function subcomandoGit(/** @type {string[]} */ args) {
  let aliasPorC = false;
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '-C' || OPCOES_GIT_COM_VALOR.has(a)) {
      if ((a === '-c' || a === '--config-env') && /^alias\./i.test(args[i + 1] ?? '')) aliasPorC = true;
      i++;
    } else if (a.startsWith('-')) {
      if (/^-calias\./i.test(a) || /^--config-env=alias\./i.test(a)) aliasPorC = true;
    } else {
      return { nome: a.toLowerCase(), resto: args.slice(i + 1), aliasPorC };
    }
  }
  return { nome: '', resto: [], aliasPorC };
}

function avaliarSub(/** @type {string[]} */ bruto, /** @type {number} */ prof, /** @type {{cwd:string, base:string, desconhecido:boolean}} */ estado) {
  let args = bruto;
  while (args.length && ENVOLTORIOS.has(nomeExe(args[0]))) {
    const env = nomeExe(args[0]) === 'env';
    args = args.slice(1);
    while (args.length && (args[0].startsWith('-') || (env && args[0].includes('=')))) args = args.slice(1);
  }
  if (!args.length) return { res: LIBERA, gh: false };
  const exe = nomeExe(args[0]);
  const emb = codigoEmbutido(exe, args);
  const achado = acharSegredo(emb ? achatar(args) : palavrasSegredo(args), estado);
  if (MUDA_DIRETORIO.has(exe)) aplicarMudancaDeDiretorio(exe, args, estado);
  if (achado) return { res: nega(`O comando mexe em "${achado}", que é arquivo de segredo.`), gh: false };
  if (exe === 'gh') return { res: LIBERA, gh: true };
  if (exe === 'git') {
    const g = subcomandoGit(args);
    if (g.nome === 'push' || g.nome === 'send-pack') return { res: nega('Enviar ao GitHub é só do dono.'), gh: false };
    if (g.nome === 'remote' && g.resto.some((a) => ['add', 'set-url'].includes(a.toLowerCase())))
      return { res: nega('Mudar o endereço remoto do repositório é só do dono.'), gh: false };
    if (g.aliasPorC) return { res: pergunta('O git recebeu um atalho (alias) por -c; não dá para saber o que ele faz.'), gh: false };
    if (g.nome && !NOME_SUBCOMANDO.test(g.nome))
      return { res: pergunta('Não consegui achar o subcomando do git (opção desconhecida antes dele).'), gh: false };
    if (g.nome === 'config' && g.resto.some((a) => /^alias\./i.test(a)))
      return { res: pergunta('O comando cria um atalho (alias) do git; não dá para saber o que ele vai fazer.'), gh: false };
  }
  if (emb) {
    if (emb.shell) {
      const r = avaliarComando(emb.texto, prof + 1, { ...estado });
      if (r.decisao === 'negar') return { res: r, gh: false };
    }
    return { res: pergunta('O comando roda código escrito dentro de outro comando; não dá para conferir tudo.'), gh: false };
  }
  if (CLIENTES_HTTP.has(exe)) return { res: pergunta('O comando faz chamada de rede; confirme com o dono.'), gh: false };
  if (args.some((a) => a.toLowerCase().startsWith('--env-file')))
    return { res: pergunta('O comando carrega um arquivo de variáveis (--env-file); confirme qual.'), gh: false };
  const curinga = args.slice(1).find((a) => temCuringa(a) && globPodeCasarSegredo(a) !== 'nenhum');
  if (curinga) return { res: pergunta(`O padrão "${curinga}" pode pegar arquivo de segredo.`), gh: false };
  if (LEITORES.has(exe) && args.slice(1).some((a) => /[$%]/.test(a)))
    return { res: pergunta('O comando lê um arquivo cujo nome vem de uma variável; não dá para saber qual.'), gh: false };
  if (LEITORES.has(exe) && estado.desconhecido)
    return { res: pergunta('Um cd anterior leva a uma pasta que não dá para saber qual é; o arquivo lido depois pode ser segredo.'), gh: false };
  return { res: LIBERA, gh: false };
}

/**
 * @param {string} texto
 * @param {number} [prof]
 * @param {{ cwd: string, base: string, desconhecido: boolean }} [estado] diretório em que os caminhos relativos valem
 * @returns {{ decisao: 'permitir'|'perguntar'|'negar', motivo: string }}
 */
export function avaliarComando(texto, prof = 0, estado = novoEstado()) {
  if (prof > 4) return pergunta('Comando aninhado demais para conferir.');
  // O Bash apaga a barra invertida e o PowerShell o acento grave: ".e\\nv" e ".`env" viram ".env".
  if (/[`\\]/.test(texto)) {
    const escondido = acharSegredo(achatar([texto.replace(/[`\\]/g, '')]), estado);
    if (escondido) return nega(`O comando mexe em "${escondido}", que é arquivo de segredo (escrito com caractere de escape).`);
  }
  let pior = LIBERA;
  // $(...), <(...) e crases dentro de aspas duplas também são comandos.
  const dentro = substituicoesEntreAspas(texto);
  if (dentro.falhou) pior = pergunta('Há uma substituição de comando $(...) sem fechar dentro de aspas; não dá para conferir.');
  for (const inner of dentro.itens) {
    const r = avaliarComando(inner, prof + 1, { ...estado });
    if (r.decisao === 'negar') return r;
    if (r.decisao === 'perguntar' && pior.decisao === 'permitir') pior = r;
  }
  const subs = varrer(texto);
  let usaGh = false;
  for (const s of subs) {
    const { res, gh } = avaliarSub(s, prof, estado);
    if (res.decisao === 'negar') return res;
    if (res.decisao === 'perguntar' && pior.decisao === 'permitir') pior = res;
    usaGh ||= gh;
  }
  if (usaGh && texto.trim() !== 'gh --version') return nega('O GitHub CLI (gh) só pode mostrar a versão; o resto é do dono.');
  return pior;
}
