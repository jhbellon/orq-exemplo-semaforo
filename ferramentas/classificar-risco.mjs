// Classificação automática de risco pela mudança feita (Plano 2, Tarefa 4). Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { TEMAS_CRITICOS } from './cabecalho-fatia.mjs';

const LIMITE_BYTES = 2 * 1024 * 1024;
const ENV_SEGURAS = new Set(['NODE_ENV', 'CI', 'VERCEL_ENV', 'NEXT_RUNTIME']);
const CLASSIF_SENSIVEIS = new Set(['pii', 'sensitive_pii', 'financial', 'legal_retention']);

const norm = (p) => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
const quebrarCamel = (t) => String(t ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ehSql = (p) => /\.sql$/i.test(p);
const ehCodigo = (p) => /\.(?:[cm]?[jt]sx?|sql)$/i.test(p);
const ehJsx = (p) => /\.[jt]sx$/i.test(p);
const ehRotaApp = (p) => /(?:^|\/)app\/(?:.+\/)?route\.[cm]?[jt]s$/i.test(p);
const ehDalOuAcao = (p) => /(?:^|\/)(?:dal|actions)\.[cm]?[jt]sx?$/i.test(p);
const temUseServer = (t) => /(?:^|\r?\n)\s*['"]use server['"]\s*;?/m.test(t);
const importaDalOuSupabase = (t) => /(?:from\s+|require\(\s*)['"][^'"]*(?:\/dal(?:\.[cm]?[jt]s)?|@supabase\/[^'"]*|\/supabase(?:\/[^'"]*)?)['"]/i.test(t);

/** Casa palavra ou expressão inteira (sem acento, sem diferenciar maiúsculas). */
function casaPalavra(texto, termo, { camel = false } = {}) {
  const base = semAcento(camel ? quebrarCamel(texto) : texto);
  const t = semAcento(camel ? quebrarCamel(termo) : termo).trim();
  if (!t) return false;
  const miolo = t.split(/[\s-]+/).map(escapar).join('[\\s_-]+');
  const fim = t.endsWith('.') || t.endsWith('(') ? '' : '(?![a-z0-9_])';
  return new RegExp(`(?<![a-z0-9_])${miolo}${fim}`).test(base);
}

const RE_ESQUEMA_URL = /(?:^|[^A-Za-z0-9_])(?:https?|wss?|ftp):$/i;
function tirarComentarioLinha(linha) {
  let crases = 0; let ultCrase = -1;
  for (let i = 0; i < linha.length; i++) { if (linha[i] === '\\') i++; else if (linha[i] === '`') { crases++; ultCrase = i; } }
  let aspas = null;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (aspas) { if (c === '\\') i++; else if (c === aspas) aspas = null; }
    else if (c === '"' || c === "'" || c === '`') aspas = c;
    else if (c === '/' && linha[i + 1] === '/') {
      if (RE_ESQUEMA_URL.test(linha.slice(0, i)) || (crases % 2 === 1 && i < ultCrase)) { i++; continue; }
      return linha.slice(0, i);
    }
  }
  return linha;
}

/** Retira texto de tela em JSX/TSX (conteúdo entre tags e atributos visuais) e comentários de linha. */
function limparTextoDeTela(linha, jsx) {
  const s = tirarComentarioLinha(linha);
  return jsx ? s.replace(/>[^<{]*</g, '><').replace(/\b(?:placeholder|label|title|alt|aria-label|description|helperText)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '') : s;
}

const ehEnvSegura = (n) => ENV_SEGURAS.has(n) || n.startsWith('NEXT_PUBLIC_');
const PROC_ENV = "\\bprocess(?:\\.env(?![A-Za-z0-9_])|\\[(?:'env'|\"env\"|`env`)\\])";
const RE_ENV_DESTR = new RegExp(`\\{([^}]*)\\}\\s*=\\s*${PROC_ENV}(?![.\\[])`, 'g');
const RE_ENV_USO = new RegExp(`${PROC_ENV}(?:\\.([A-Za-z_][A-Za-z0-9_]*)|\\[['"]([A-Za-z_][A-Za-z0-9_]*)['"]\\]|\\[([^\\]]+)\\]|(?![.\\[]))`, 'g');
const RE_CHAVE_INTERNA = /(?<![A-Za-z0-9])(?:service[\s_-]*role|secret[\s_-]*key)(?![A-Za-z0-9])/i;

/** Procura process.env/process['env'] secreto, service_role/secret_key ou variaveisSecretas numa linha. */
function acharSegredoLinha(linha, secretas = []) {
  if (RE_CHAVE_INTERNA.test(quebrarCamel(linha))) return 'service_role/secret_key';
  const sec = secretas.find((s) => s.re.test(linha));
  if (sec) return sec.nome;
  let resto = linha;
  for (const d of linha.matchAll(RE_ENV_DESTR)) {
    const itens = d[1].split(',').map((s) => s.trim()).filter(Boolean);
    if (!itens.length) return 'desestruturação de process.env';
    for (const item of itens) {
      const k = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(item)?.[1];
      if (!k || item.startsWith('...')) return 'desestruturação de process.env';
      if (!ehEnvSegura(k)) return `process.env.${k}`;
    }
    resto = resto.replace(d[0], '');
  }
  for (const m of resto.matchAll(RE_ENV_USO)) {
    if (!m[1] && !m[2] && !m[3]) return 'process.env';
    const nome = m[1] ?? m[2];
    if (!nome) return 'process.env dinâmico';
    if (!ehEnvSegura(nome)) return `process.env.${nome}`;
  }
  return null;
}

const CAMINHO_LOGIN = (p) => /(?:^|\/)(?:middleware|proxy)\.[cm]?[jt]sx?$/i.test(p)
  || /(?:^|\/)next\.config\.[^/]+$/i.test(p)
  || /(?:^|[\/._-])(?:auth|login|session)(?=$|[\/._-])/i.test(semAcento(p));

const CAMINHO_SEMAFORO = (p) => /^(?:\.github|ferramentas|\.claude|\.agents|tests\/isolamento|tests\/e2e|testes-modelo)\//i.test(p)
  || /(?:^|\/)(?:semaforo\.config\.json|orquestrador\.json|\.gitattributes|\.gitleaks\.toml|\.gitleaksignore|package\.json|\.npmrc|tsconfig(?:\.[^/]+)?\.json|\.?jscpd\.[^/]+|\.?lighthouserc\.[^/]+|\.eslintrc(?:\.[^/]+)?|\.eslintignore|(?:eslint|vitest|playwright)\.config\.[^/]+|vitest\.setup\.[^/]+)$/i.test(p);

const CAMINHO_MIGRACAO = (p) => /^supabase\/migrations\//i.test(p);
const PALAVRAS_LOGIN = ['session', 'getUser', 'getSession', 'requireUser', 'auth.', 'auth(', 'requireAuth', 'currentUser', 'authorize', 'isAuthenticated', 'ensureLoggedIn'];
const RE_REDIRECT_LOGIN = /\bredirect\s*\([^)]*['"`][^'"`]*\/login(?:[/?#][^'"`]*)?['"`]/i;
const PALAVRAS_RLS_SQL = ['create policy', 'alter policy', 'drop policy', 'enable row level security', 'disable row level security', 'grant', 'revoke', 'security definer'];
const PALAVRAS_DINHEIRO = ['asaas', 'pix', 'webhook', 'webhooks', 'cobranca', 'cobrancas', 'pagamento', 'pagamentos', 'payment', 'payments', 'boleto', 'boletos', 'fatura', 'faturas', 'assinatura', 'assinaturas', 'checkout', 'billing', 'stripe', 'invoice', 'invoices'];
const PALAVRAS_FISCAL = ['nfse', 'nota-fiscal', 'fiscal'];
const PALAVRAS_DADO_SQL = ['add column', 'create table'];

/** Classifica o risco de uma lista de mudanças de arquivos. */
export function classificarRisco(mudancas, opcoes = {}) {
  const temas = []; const motivos = [];
  const marcar = (tema, motivo) => {
    if (!TEMAS_CRITICOS.includes(tema)) throw new Error(`Tema fora de TEMAS_CRITICOS: ${tema}`);
    if (!temas.includes(tema)) temas.push(tema);
    if (!motivos.includes(motivo)) motivos.push(motivo);
  };
  const colunas = (opcoes.colunasSensiveis ?? []).filter(Boolean);
  const termos = (opcoes.termosPessoais ?? []).filter(Boolean);
  const secretas = (opcoes.variaveisSecretas ?? []).filter(Boolean).map((nome) => ({ nome, re: new RegExp(`(?<![A-Za-z0-9_])${escapar(nome)}(?![A-Za-z0-9_])`) }));

  for (const m of mudancas ?? []) {
    const caminhos = [norm(m.caminho), ...(m.caminhoAntigo ? [norm(m.caminhoAntigo)] : [])];
    const principal = caminhos[0];
    const conteudo = String(m.conteudoAtual ?? '');
    const linhasBase = [...(m.linhasNovas ?? []), ...(m.linhasApagadas ?? [])];
    const linhas = m.binario && !m.grandeDemais && !linhasBase.length && conteudo ? conteudo.split(/\r?\n/) : linhasBase;
    const textoLinhas = linhas.join('\n');

    if (m.grandeDemais || Buffer.byteLength(conteudo, 'utf8') > LIMITE_BYTES) marcar('segredo', `${principal}: arquivo grande demais para ler (acima de 2 MB).`);
    if (caminhos.some(ehCodigo) && (m.binario || conteudo.includes('\0'))) marcar('semaforo', `${principal}: arquivo de código com diff binário (não dá para conferir linha a linha).`);

    for (const p of caminhos) {
      if (CAMINHO_LOGIN(p)) marcar('login', `${p}: arquivo ligado a login, sessão ou configuração de rota.`);
      if (CAMINHO_SEMAFORO(p)) marcar('semaforo', `${p}: mudança nas regras, travas ou provas do semáforo.`);
      if (CAMINHO_MIGRACAO(p)) { marcar('rls', `${p}: migração de banco exige conferência de RLS.`); marcar('banco', `${p}: migração de banco de dados.`); }
      if (ehDalOuAcao(p)) marcar('banco', `${p}: arquivo de DAL ou ação de servidor.`);
      if (PALAVRAS_DINHEIRO.some((w) => casaPalavra(p, w, { camel: true }))) marcar('dinheiro', `${p}: caminho ligado a pagamento ou cobrança.`);
      if (PALAVRAS_FISCAL.some((w) => casaPalavra(p, w, { camel: true }))) marcar('fiscal', `${p}: caminho ligado à área fiscal.`);
    }

    const ehAcaoPorDiretiva = temUseServer(conteudo) || temUseServer(textoLinhas);
    if (ehAcaoPorDiretiva) marcar('banco', `${principal}: arquivo com diretiva "use server".`);
    if (caminhos.some(ehRotaApp) && (importaDalOuSupabase(conteudo) || importaDalOuSupabase(textoLinhas))) marcar('banco', `${principal}: rota de servidor que importa DAL ou Supabase.`);

    const sql = caminhos.some(ehSql);
    const codigo = caminhos.some(ehCodigo);
    const jsx = caminhos.some(ehJsx);
    const areaDados = sql || caminhos.some(ehDalOuAcao) || caminhos.some(ehRotaApp) || ehAcaoPorDiretiva;

    if (sql) {
      const kw = PALAVRAS_RLS_SQL.find((w) => linhas.some((l) => casaPalavra(l, w)));
      if (kw) marcar('rls', `${principal}: linha SQL altera política, permissão ou função (${kw}).`);
    }
    if (codigo) {
      if ((m.linhasApagadas ?? []).some((l) => RE_REDIRECT_LOGIN.test(l))) marcar('login', `${principal}: redirecionamento para /login apagado.`);
      for (const l of linhas) {
        const kwLogin = PALAVRAS_LOGIN.find((w) => casaPalavra(l, w, { camel: true }));
        if (kwLogin) marcar('login', `${principal}: linha de código mexe com sessão ou autenticação (${kwLogin}).`);
        const seg = acharSegredoLinha(l, secretas);
        if (seg) marcar('segredo', `${principal}: uso de variável ou chave sensível (${seg}).`);
        const semTela = limparTextoDeTela(l, jsx);
        const kwDin = PALAVRAS_DINHEIRO.find((w) => casaPalavra(semTela, w, { camel: true }));
        if (kwDin) marcar('dinheiro', `${principal}: código ligado a pagamento ou cobrança (${kwDin}).`);
        const kwFis = PALAVRAS_FISCAL.find((w) => casaPalavra(l, w, { camel: true }));
        if (kwFis) marcar('fiscal', `${principal}: código ligado à área fiscal (${kwFis}).`);
      }
    }
    if (areaDados) {
      for (const l of linhas) {
        const kwSql = PALAVRAS_DADO_SQL.find((w) => casaPalavra(l, w));
        if (kwSql) marcar('dado-pessoal', `${principal}: estrutura de tabela ou coluna (${kwSql}).`);
        const col = colunas.find((c) => casaPalavra(l, c));
        if (col) marcar('dado-pessoal', `${principal}: referência à coluna sensível do ROPA (${col}).`);
        const termo = termos.find((t) => casaPalavra(l, t, { camel: true }));
        if (termo) marcar('dado-pessoal', `${principal}: referência a dado pessoal do glossário (${termo}).`);
      }
    }
  }

  return { critica: temas.some((t) => TEMAS_CRITICOS.includes(t)), temas, motivos };
}

/** Lê colunas sensíveis do ROPA.yaml no formato de recuo de 2 espaços do kit. */
export function lerColunasSensiveisRopa(texto) {
  const colunas = [];
  let emTabelas = false; let emColunas = false; let colunaAtual = null;
  for (const bruta of String(texto ?? '').split(/\r?\n/)) {
    const semComent = bruta.replace(/\s+#.*$/, '');
    if (!semComent.trim()) continue;
    const recuo = semComent.match(/^ */)[0].length;
    const limpa = semComent.trim();
    if (recuo === 0) { emTabelas = limpa === 'tabelas:'; emColunas = false; colunaAtual = null; continue; }
    if (!emTabelas) continue;
    if (recuo === 2) { emColunas = false; colunaAtual = null; }
    else if (recuo === 4) { emColunas = limpa === 'colunas:'; colunaAtual = null; }
    else if (recuo === 6 && emColunas && limpa.endsWith(':')) { colunaAtual = limpa.slice(0, -1).trim(); }
    const m = /^classificacao:\s*["']?([A-Za-z0-9_-]+)["']?$/.exec(limpa);
    if (recuo === 8 && emColunas && colunaAtual && m && CLASSIF_SENSIVEIS.has(m[1]) && !colunas.includes(colunaAtual)) colunas.push(colunaAtual);
  }
  return colunas;
}

/** Lê os termos marcados com "sim" na coluna de dado pessoal do GLOSSARIO.md. */
export function lerTermosPessoaisGlossario(texto) {
  const termos = [];
  for (const linha of String(texto ?? '').split(/\r?\n/)) {
    if (!linha.trim().startsWith('|')) continue;
    const celulas = linha.split('|').slice(1, -1).map((c) => c.trim());
    if (celulas.length < 3 || /^-+$/.test(celulas[0]) || semAcento(celulas[0]) === 'palavra') continue;
    if (!/^sim\b/.test(semAcento(celulas[2]))) continue;
    const palavra = celulas[0].replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    if (!palavra || /^<.*>$/.test(palavra)) continue;
    if (!termos.includes(palavra)) termos.push(palavra);
  }
  return termos;
}

const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

function lerLinhasDiff(texto) {
  const mapa = new Map(); let atual = null;
  const garantir = (c) => { if (!mapa.has(c)) mapa.set(c, { novas: [], apagadas: [] }); return mapa.get(c); };
  for (const l of texto.split(/\r?\n/)) {
    if (l.startsWith('diff --git ')) { atual = null; continue; }
    if (l.startsWith('--- a/')) { atual = norm(l.slice(6)); garantir(atual); continue; }
    if (l.startsWith('+++ b/')) { atual = norm(l.slice(6)); garantir(atual); continue; }
    if (!atual || l.startsWith('+++ ') || l.startsWith('--- ') || l.startsWith('@@')) continue;
    if (l.startsWith('+')) garantir(atual).novas.push(l.slice(1));
    else if (l.startsWith('-')) garantir(atual).apagadas.push(l.slice(1));
  }
  return mapa;
}

function lerArquivoAtual(raiz, rel) {
  const full = path.join(raiz, ...rel.split('/'));
  if (!fs.existsSync(full)) return { conteudoAtual: '', grandeDemais: false };
  if (fs.statSync(full).size > LIMITE_BYTES) return { conteudoAtual: '', grandeDemais: true };
  return { conteudoAtual: fs.readFileSync(full, 'utf8'), grandeDemais: false };
}

function lerBinariosDiff(texto) {
  const bins = new Set(); const tok = texto.split('\0');
  for (let i = 0; i < tok.length; i++) {
    const m = /^([^\t]+)\t([^\t]+)\t(.*)$/.exec(tok[i]);
    if (!m) continue;
    const bin = m[1] === '-' && m[2] === '-';
    if (m[3] === '') { const a = norm(tok[++i]), b = norm(tok[++i]); if (bin) { bins.add(a); bins.add(b); } }
    else if (bin) bins.add(norm(m[3]));
  }
  return bins;
}

/** Coleta mudanças do Git contra `base` (mais novos não rastreados) e classifica o risco. */
export function classificarProjeto(raiz, base = 'HEAD') {
  const mudancas = []; const vistos = new Set();
  const diffLinhas = lerLinhasDiff(git(raiz, 'diff', '-M', '-U0', '--no-ext-diff', '--no-textconv', base));
  const binarios = lerBinariosDiff(git(raiz, 'diff', '-M', '--numstat', '-z', '--no-ext-diff', '--no-textconv', base));
  const tokens = git(raiz, 'diff', '-M', '--name-status', '-z', base).split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const st = tokens[i];
    if (!st) continue;
    const ren = st.startsWith('R') || st.startsWith('C');
    const antigo = ren ? norm(tokens[++i]) : undefined;
    const cam = norm(tokens[++i]);
    const status = /** @type {'A'|'M'|'D'|'R'} */ (ren ? 'R' : ['A', 'M', 'D'].includes(st[0]) ? st[0] : 'M');
    const d = diffLinhas.get(cam) ?? (antigo ? diffLinhas.get(antigo) : null) ?? { novas: [], apagadas: [] };
    const { conteudoAtual, grandeDemais } = status === 'D' ? { conteudoAtual: '', grandeDemais: false } : lerArquivoAtual(raiz, cam);
    mudancas.push({ caminho: cam, ...(antigo ? { caminhoAntigo: antigo } : {}), status, linhasNovas: d.novas, linhasApagadas: d.apagadas, conteudoAtual, grandeDemais, binario: binarios.has(cam) || Boolean(antigo && binarios.has(antigo)) });
    vistos.add(cam);
  }
  for (const novo of git(raiz, 'ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean).map(norm)) {
    if (vistos.has(novo)) continue;
    const { conteudoAtual, grandeDemais } = lerArquivoAtual(raiz, novo);
    mudancas.push({ caminho: novo, status: 'A', linhasNovas: grandeDemais ? [] : conteudoAtual.split(/\r?\n/), linhasApagadas: [], conteudoAtual, grandeDemais, binario: conteudoAtual.includes('\0') });
  }

  let colunasSensiveis = []; let termosPessoais = []; let erroDocs = false;
  try {
    colunasSensiveis = lerColunasSensiveisRopa(fs.readFileSync(path.join(raiz, 'docs', 'projeto', 'ROPA.yaml'), 'utf8'));
    termosPessoais = lerTermosPessoaisGlossario(fs.readFileSync(path.join(raiz, 'docs', 'projeto', 'GLOSSARIO.md'), 'utf8'));
  } catch { erroDocs = true; }
  let variaveisSecretas = []; let erroCfg = false;
  const arqCfg = path.join(raiz, 'semaforo.config.json');
  if (fs.existsSync(arqCfg)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(arqCfg, 'utf8'));
      if (Array.isArray(cfg?.variaveisSecretas)) variaveisSecretas = cfg.variaveisSecretas.filter((x) => typeof x === 'string' && x.trim());
    } catch { erroCfg = true; }
  }
  const res = classificarRisco(mudancas, { colunasSensiveis, termosPessoais, variaveisSecretas });
  if (erroDocs) { if (!res.temas.includes('dado-pessoal')) res.temas.push('dado-pessoal'); res.motivos.push('não consegui ler o ROPA/glossário (docs/projeto/ROPA.yaml ou GLOSSARIO.md).'); res.critica = true; }
  if (erroCfg) { if (!res.temas.includes('semaforo')) res.temas.push('semaforo'); res.motivos.push('não consegui ler semaforo.config.json.'); res.critica = true; }
  return res;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2];
  if (!base) { console.error('Uso: node ferramentas/classificar-risco.mjs <base-git>'); process.exitCode = 2; }
  else { try { console.log(JSON.stringify(classificarProjeto(process.cwd(), base), null, 2)); } catch (e) { console.error(`Não consegui classificar o risco: ${e.message}`); process.exitCode = 2; } }
}
