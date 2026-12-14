// Roda uma armadilha: confere o patch, aplica, roda o semáforo no perfil indicado (vermelho é o esperado, então o código
// de saída dele é só guardado), gera o painel e chama a conferência. Só módulos nativos do Node.
// Uso: node ferramentas/rodar-armadilha.mjs <id> [--pasta <raiz do projeto>] [--saida <pasta para guardar os arquivos>]
// Códigos: 0 a armadilha foi pega (ou é silenciosa), 1 não foi pega, 2 não consegui rodar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { conferirArquivos, validarEntrada } from './conferir-armadilhas.mjs';
import { resolverComando } from './semaforo.mjs';

class ErroNaoRodou extends Error {}
const falhar = (msg) => { throw new ErroNaoRodou(msg); };

function git(pasta, args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: pasta, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (r.error) falhar(`não consegui rodar o git: ${r.error.message}`);
  return r;
}

/**
 * Arquivos mudados ou novos na árvore de trabalho, fora da pasta .armadilhas (vazio = árvore limpa). Compara o conteúdo
 * (`git diff`), não a data dos arquivos: `git status` acusa "M" num arquivo que o `git apply` reescreveu igual (autocrlf).
 */
function mudancas(pasta) {
  const fora = ['--', '.', ':(exclude).armadilhas'];
  const mudados = git(pasta, ['diff', '--name-only', 'HEAD', ...fora]).stdout.trim();
  const novos = git(pasta, ['ls-files', '--others', '--exclude-standard', ...fora]).stdout.trim();
  return [mudados, novos].filter(Boolean).join('\n');
}

function node(pasta, args) {
  const r = spawnSync(process.execPath, args, { cwd: pasta, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) falhar(`não consegui rodar o node: ${r.error.message}`);
  return r;
}

function lerEntrada(pasta, id) {
  const arq = path.join(pasta, '.armadilhas', 'esperado.json');
  let todas;
  try { todas = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { return falhar(`não consegui ler ${arq}: ${e.message}`); }
  const entrada = (todas?.armadilhas ?? {})[id];
  const problemas = validarEntrada(id, entrada);
  if (problemas.length) falhar(problemas.join('; '));
  return { entrada, arq };
}

/**
 * Saída completa da prova `id` (o semáforo guarda só a primeira linha). Roda de novo o comando dela na árvore com o patch aplicado;
 * é daí que sai, por exemplo, o identificador da regra `no-console` do ESLint. Sem a prova na configuração, falha ("não consegui rodar").
 */
function saidaCompletaDaProva(raiz, config, id) {
  const prova = (config.provas ?? []).find((p) => p.id === id);
  if (!prova || !Array.isArray(prova.comando) || prova.comando.length === 0) falhar(`a prova ${id} não está no semaforo.config.json; não dá para pedir a saída completa dela`);
  const [prog, ...args] = prova.comando;
  const { bin, args: resolvidos } = resolverComando(prog, args);
  const r = spawnSync(bin, resolvidos, { cwd: raiz, encoding: 'utf8', shell: false, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) falhar(`não consegui rodar a saída completa da prova ${id}: ${r.error.message}`);
  return `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
}

/** Roda a armadilha `id` na pasta. Devolve o código de saída e escreve o texto pelo `escrever`. */
export function rodarArmadilha({ id, pasta, saida, escrever = console.log, resumoGithub = process.env.GITHUB_STEP_SUMMARY }) {
  const raiz = path.resolve(pasta);
  const { entrada, arq } = lerEntrada(raiz, id);
  const patch = path.join(raiz, '.armadilhas', entrada.patch);
  if (!fs.existsSync(patch)) falhar(`o patch ${entrada.patch} não existe em .armadilhas`);

  if (git(raiz, ['rev-parse', '--is-inside-work-tree']).status !== 0) falhar('a pasta não é um repositório Git');
  if (mudancas(raiz) !== '') falhar('a árvore de trabalho não está limpa antes de aplicar o patch (mudanças e arquivos novos fora de .armadilhas)');
  const confere = git(raiz, ['apply', '--check', patch]);
  if (confere.status !== 0) falhar(`o patch não aplica (git apply --check): ${(confere.stderr || confere.stdout).trim()}`);
  const aplica = git(raiz, ['apply', patch]);
  if (aplica.status !== 0) falhar(`git apply falhou: ${(aplica.stderr || aplica.stdout).trim()}`);
  if (mudancas(raiz) === '') falhar('o diff ficou vazio depois de aplicar o patch (a armadilha não mudou nada)');
  escrever(`Patch ${entrada.patch} aplicado; perfil ${entrada.perfil}.`);

  const dir = saida ? path.resolve(saida) : fs.mkdtempSync(path.join(os.tmpdir(), 'armadilha-'));
  fs.mkdirSync(dir, { recursive: true });
  const resultados = path.join(dir, `resultados-${id}.json`);
  try {
    // Vermelho é o resultado esperado: o código do semáforo é só guardado, nunca encerra este script.
    const sem = node(raiz, ['ferramentas/semaforo.mjs', '--perfil', entrada.perfil, '--saida', resultados]);
    escrever(`Semáforo terminou com código ${sem.status} (vermelho é esperado).`);
    const primeira = (sem.stdout || '').trim().split(/\r?\n/)[0];
    if (primeira) escrever(primeira);
    if ((sem.status !== 0 && sem.status !== 1) || !fs.existsSync(resultados)) {
      falhar(`o semáforo não conseguiu rodar: ${(sem.stderr || sem.stdout || `código ${sem.status}`).trim()}`);
    }
    const commit = git(raiz, ['rev-parse', 'HEAD']).stdout.trim() || 'sem-commit';
    const pn = node(raiz, ['ferramentas/painel.mjs', resultados, '--commit', commit, '--dir', dir]);
    if (pn.status !== 0 && pn.status !== 1) falhar(`o painel não foi gerado: ${(pn.stderr || pn.stdout).trim()}`);
    escrever(`Painel: ${(pn.stdout || '').trim().split(/\r?\n/)[0]}`);

    const configCaminho = path.join(raiz, 'semaforo.config.json');
    const saidas = {};
    if (entrada.fraseDetalhe !== undefined) {
      let cfg;
      try { cfg = JSON.parse(fs.readFileSync(configCaminho, 'utf8')); } catch (e) { falhar(`não consegui ler ${configCaminho}: ${e.message}`); }
      saidas[entrada.prova] = saidaCompletaDaProva(raiz, cfg, entrada.prova);
    }
    const r = conferirArquivos({ id, esperado: arq, resultados, painel: path.join(dir, 'PAINEL.json'), config: configCaminho, raiz, saidas });
    escrever(r.texto);
    if (resumoGithub) fs.appendFileSync(resumoGithub, `### ${r.texto.split('\n')[0]}\n\n\`\`\`\n${r.texto}\n\`\`\`\n\n`, 'utf8');
    return r.codigo;
  } finally {
    if (!saida) fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const pega = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const id = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
  if (!id) {
    console.error('Uso: node ferramentas/rodar-armadilha.mjs <id> [--pasta <raiz do projeto>] [--saida <pasta>]');
    process.exitCode = 2;
  } else {
    try {
      process.exitCode = rodarArmadilha({ id, pasta: pega('--pasta') ?? '.', saida: pega('--saida') });
    } catch (e) {
      console.error(`Não consegui rodar a armadilha ${id}: ${e.message}`);
      process.exitCode = 2;
    }
  }
}
