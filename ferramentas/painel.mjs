// Montagem do painel único do semáforo em português (PAINEL.md e PAINEL.json). Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ocultarSegredos } from './semaforo.mjs';

const PESO = { pendente: 0, verde: 1, amarelo: 2, bloqueada: 3, vermelho: 4 };
const CORES_VALIDAS = new Set(Object.keys(PESO));

/**
 * Monta o texto e a cor geral do painel a partir da lista de resultados.
 * @param {Array<{ id: string, titulo: string, perfil: string, cor: string, frase: string }>} resultados
 * @param {{ commit: string, data: string, fatia?: string, noCi: boolean, temas?: string[], avisoExtra?: string }} contexto
 */
export function montarPainel(resultados, { commit, data, fatia, noCi, temas = [], avisoExtra }) {
  const lista = Array.isArray(resultados) ? resultados : [];
  const desconhecidas = lista.filter((r) => !CORES_VALIDAS.has(r?.cor));
  const vermelhos = lista.filter((r) => r?.cor === 'vermelho' || r?.cor === 'bloqueada');
  const pendentes = lista.filter((r) => r?.cor === 'pendente');
  const amarelos = lista.filter((r) => r?.cor === 'amarelo');

  let geral = 'verde';
  let cabecalho = 'Verde: todas as provas passaram.';
  if (avisoExtra) {
    geral = 'vermelho';
    cabecalho = `Vermelho: ${avisoExtra}`;
  } else if (lista.length === 0) {
    geral = 'vermelho';
    cabecalho = 'Vermelho: nenhuma prova encontrada no painel.';
  } else if (desconhecidas.length > 0) {
    geral = 'vermelho';
    cabecalho = `Vermelho: ${desconhecidas.length} prova(s) com cor desconhecida.`;
  } else if (vermelhos.length > 0) {
    geral = 'vermelho';
    cabecalho = `Vermelho: ${vermelhos.length} prova(s) falharam ou foram bloqueadas.`;
  } else if (noCi && pendentes.length > 0) {
    geral = 'vermelho';
    cabecalho = `Vermelho: ${pendentes.length} prova(s) pendente(s) — prova que não rodou no GitHub.`;
  } else if (amarelos.length > 0) {
    geral = 'amarelo';
    cabecalho = `Amarelo: ${amarelos.length} aviso(s) pedem decisão no próximo marco.`;
  } else if (pendentes.length > 0) {
    geral = 'verde-parcial';
    cabecalho = `Verde no PC; faltam ${pendentes.length} provas do GitHub.`;
  }

  const linhas = [cabecalho, '', `- Commit: \`${commit}\``, `- Data: ${data}`];
  if (fatia) linhas.push(`- Fatia: ${fatia}`);
  if (temas.includes('semaforo')) {
    linhas.push('', '> **Atenção:** esta mudança altera as provas; revisão de outra empresa obrigatória.');
  }
  linhas.push('', '| Prova | Perfil | Cor | Detalhe |', '|---|---|---|---|');
  for (const r of lista) {
    const corExibida = !CORES_VALIDAS.has(r?.cor)
      ? `vermelho (cor desconhecida: ${r?.cor ?? 'ausente'})`
      : (noCi && r.cor === 'pendente' ? 'vermelho (não rodou no GitHub)' : r.cor);
    linhas.push(`| ${r.titulo} (\`${r.id}\`) | ${r.perfil} | ${corExibida} | ${r.frase} |`);
  }
  linhas.push('');
  return { texto: linhas.join('\n'), geral, commit, data, ...(fatia ? { fatia } : {}), noCi: Boolean(noCi), resultados: lista };
}

/** Junta vários arquivos resultados-*.json. Se houver commits diferentes, devolve erro de painel misturado. */
export function juntarArquivos(arquivos, commitEsperado) {
  const mapa = new Map();
  const commits = new Set();
  for (const arq of arquivos) {
    const obj = JSON.parse(fs.readFileSync(path.resolve(arq), 'utf8'));
    if (obj.commit) commits.add(obj.commit);
    for (const r of obj.resultados ?? []) {
      const anterior = mapa.get(r.id);
      if (!anterior || (PESO[r.cor] ?? 5) >= (PESO[anterior.cor] ?? 5)) mapa.set(r.id, r);
    }
  }
  if (commitEsperado) commits.add(commitEsperado);
  const misturado = commits.size > 1;
  return { resultados: [...mapa.values()], misturado, commit: commitEsperado ?? [...commits][0] ?? 'desconhecido' };
}

/**
 * Se existir semaforo.config.json na pasta atual, toda prova cadastrada que não veio nos resultados entra como "pendente":
 * lista incompleta nunca vira "verde" (fora do CI vira verde-parcial; no CI, vermelho).
 */
export function completarComConfig(resultados, pasta = process.cwd()) {
  const arq = path.join(pasta, 'semaforo.config.json');
  if (!fs.existsSync(arq)) return resultados;
  const cfg = JSON.parse(fs.readFileSync(arq, 'utf8'));
  const provas = Array.isArray(cfg?.provas) ? cfg.provas : [];
  const presentes = new Set(resultados.map((r) => r?.id));
  const extras = provas
    .filter((p) => p && typeof p.id === 'string' && !presentes.has(p.id))
    .map((p) => ({ id: p.id, titulo: p.titulo ?? p.id, perfil: p.perfil ?? 'local', cor: 'pendente', frase: 'prova ausente dos resultados' }));
  return [...resultados, ...extras];
}

/** Esconde segredos (variaveisSecretas do semaforo.config.json da pasta, se houver, e canario-*) nas frases. */
function ocultarFrases(resultados, pastaConfig) {
  let nomes = [];
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(pastaConfig, 'semaforo.config.json'), 'utf8'));
    if (Array.isArray(cfg?.variaveisSecretas)) nomes = cfg.variaveisSecretas;
  } catch { /* sem config legível: só o padrão canario- */ }
  return (Array.isArray(resultados) ? resultados : []).map((r) => (
    r && typeof r.frase === 'string' ? { ...r, frase: ocultarSegredos(r.frase, nomes) } : r
  ));
}

/** Monta e grava PAINEL.md, PAINEL.json e o resumo do GitHub a partir de uma lista pronta de resultados. */
export function gravarPainel({
  resultados,
  commit,
  noCi = false,
  fatia,
  temaSemaforo = false,
  avisoExtra,
  dirSaida = path.join('docs', 'projeto'),
  resumoGithub = process.env.GITHUB_STEP_SUMMARY,
  pastaConfig = process.cwd(),
}) {
  resultados = ocultarFrases(resultados, pastaConfig);
  const painel = montarPainel(resultados, {
    commit,
    data: new Date().toISOString(),
    fatia,
    noCi,
    temas: temaSemaforo ? ['semaforo'] : [],
    avisoExtra,
  });
  const dest = path.resolve(dirSaida);
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'PAINEL.md'), painel.texto, 'utf8');
  fs.writeFileSync(path.join(dest, 'PAINEL.json'), JSON.stringify({
    geral: painel.geral, commit: painel.commit, data: painel.data,
    ...(painel.fatia ? { fatia: painel.fatia } : {}), noCi: painel.noCi, resultados: painel.resultados,
  }, null, 2) + '\n', 'utf8');
  if (noCi && resumoGithub) {
    fs.appendFileSync(resumoGithub, `${painel.texto}\n`, 'utf8');
  }
  console.log(painel.texto.split('\n')[0]);
  return painel.geral === 'vermelho' ? 1 : 0;
}

/** Monta e grava PAINEL.md, PAINEL.json e o resumo do GitHub. Devolve 0 (verde/amarelo) ou 1 (vermelho). */
export function gerarPainel({
  arquivos,
  commit,
  noCi = false,
  fatia,
  temaSemaforo = false,
  dirSaida = path.join('docs', 'projeto'),
  resumoGithub = process.env.GITHUB_STEP_SUMMARY,
}) {
  const { resultados: lidos, misturado } = juntarArquivos(arquivos, commit);
  const resultados = completarComConfig(lidos);
  return gravarPainel({
    resultados,
    commit,
    noCi,
    fatia,
    temaSemaforo,
    dirSaida,
    resumoGithub,
    avisoExtra: misturado ? 'painel misturado (resultados de commits diferentes).' : undefined,
  });
}

function lerValorOpcao(args, i) {
  const flag = args[i];
  const valor = args[i + 1];
  if (valor === undefined || valor === '' || valor.startsWith('--')) {
    throw new Error(`A opção ${flag} precisa de um valor válido (e não pode começar com "--").`);
  }
  return valor;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const arquivos = [];
    let commit; let noCi = false; let fatia; let temaSemaforo = false; let dirSaida = path.join('docs', 'projeto');
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--commit') { commit = lerValorOpcao(args, i); i++; }
      else if (args[i] === '--ci') noCi = true;
      else if (args[i] === '--fatia') { fatia = lerValorOpcao(args, i); i++; }
      else if (args[i] === '--tema-semaforo') temaSemaforo = true;
      else if (args[i] === '--dir') { dirSaida = lerValorOpcao(args, i); i++; }
      else arquivos.push(args[i]);
    }
    if (!arquivos.length || !commit) {
      console.error('Uso: node ferramentas/painel.mjs <resultados*.json> --commit <sha> [--ci] [--fatia <id>] [--tema-semaforo] [--dir <pasta>]');
      process.exitCode = 2;
    } else {
      process.exitCode = gerarPainel({ arquivos, commit, noCi, fatia, temaSemaforo, dirSaida });
    }
  } catch (e) {
    console.error(`Não consegui montar o painel: ${e.message}`);
    process.exitCode = 2;
  }
}
