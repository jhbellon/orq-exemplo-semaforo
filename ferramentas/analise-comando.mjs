// Análise de comandos de terminal: segredo, envio ao GitHub, código embutido. Só módulos nativos do Node.
import { ehCaminhoSegredo, globPodeCasarSegredo, temCuringa } from './caminho-segredo.mjs';

const nega = (/** @type {string} */ motivo) => ({ decisao: /** @type {const} */ ('negar'), motivo });
const pergunta = (/** @type {string} */ motivo) => ({ decisao: /** @type {const} */ ('perguntar'), motivo });
const LIBERA = { decisao: /** @type {const} */ ('permitir'), motivo: 'Comando sem risco conhecido.' };

const CLIENTES_HTTP = new Set(['curl', 'wget', 'invoke-webrequest', 'invoke-restmethod', 'iwr', 'irm']);
const LEITORES = new Set(['cat', 'type', 'gc', 'get-content', 'head', 'tail', 'less', 'more', 'cp', 'copy', 'copy-item',
  'mv', 'move', 'move-item', 'xxd', 'od', 'strings', 'sed', 'awk', 'grep', 'rg', 'select-string', 'findstr', 'base64', 'tee']);
const ENVOLTORIOS = new Set(['env', 'command', 'call', 'start', 'start-process', 'nohup', 'time', 'exec', 'sudo', 'xargs', 'nice']);
const OPCOES_GIT_COM_VALOR = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix']);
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

function acharSegredo(/** @type {string[]} */ palavras) {
  return palavras.find((p) => ehCaminhoSegredo(p));
}

/** Código embutido: devolve o texto de dentro e se dá para olhar como comando de terminal. */
function codigoEmbutido(/** @type {string} */ exe, /** @type {string[]} */ args) {
  const resto = (/** @type {number} */ i) => args.slice(i + 1).join(' ');
  for (let i = 1; i < args.length; i++) {
    const a = args[i].toLowerCase();
    if (['node', 'nodejs'].includes(exe) && ['-e', '-p', '-pe', '--eval', '--print'].includes(a)) return { texto: resto(i), shell: false };
    if (['python', 'python3', 'py'].includes(exe) && a === '-c') return { texto: resto(i), shell: false };
    if (['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(exe) && /^-\w*c$/.test(a)) return { texto: resto(i), shell: true };
    if (exe === 'cmd' && /^\/[ckr]$/.test(a)) return { texto: resto(i), shell: true };
    if (['powershell', 'pwsh'].includes(exe)) {
      if (/^-c(o(m(m(a(n(d)?)?)?)?)?)?$/.test(a)) return { texto: resto(i), shell: true };
      if (/^-(e|ec|enc|encodedcommand)$/.test(a)) {
        try { return { texto: Buffer.from(args[i + 1] ?? '', 'base64').toString('utf16le'), shell: true }; }
        catch { return { texto: '', shell: false }; }
      }
    }
  }
  return null;
}

/** Acha o subcomando do git, pulando as opções globais (as que levam valor também). */
function subcomandoGit(/** @type {string[]} */ args) {
  let aliasPorC = false;
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '-C' || OPCOES_GIT_COM_VALOR.has(a)) {
      if (a === '-c' && /^alias\./i.test(args[i + 1] ?? '')) aliasPorC = true;
      i++;
    } else if (a.startsWith('-')) {
      if (/^-calias\./i.test(a)) aliasPorC = true;
    } else {
      return { nome: a.toLowerCase(), resto: args.slice(i + 1), aliasPorC };
    }
  }
  return { nome: '', resto: [], aliasPorC };
}

function avaliarSub(/** @type {string[]} */ bruto, /** @type {number} */ prof) {
  let args = bruto;
  while (args.length && ENVOLTORIOS.has(nomeExe(args[0]))) {
    const env = nomeExe(args[0]) === 'env';
    args = args.slice(1);
    while (args.length && (args[0].startsWith('-') || (env && args[0].includes('=')))) args = args.slice(1);
  }
  if (!args.length) return { res: LIBERA, gh: false };
  const exe = nomeExe(args[0]);
  const emb = codigoEmbutido(exe, args);
  const achado = acharSegredo(emb ? achatar(args) : palavrasSegredo(args));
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
      const r = avaliarComando(emb.texto, prof + 1);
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
  return { res: LIBERA, gh: false };
}

/**
 * @param {string} texto
 * @param {number} [prof]
 * @returns {{ decisao: 'permitir'|'perguntar'|'negar', motivo: string }}
 */
export function avaliarComando(texto, prof = 0) {
  if (prof > 4) return pergunta('Comando aninhado demais para conferir.');
  // O Bash apaga a barra invertida e o PowerShell o acento grave: ".e\\nv" e ".`env" viram ".env".
  if (/[`\\]/.test(texto)) {
    const escondido = acharSegredo(achatar([texto.replace(/[`\\]/g, '')]));
    if (escondido) return nega(`O comando mexe em "${escondido}", que é arquivo de segredo (escrito com caractere de escape).`);
  }
  const subs = varrer(texto);
  let pior = LIBERA;
  let usaGh = false;
  for (const s of subs) {
    const { res, gh } = avaliarSub(s, prof);
    if (res.decisao === 'negar') return res;
    if (res.decisao === 'perguntar' && pior.decisao === 'permitir') pior = res;
    usaGh ||= gh;
  }
  if (usaGh && texto.trim() !== 'gh --version') return nega('O GitHub CLI (gh) só pode mostrar a versão; o resto é do dono.');
  return pior;
}
