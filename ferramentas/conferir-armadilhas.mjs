// Conferência de uma armadilha: o semáforo pegou o que devia pegar, pelo motivo certo? Só módulos nativos do Node.
// Classe normal: passa só se a prova esperada ficou vermelha com a frase esperada, nenhuma prova ficou com
// "não consegui rodar" e as únicas bloqueadas são as que dependem da prova esperada.
// Classe silenciosa: só mede. Nunca reprova; escreve PEGOU ou NÃO PEGOU e a prova que pegou (ou "nenhuma").
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { lerFalhas, blocosDaSaidaEslint } from './detalhes-provas.mjs';

const PERFIS = new Set(['local', 'ci-app', 'ci-banco']);
const NAO_RODOU = /^não consegui rodar/i;

/** Minúscula e sem acento, para comparar a frase sem brigar com a forma de escrever. */
const normalizar = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const naoRodou = (r) => NAO_RODOU.test(String(r?.frase ?? ''));
// Falha de tempo esgotado ou de ambiente (banco, rede): não prova que a armadilha foi pega.
const TEMPO_OU_AMBIENTE = /time(?:d)?[ -]?out|tempo esgotado|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENOENT|socket hang up/i;
// "não consegui rodar" em qualquer ponto da mensagem de uma falha (os ataques do isolamento escrevem assim quando não dá para julgar).
const INCONCLUSIVO = /n[ãa]o consegui rodar/i;

/** Todas as provas que dependem (direta ou indiretamente) da prova `id`. */
export function dependentes(provas, id) {
  const achados = new Set();
  let cresceu = true;
  while (cresceu) {
    cresceu = false;
    for (const p of provas) {
      if (p.id === id || achados.has(p.id)) continue;
      if ((p.dependeDe ?? []).some((d) => d === id || achados.has(d))) { achados.add(p.id); cresceu = true; }
    }
  }
  return achados;
}

/** Problemas na entrada do `esperado.json` para esta armadilha (lista vazia = entrada boa). */
export function validarEntrada(id, entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) return [`a armadilha ${id} não está no esperado.json (ou não é um objeto)`];
  const p = [];
  if (typeof entrada.patch !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.patch$/.test(entrada.patch)) p.push(`${id}: "patch" precisa ser só o nome de um arquivo .patch (sem pasta)`);
  if (!PERFIS.has(entrada.perfil)) p.push(`${id}: "perfil" precisa ser local, ci-app ou ci-banco`);
  if (entrada.classe !== undefined && entrada.classe !== 'silenciosa') p.push(`${id}: "classe" só pode ser "silenciosa" (ou ficar de fora)`);
  if (entrada.fraseDetalhe !== undefined && (typeof entrada.fraseDetalhe !== 'string' || entrada.fraseDetalhe.trim() === '')) p.push(`${id}: "fraseDetalhe" precisa ser um texto não vazio (ou ficar de fora)`);
  for (const campo of ['testeEsperado', 'arquivoDetalhe']) {
    if (entrada[campo] !== undefined && (typeof entrada[campo] !== 'string' || entrada[campo].trim() === '')) p.push(`${id}: "${campo}" precisa ser um texto não vazio (ou ficar de fora)`);
  }
  if (entrada.classe === 'silenciosa' && entrada.testeEsperado !== undefined) p.push(`${id}: "testeEsperado" não vale em armadilha silenciosa`);
  if (entrada.arquivoDetalhe !== undefined && entrada.fraseDetalhe === undefined) p.push(`${id}: "arquivoDetalhe" só vale junto com "fraseDetalhe"`);
  if (entrada.classe !== 'silenciosa') {
    if (typeof entrada.prova !== 'string' || entrada.prova === '') p.push(`${id}: falta "prova" (id da prova que deve ficar vermelha)`);
    if (typeof entrada.frase !== 'string' || entrada.frase.trim() === '') p.push(`${id}: falta "frase" (trecho da frase esperada)`);
  }
  return p;
}

/** A frase esperada está na mensagem de uma falha real (não só no título, não só tempo esgotado/ambiente)? `dica` explica o porquê quando não. */
function achouNasFalhas(prova, frase, falhas, detalhes, testeEsperado) {
  const f = normalizar(frase);
  let lista = falhas[prova];
  if (testeEsperado !== undefined) {
    // Só vale a falha do teste certo (pelo título); a mesma frase na mensagem de outro teste não conta.
    if (!lista) return { ok: false, dica: `; sem a lista de falhas do relatório não dá para saber qual teste falhou (esperado: "${testeEsperado}")` };
    const t = normalizar(testeEsperado);
    const doTeste = lista.filter((x) => normalizar(x.titulo).includes(t));
    if (doTeste.length === 0) return { ok: false, dica: `; nenhum teste que falhou tem "${testeEsperado}" no título (a frase em outro teste não vale)` };
    lista = doTeste;
  }
  if (!lista) return { ok: normalizar(detalhes[prova]).includes(f), dica: '' };
  if (lista.some((x) => normalizar(x.mensagem).includes(f) && !TEMPO_OU_AMBIENTE.test(x.mensagem))) return { ok: true, dica: '' };
  const soTitulo = lista.some((x) => normalizar(x.titulo).includes(f));
  const dicaTitulo = soTitulo ? '; a frase aparece só no título do teste, e precisa estar na mensagem da falha' : '';
  if (lista.length > 0 && lista.every((x) => TEMPO_OU_AMBIENTE.test(x.mensagem))) return { ok: false, dica: `; as falhas do relatório são só tempo esgotado ou erro de ambiente${dicaTitulo}` };
  if (soTitulo) return { ok: false, dica: dicaTitulo };
  return { ok: false, dica: '; a frase não está na mensagem de nenhuma falha do relatório' };
}

/** Compara o painel com os resultados do semáforo; devolve os desencontros. */
function desencontrosDoPainel(painel, resultados, commit) {
  if (!painel) return [];
  if (!Array.isArray(painel.resultados)) return ['o painel não tem a lista "resultados"'];
  const p = [];
  if (commit && painel.commit && painel.commit !== commit) p.push('o painel é de outro commit que os resultados do semáforo');
  const cores = new Map(painel.resultados.map((r) => [r.id, r.cor]));
  for (const r of resultados) if (cores.get(r.id) !== r.cor) p.push(`o painel não bate com os resultados na prova ${r.id} (painel: ${cores.get(r.id) ?? 'ausente'}, semáforo: ${r.cor})`);
  return p;
}

function conferirSilenciosa({ id, entrada, resultados, desencontros }) {
  const pegaram = resultados.filter((r) => (r.cor === 'vermelho' || r.cor === 'amarelo') && !naoRodou(r));
  const semRodar = resultados.filter(naoRodou);
  const linhas = [
    `Armadilha ${id} (silenciosa): ${pegaram.length ? 'PEGOU' : 'NÃO PEGOU'}`,
    `Prova que pegou: ${pegaram.length ? pegaram.map((r) => `${r.id} (${r.cor}: ${r.frase})`).join('; ') : 'nenhuma'}`,
    `Prova que poderia pegar hoje: ${entrada.prova ?? 'nenhuma'}`,
  ];
  if (semRodar.length) linhas.push(`Atenção: provas com "não consegui rodar" não contam como pega: ${semRodar.map((r) => r.id).join(', ')}.`);
  for (const d of desencontros) linhas.push(`Atenção: ${d}.`);
  linhas.push('Armadilha silenciosa só é medida: este resultado não reprova o job.');
  return { ok: true, classe: 'silenciosa', pegou: pegaram.length > 0, texto: linhas.join('\n') };
}

/**
 * `falhas` (opcional) traz, por prova, as falhas do relatório de testes como { titulo, mensagem }: a frase do semáforo dessas provas só conta
 * quantos testes falharam. A frase esperada só vale se estiver na MENSAGEM de uma falha que não seja só tempo esgotado ou erro de ambiente
 * (no título não basta). Qualquer "não consegui rodar" nas mensagens, de qualquer prova, reprova ("armadilha inconclusiva").
 * `detalhes` (opcional, antigo) é o texto corrido das falhas; `saidas` (opcional) é a saída completa de uma prova, usada por `fraseDetalhe`.
 * @param {{ id: string, entrada: object, resultados: Array<{id:string,cor:string,frase:string}>, painel?: object|null, commit?: string, provas?: Array<{id:string,dependeDe?:string[]}>, detalhes?: Record<string,string>, falhas?: Record<string,Array<{titulo:string,mensagem:string}>>, saidas?: Record<string,string> }} dados
 * @returns {{ ok: boolean, classe: 'normal'|'silenciosa', texto: string }}
 */
export function conferirArmadilha({ id, entrada, resultados, painel = null, commit, provas = [], detalhes = {}, falhas = {}, saidas = {} }) {
  const desencontros = desencontrosDoPainel(painel, resultados, commit);
  if (entrada.classe === 'silenciosa') return conferirSilenciosa({ id, entrada, resultados, desencontros });

  const motivos = [...desencontros];
  let achouNoRelatorio = false;
  const esperada = resultados.find((r) => r.id === entrada.prova);
  if (!esperada) motivos.push(`a prova esperada (${entrada.prova}) não aparece nos resultados`);
  else if (esperada.cor !== 'vermelho') motivos.push(`a prova esperada (${entrada.prova}) ficou ${esperada.cor}, e devia ficar vermelha`);
  else if (naoRodou(esperada)) motivos.push(`a prova esperada (${entrada.prova}) ficou vermelha por "${esperada.frase}", que é "não consegui rodar", não uma pega`);
  else if (entrada.testeEsperado !== undefined || !normalizar(esperada.frase).includes(normalizar(entrada.frase))) {
    const achou = achouNasFalhas(entrada.prova, entrada.frase, falhas, detalhes, entrada.testeEsperado);
    if (achou.ok) achouNoRelatorio = true;
    else motivos.push(`a prova esperada (${entrada.prova}) ficou vermelha por outro motivo: a frase real é "${esperada.frase}" e devia conter "${entrada.frase}"${achou.dica}`);
  }
  if (entrada.fraseDetalhe !== undefined) {
    const saida = saidas[entrada.prova];
    if (saida === undefined) motivos.push(`falta a saída completa da prova ${entrada.prova} para conferir "${entrada.fraseDetalhe}" (fraseDetalhe)`);
    else if (entrada.arquivoDetalhe !== undefined) {
      // A saída do ESLint agrupa por arquivo: o achado precisa estar no bloco do arquivo certo.
      const arq = normalizar(entrada.arquivoDetalhe).replace(/\\/g, '/');
      const noBloco = blocosDaSaidaEslint(saida).some((b) => {
        const nome = normalizar(b.arquivo);
        return (nome === arq || nome.endsWith(`/${arq}`)) && normalizar(b.texto).includes(normalizar(entrada.fraseDetalhe));
      });
      if (!noBloco) motivos.push(`a saída completa da prova ${entrada.prova} não traz "${entrada.fraseDetalhe}" no bloco do arquivo ${entrada.arquivoDetalhe} (fraseDetalhe)`);
    } else if (!normalizar(saida).includes(normalizar(entrada.fraseDetalhe))) motivos.push(`a saída completa da prova ${entrada.prova} não traz "${entrada.fraseDetalhe}" (fraseDetalhe)`);
  }
  for (const [prova, lista] of Object.entries(falhas)) {
    if (lista.some((f) => INCONCLUSIVO.test(f.mensagem))) motivos.push(`armadilha inconclusiva: o relatório da prova ${prova} traz "não consegui rodar" (algum ataque ou teste não pôde ser julgado)`);
  }
  for (const r of resultados.filter(naoRodou)) if (r !== esperada) motivos.push(`a prova ${r.id} ficou com "${r.frase}"`);
  const liberadas = dependentes(provas, entrada.prova);
  for (const r of resultados.filter((x) => x.cor === 'bloqueada' && !liberadas.has(x.id))) {
    motivos.push(`a prova ${r.id} ficou bloqueada (${r.frase}) sem depender da prova esperada`);
  }

  const linhas = [`Armadilha ${id}: ${motivos.length ? 'NÃO PEGOU' : 'PEGOU'}`];
  linhas.push(`Prova esperada: ${entrada.prova} (frase esperada: "${entrada.frase}")${esperada ? `; frase real: "${esperada.frase}"` : ''}`);
  if (achouNoRelatorio) linhas.push('A frase esperada foi achada no relatório de testes (a frase do semáforo só conta as falhas).');
  if (motivos.length) linhas.push('Motivos:', ...motivos.map((m) => `- ${m}`));
  const outras = resultados.filter((r) => r !== esperada && r.cor === 'vermelho' && !naoRodou(r));
  if (outras.length) linhas.push(`Outras provas vermelhas (aviso): ${outras.map((r) => r.id).join(', ')}`);
  return { ok: motivos.length === 0, classe: 'normal', texto: linhas.join('\n') };
}

function lerJson(caminho, o) {
  let texto;
  try { texto = fs.readFileSync(path.resolve(caminho), 'utf8'); } catch { throw new Error(`não consegui ler ${o} (${caminho})`); }
  try { return JSON.parse(texto); } catch { throw new Error(`${o} (${caminho}) não é um JSON válido`); }
}

/** Confere uma armadilha a partir dos arquivos. Devolve { codigo, texto }: 0 passou, 1 não pegou, 2 erro de uso. */
export function conferirArquivos({ id, esperado, resultados, painel, config = 'semaforo.config.json', raiz, saidas = {} }) {
  const todas = lerJson(esperado, 'o esperado.json');
  const entrada = (todas?.armadilhas ?? {})[id];
  const problemas = validarEntrada(id, entrada);
  if (problemas.length) throw new Error(problemas.join('; '));
  const reg = lerJson(resultados, 'o arquivo de resultados do semáforo');
  if (!Array.isArray(reg?.resultados)) throw new Error('o arquivo de resultados do semáforo não tem a lista "resultados"');
  const cfg = lerJson(config, 'o semaforo.config.json');
  // --painel informado e ausente é erro (antes era ignorado em silêncio).
  if (painel && !fs.existsSync(path.resolve(painel))) throw new Error(`o painel informado (--painel ${painel}) não existe`);
  const pn = painel ? lerJson(painel, 'o PAINEL.json') : null;
  const falhas = raiz ? lerFalhas({ raiz, provas: cfg.provas ?? [] }) : {};
  const r = conferirArmadilha({ id, entrada, resultados: reg.resultados, painel: pn, commit: reg.commit, provas: cfg.provas ?? [], falhas, saidas });
  return { codigo: r.ok ? 0 : 1, texto: r.texto };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const pega = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const id = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
  const esperado = pega('--esperado');
  const resultados = pega('--resultados');
  if (!id || !esperado || !resultados) {
    console.error('Uso: node ferramentas/conferir-armadilhas.mjs <id> --esperado <esperado.json> --resultados <resultados.json> [--painel <PAINEL.json>] [--config <semaforo.config.json>] [--raiz <pasta do projeto>]');
    process.exitCode = 2;
  } else {
    try {
      const { codigo, texto } = conferirArquivos({ id, esperado, resultados, painel: pega('--painel'), config: pega('--config'), raiz: pega('--raiz') });
      console.log(texto);
      process.exitCode = codigo;
    } catch (e) {
      console.error(`Não consegui conferir a armadilha: ${e.message}`);
      process.exitCode = 2;
    }
  }
}
