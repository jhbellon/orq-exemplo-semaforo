// Cópia limpa do projeto (para o Codex e o Gemini lerem), num repositório Git novo. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ehCaminhoSegredo } from './regras-bloqueio.mjs';
import { executar, PASTAS_PULADAS } from './filtro-dados-pessoais.mjs';

/** Lista os arquivos do Git: rastreados, mais os novos não ignorados. */
function listarArquivos(origem) {
  const saida = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: origem, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return [...new Set(saida.split('\0').filter(Boolean))];
}

/** Recusa link simbólico ou junção no arquivo ou em qualquer pasta do caminho. */
function recusarLinks(origem, rel) {
  const partes = rel.split('/');
  let atual = origem;
  for (let i = 0; i < partes.length; i++) {
    atual = path.join(atual, partes[i]);
    let st;
    try { st = fs.lstatSync(atual); } catch { return false; } // não existe mais
    if (st.isSymbolicLink()) {
      throw new Error(`Recusei a cópia: "${partes.slice(0, i + 1).join('/')}" é um link simbólico ou junção, que pode apontar para fora do projeto. Troque por uma cópia real ou tire do Git.`);
    }
  }
  return true;
}

/** Roda o filtro e devolve { codigo, linhas }, sem imprimir na tela. */
function rodarFiltro(pasta) {
  const antes = console.log;
  const linhas = [];
  console.log = (...a) => linhas.push(a.join(' '));
  let codigo;
  try { codigo = executar([pasta]); } finally { console.log = antes; }
  return { codigo, linhas };
}

/** A cópia vira um repositório Git novo, sem o histórico da origem (o Codex só roda dentro de um repositório). */
function iniciarRepositorio(dest) {
  const git = (...a) => execFileSync('git', a, { cwd: dest, stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=copia-limpa', '-c', 'user.email=copia-limpa@example.com', 'commit', '-q', '--allow-empty', '-m', 'cópia limpa');
}

/**
 * @param {string} origem pasta do projeto (repositório Git)
 * @param {string} destino pasta nova (não pode existir)
 * @param {{ pular?: (relativo: string, conteudo: Buffer) => boolean }} [opcoes] `pular` devolve true para deixar o arquivo de fora
 * @returns {{ copiados: number, pulados: string[], achadosFiltro: number }}
 */
export function copiarLimpo(origem, destino, { pular } = {}) {
  if (fs.existsSync(destino)) throw new Error(`Recusei a cópia: o destino já existe (${destino}). Use uma pasta nova.`);
  const raiz = path.resolve(origem);
  const dest = path.resolve(destino);
  const pulados = [];
  const aCopiar = [];
  for (const rel of listarArquivos(raiz)) {
    const partes = rel.split('/');
    // As pastas que o filtro não varre (dist, coverage...) também não vão: o que há nelas não seria conferido.
    // Vale também para o último segmento: um arquivo chamado "dist" seria ignorado pelo filtro, pelo nome.
    if (partes.some((p) => PASTAS_PULADAS.has(p)) || partes[0] === '.git' || partes.includes('node_modules') || ehCaminhoSegredo(rel, { raiz })) { pulados.push(rel); continue; }
    if (!recusarLinks(raiz, rel)) { pulados.push(rel); continue; }
    if (!fs.lstatSync(path.join(raiz, rel)).isFile()) { pulados.push(rel); continue; }
    if (pular && pular(rel, fs.readFileSync(path.join(raiz, ...partes)))) { pulados.push(rel); continue; }
    aCopiar.push(rel);
  }
  try {
    for (const rel of aCopiar) {
      const alvo = path.join(dest, ...rel.split('/'));
      fs.mkdirSync(path.dirname(alvo), { recursive: true });
      fs.copyFileSync(path.join(raiz, ...rel.split('/')), alvo);
    }
    fs.mkdirSync(dest, { recursive: true });
    const { codigo, linhas } = rodarFiltro(dest);
    if (codigo !== 0) {
      const motivo = codigo === 1 ? 'o filtro achou dado pessoal ou chave' : 'o filtro não conseguiu ler algum arquivo';
      const lista = linhas.map((l) => l.replace(dest, '.')).join('\n');
      throw new Error(`Recusei a cópia: ${motivo}. A cópia foi apagada.\n${lista}`);
    }
    iniciarRepositorio(dest);
  } catch (e) {
    fs.rmSync(dest, { recursive: true, force: true });
    throw e;
  }
  return { copiados: aCopiar.length, pulados, achadosFiltro: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const destino = process.argv[2];
  if (!destino) {
    console.log('Uso: node ferramentas/copia-limpa.mjs <pasta-de-destino-nova>  (rode na raiz do projeto)');
    process.exitCode = 1;
  } else {
    try {
      const r = copiarLimpo(process.cwd(), destino);
      console.log(`Cópia limpa pronta em ${path.resolve(destino)}: ${r.copiados} arquivos copiados, ${r.pulados.length} pulados.`);
    } catch (e) {
      console.log(e.message);
      process.exitCode = 1;
    }
  }
}
