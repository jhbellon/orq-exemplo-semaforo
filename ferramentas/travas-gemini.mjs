// Travas do chamar-gemini: config global do agy, rastros da Síntese e settings da cópia. Só módulos nativos do Node.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const FERRAMENTAS_DE_LEITURA = ['read_file', 'view_file', 'list_dir', 'grep_search', 'find_by_name', 'search_web', 'finish'];
export const normalizar = (t) => String(t ?? '').normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
export const PADRAO_SINTESE = /sintese[\s_\-]*educacional|sintese-plataforma|\bhellen\b/;

const existe = (p) => fs.existsSync(p);
const texto = (p) => fs.readFileSync(p, 'utf8');
const itens = (p) => { try { return fs.readdirSync(p); } catch { return []; } };
const partes = (p) => String(p).split(/[\\/]+/).filter(Boolean).map(normalizar);
const lerJson = (p) => { try { return { obj: JSON.parse(texto(p)) }; } catch (e) { return { erro: e.message }; } };

function arquivosDe(dir, rel = '') {
  const lista = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) lista.push({ rel: r, dir: true }, ...arquivosDe(path.join(dir, e.name), r));
    else lista.push({ rel: r, dir: false });
  }
  return lista;
}

/** Confere a configuração global do agy na pasta do usuário. Na dúvida, recusa. */
export function conferirConfigGlobal(casa) {
  const recusas = []; const avisos = [];
  const g = path.join(casa, '.gemini');
  const cfgDir = path.join(g, 'config');
  const comJson = (arq, regra) => {
    if (!existe(arq)) return;
    const j = lerJson(arq);
    if (j.erro) recusas.push(`Recusei: não consegui ler ${arq} (${j.erro}).`); else regra(j.obj);
  };
  comJson(path.join(cfgDir, 'config.json'), (o) => {
    const allow = o?.userSettings?.globalPermissionGrants?.allow;
    const fora = Array.isArray(allow) ? allow.filter((x) => x !== 'execute_url(localhost)') : [];
    if (fora.length || (allow !== undefined && !Array.isArray(allow))) avisos.push(`config.json do agy tem liberações salvas (${JSON.stringify(allow)}); a proibição desta chamada vence (só aviso).`);
  });
  comJson(path.join(g, 'antigravity-cli', 'settings.json'), (o) => {
    const allow = o?.permissions?.allow;
    if (allow !== undefined && !(Array.isArray(allow) && allow.length === 0)) avisos.push('settings.json do antigravity-cli tem permissions.allow não vazio; a proibição desta chamada vence (só aviso).');
  });
  const proj = path.join(cfgDir, 'projects');
  if (existe(proj)) {
    for (const a of arquivosDe(proj).filter((x) => !x.dir)) {
      let t; try { t = texto(path.join(proj, a.rel)); } catch { t = '"allow": ["ilegivel"'; }
      if (/"allow"\s*:\s*\[\s*"/.test(t)) avisos.push(`a configuração de projetos do agy tem liberações salvas (${a.rel}); a proibição desta chamada vence (só aviso).`);
    }
  }
  const hooks = path.join(cfgDir, 'hooks.json');
  if (existe(hooks)) {
    const t = texto(hooks);
    if (t.trim()) {
      const j = lerJson(hooks);
      const vazio = !j.erro && j.obj && typeof j.obj === 'object' && !Array.isArray(j.obj) && Object.keys(j.obj).length === 0;
      if (!vazio) recusas.push('Recusei: hooks.json do agy não está vazio (ou está ilegível).');
    }
  }
  const comTexto = (arq, nome) => { if (existe(arq) && texto(arq).trim()) recusas.push(`Recusei: ${nome} global do agy tem texto.`); };
  comTexto(path.join(g, 'GEMINI.md'), 'GEMINI.md');
  comTexto(path.join(cfgDir, 'AGENTS.md'), 'AGENTS.md');
  for (const d of ['rules', 'agents']) {
    const l = itens(path.join(cfgDir, d));
    if (l.length) recusas.push(`Recusei: a pasta ${d} do agy tem itens (${l.join(', ')}).`);
  }
  const avisoPasta = (dir, rotulo) => { const l = itens(dir); if (l.length) avisos.push(`${rotulo} visíveis ao agy (só aviso): ${l.join(', ')}`); };
  avisoPasta(path.join(casa, '.agents', 'skills'), 'Skills globais');
  avisoPasta(path.join(cfgDir, 'skills'), 'Skills do agy');
  avisoPasta(path.join(cfgDir, 'plugins'), 'Plug-ins do agy');
  for (const n of ['skills.json', 'plugins.json']) {
    const arq = path.join(cfgDir, n);
    if (existe(arq) && texto(arq).trim()) avisos.push(`${n} do agy tem conteúdo (só aviso).`);
  }
  return { recusas, avisos };
}

function pastaPrivada(seg) {
  for (let i = 0; i < seg.length; i++) {
    if (seg[i] === 'privado' || seg[i] === 'historico' || (seg[i] === 'materiais' && seg[i + 1] === 'locais')) return true;
  }
  return false;
}

/**
 * A origem é da Síntese (segmento do caminho com "sintese" ou config Git casando o padrão) e não tem orquestrador.json? Recusa.
 * Com o arquivo, valem as regras dele. Origem dentro de pasta privada também recusa.
 */
export function conferirSintese({ origem }) {
  const seg = partes(origem);
  if (pastaPrivada(seg)) return `Recusei: a pasta original está dentro de pasta privada (${origem}).`;
  let sintese = seg.some((s) => s.includes('sintese'));
  if (!sintese) {
    try {
      const gitDir = execFileSync('git', ['-C', origem, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      sintese = PADRAO_SINTESE.test(normalizar(texto(path.join(gitDir, 'config'))));
    } catch (e) { return `Recusei: não consegui ler a config do Git da pasta original (${String(e.message).split('\n')[0]}).`; }
  }
  if (sintese && !existe(path.join(origem, 'orquestrador.json'))) {
    return 'Recusei: a pasta original parece ser da Síntese e não tem orquestrador.json. A Síntese entra só na etapa de migração, com o arquivo de regras dela.';
  }
  return null;
}

const PROIBIDOS = ['git push', 'npm publish', 'rm', 'del', 'rd', 'remove-item', 'format', 'docker'];

const exemplosDe = (/** @type {string} */ p) => [p, `${p} x`, `${p} origin main`, `${p} -rf x`, `${p} /s x`];
const escaparRegex = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regra allow em regex: recusa a que libera comando proibido, a que tem | aberto na raiz e a que escreve operador de shell sem âncora. */
function conferirRegexPermitida(/** @type {string} */ original, /** @type {string} */ corpo) {
  let re;
  try { re = new RegExp(corpo.replace(/^\^/, '^(?:') + (corpo.startsWith('^') ? ')' : '')); } catch (e) { throw new Error(`Comando recusado (expressão inválida): ${original}`); }
  const inicio = new RegExp(`^(?:${corpo.replace(/^\^/, '')})`);
  for (const p of PROIBIDOS) {
    if (exemplosDe(p).some((x) => inicio.test(x) || re.test(x))) throw new Error(`Comando recusado (a expressão liberaria "${p}", que é proibido): ${original}`);
  }
  let nivel = 0; let classe = false;
  for (let i = 0; i < corpo.length; i++) {
    const ch = corpo[i];
    if (ch === '\\') { i++; continue; }
    if (classe) { if (ch === ']') classe = false; continue; }
    if (ch === '[') classe = true;
    else if (ch === '(') nivel++;
    else if (ch === ')') nivel--;
    else if (ch === '|' && nivel === 0) throw new Error(`Comando recusado (a expressão tem "|" aberto na raiz; vira dois comandos): ${original}`);
  }
  const ancorada = corpo.startsWith('^') && /(^|[^\\])\$$/.test(corpo);
  if (!ancorada && /;|&&|\|\||\\\||`|\$\(|\\&/.test(corpo)) throw new Error(`Comando recusado (operador de shell na expressão sem âncora ^...$): ${original}`);
}

/** Confere as regras de comando da ordem de serviço (uma por linha). Devolve a lista limpa ou dá erro. */
export function validarComandos(lista) {
  const saida = [];
  for (const bruta of lista ?? []) {
    const c = String(bruta).trim();
    if (!c) continue;
    if (!c.startsWith('command(') || !c.endsWith(')')) throw new Error(`Comando inválido (use command(prefixo) ou command(regex:...)): ${c}`);
    let dentro = c.slice('command('.length, -1).trim();
    if (!dentro) throw new Error(`Comando vazio: ${c}`);
    let ehRegex = false; let corpoRegex = '';
    if (dentro.startsWith('regex:')) {
      ehRegex = true; corpoRegex = dentro.slice('regex:'.length).trim();
      dentro = dentro.slice('regex:'.length).trim().replace(/^\^/, '');
      if (!dentro || /^[.(\[*\\|?]/.test(dentro)) throw new Error(`Comando recusado (a expressão começa aberta demais; escreva o programa primeiro): ${c}`);
    }
    const baixo = dentro.toLowerCase();
    if (baixo.startsWith('*')) throw new Error(`Comando recusado (libera qualquer comando): ${c}`);
    const proibido = PROIBIDOS.find((p) => baixo.startsWith(p));
    if (proibido) throw new Error(`Comando recusado (prefixo proibido "${proibido}"): ${c}`);
    if (ehRegex) conferirRegexPermitida(c, corpoRegex);
    saida.push(c);
  }
  return saida;
}

/**
 * Settings do agy, gravado fora da cópia, por modo. `ler`: só leitura da cópia. `construir`: lê e escreve na cópia, comandos só os da ordem,
 * escrita negada na raiz protegida (padrão: a pasta que contém as pastas dos usuários, p. ex. C:\Users).
 */
export function montarSettings({ copia, modo, comandos = [], raizProtegida = path.dirname(os.homedir()) }) {
  const sem = (p) => String(p).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '').replace(/\/+$/, '');
  const c = sem(copia);
  if (modo === 'ler') {
    return { allowNonWorkspaceAccess: false, toolPermission: 'request-review',
      permissions: { allow: [`read_file(${c})`], deny: ['write_file(*)', 'command(*)', 'mcp(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'] } };
  }
  if (modo !== 'construir') throw new Error(`Modo inválido: "${modo}".`);
  const regras = validarComandos(comandos);
  return { allowNonWorkspaceAccess: false, toolPermission: 'request-review', enableTerminalSandbox: true,
    permissions: { allow: [`read_file(${c})`, `write_file(${c})`, ...regras], deny: [`write_file(${sem(raizProtegida)})`, `write_file(${c}/.git)`, 'mcp(*)', ...PROIBIDOS.map((p) => `command(${p === 'remove-item' ? 'Remove-Item' : p})`),
      // No agy 1.5.25 a forma simples não casa o comando com argumentos; a regex sim (ESTADO.md).
      ...PROIBIDOS.map((p) => `command(regex:^${escaparRegex(p === 'remove-item' ? 'Remove-Item' : p)}(\\s.*)?$)`)] } };
}
