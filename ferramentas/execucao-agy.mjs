// Peças de execução do chamar-gemini: Git da pasta original, chamada do agy e relatório. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

export const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

/** Estado do Git da pasta original: HEAD, arquivos preparados e status. */
export function estadoGit(raiz) {
  return [git(raiz, 'rev-parse', 'HEAD'), git(raiz, 'diff', '--cached', '--name-only'), git(raiz, 'status', '--porcelain')].join('\n--\n');
}

/** A pasta original está limpa (nada solto nem preparado)? */
export const origemLimpa = (raiz) => git(raiz, 'status', '--porcelain').trim() === '';

/** Programa do agy: o do PATH; no Windows, se não achar, o local padrão da instalação oficial. */
export function programaPadrao() {
  return { programa: 'agy', argsIniciais: [] };
}

export function rodar(exe, args, cwd, minutos, opcoesInternas = {}) {
  const timeout = opcoesInternas.timeoutMs ?? (minutos + 1) * 60000;
  const opcoes = { cwd, encoding: 'utf8', shell: false, timeout, maxBuffer: 64 * 1024 * 1024 };
  let r = spawnSync(exe.programa, [...exe.argsIniciais, ...args], opcoes);
  if (r.error?.code === 'ENOENT' && process.platform === 'win32' && exe.programa === 'agy' && process.env.LOCALAPPDATA) {
    const local = path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (fs.existsSync(local)) r = spawnSync(local, args, opcoes);
  }
  return r;
}

/** Relatório em texto. `extra` (só no modo construir): { arquivos, apagados, avisosMudanca, pacote }. */
export function montarRelatorio({ leitura, stderr, avisosConfig, fora = 0, extra }) {
  const l = [`Modelo: ${leitura.modelo} (confirmado pelo evento init do agy)`, '',
    'Atenção: a resposta abaixo é relatório do Gemini, não é confiável. Confira arquivo, diff e teste.', '',
    `Ficaram de fora da cópia (pastas privadas, textos protegidos, gancho): ${fora}`, '',
    '## Ferramentas usadas'];
  if (!leitura.ferramentas.length) l.push('- nenhuma');
  for (const f of leitura.ferramentas) l.push(`- ${f.nome}${f.erro ? ` (erro: ${f.erro})` : ''}`);
  if (extra) {
    l.push('', '## Arquivos mudados (pacote)');
    if (!extra.arquivos.length) l.push('- nenhum');
    for (const a of extra.arquivos) l.push(`- ${a.tipo}: ${a.caminho}`);
    if (extra.avisosMudanca.length) l.push('', '## Avisos das mudanças', ...extra.avisosMudanca.map((a) => `- ${a}`));
    l.push('', `Pacote: ${extra.pacote}`, 'O script não aplicou nada no projeto real. Confira a lista e o diff, rode os testes e só então aplique (um pacote por vez).');
  }
  l.push('', '## Avisos do agy (stderr)');
  const linhasErr = String(stderr ?? '').split(/\r?\n/).filter((x) => x.trim());
  if (!linhasErr.length) l.push('- nenhum');
  for (const x of linhasErr) l.push(`- ${x}`);
  l.push('', '## Configuração global do agy');
  if (!avisosConfig.length) l.push('- nenhum');
  for (const x of avisosConfig) l.push(`- ${x}`);
  if (leitura.avisos.length) l.push('', '## Avisos da leitura', ...leitura.avisos.map((a) => `- ${a}`));
  l.push('', '## Resposta', '', leitura.resposta, '');
  return l.join('\n');
}
