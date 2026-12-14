// Máquina de estados da fatia (seção 6.3 do desenho). Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ESTADOS, ErroLeitura, TEMAS_SEM_DEGRADADA, normalizarTema, problemasDaFatia, lerFatia, escreverFatia } from './cabecalho-fatia.mjs';

export { ESTADOS, ErroLeitura, lerFatia, escreverFatia };

/** @typedef {import('./cabecalho-fatia.mjs').Fatia} Fatia */

export class ErroTransicao extends Error {
  /** @param {string} mensagem */
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroTransicao';
  }
}

const FINAIS = new Set(['CONCLUIDA', 'PARADA']);

/** @param {Fatia} f @param {string} estado @param {Partial<Fatia>} [mudancas] @returns {Fatia} */
function ir(f, estado, mudancas = {}) {
  const nova = { ...f, temas: [...f.temas], ...mudancas, estado };
  if (estado === 'CONCLUIDA' && nova.critica && nova.amarelos > 0) {
    throw new ErroTransicao(`Fatia crítica com ${nova.amarelos} amarelo(s) pendente(s): leve ao dono antes de concluir.`);
  }
  return nova;
}

/** @param {Fatia} f @returns {Fatia} */
function aoDarVermelho(f) {
  if (f.correcoesDepois >= 1) return ir(f, 'PARADA');
  if (f.correcoesAntes < 2) return ir(f, 'CORRECAO', { correcoesAntes: f.correcoesAntes + 1 });
  if (!f.emergenciaUsada) return ir(f, 'CORRECAO', { emergenciaUsada: true });
  return ir(f, 'PARADA');
}

/** @param {Fatia} f @returns {Fatia} */
function aoDarVerde(f) {
  if (f.correcoesDepois >= 1) return ir(f, 'REVISAO_PONTUAL');
  return f.critica ? ir(f, 'REVISAO') : ir(f, 'CONCLUIDA');
}

/** @param {Fatia} f @returns {Fatia} */
function aoAutorizarDegradada(f) {
  if (f.temas.some((t) => TEMAS_SEM_DEGRADADA.includes(normalizarTema(t) ?? t))) {
    throw new ErroTransicao('Revisão degradada proibida em login, rls, dinheiro, fiscal ou semaforo.');
  }
  return ir(f, 'REVISAO', { degradadaAutorizada: true });
}

/** @param {Fatia} f @returns {Fatia} */
function aoReiniciar(f) {
  return ir(f, 'ORDEM', {
    correcoesAntes: 0, emergenciaUsada: false, correcoesDepois: 0, amarelos: 0, degradadaAutorizada: false,
  });
}

/** @type {Record<string, Record<string, (f: Fatia) => Fatia>>} */
const TRANSICOES = {
  ORDEM: { iniciar: (f) => ir(f, 'EM_CONSTRUCAO') },
  EM_CONSTRUCAO: { entregar: (f) => ir(f, 'SEMAFORO') },
  CORRECAO: { entregar: (f) => ir(f, 'SEMAFORO') },
  CORRECAO_POS_REVISAO: { entregar: (f) => ir(f, 'SEMAFORO') },
  SEMAFORO: { vermelho: aoDarVermelho, verde: aoDarVerde },
  REVISAO: {
    revisao_ok: (f) => ir(f, 'CONCLUIDA'),
    revisao_com_achados: (f) => ir(f, 'CORRECAO_POS_REVISAO', { correcoesDepois: 1 }),
    revisao_indisponivel: (f) => ir(f, 'AGUARDANDO_REVISAO'),
  },
  AGUARDANDO_REVISAO: {
    revisao_disponivel: (f) => ir(f, 'REVISAO'),
    degradada_autorizada: aoAutorizarDegradada,
  },
  REVISAO_PONTUAL: {
    pontual_ok: (f) => ir(f, 'CONCLUIDA'),
    pontual_falhou: (f) => ir(f, 'PARADA'),
  },
  PARADA: { nova_ordem: aoReiniciar },
  CONCLUIDA: {},
};

/**
 * Aplica um evento e devolve uma cópia da fatia. Não altera a original.
 * @param {Fatia} fatia
 * @param {string} evento
 * @returns {Fatia}
 */
export function aplicarEvento(fatia, evento) {
  const nova = aplicarSemValidar(fatia, evento);
  const problemas = problemasDaFatia(nova);
  if (problemas.length) throw new ErroTransicao(`O evento "${evento}" deixaria a fatia incoerente: ${problemas.join(' ')}`);
  return nova;
}

/** @param {Fatia} fatia @param {string} evento @returns {Fatia} */
function aplicarSemValidar(fatia, evento) {
  const invalido = () => new ErroTransicao(`A fatia em ${fatia.estado} não pode receber "${evento}".`);
  if (!ESTADOS.includes(fatia.estado)) throw new ErroTransicao(`Estado inválido: ${fatia.estado}.`);
  if (!FINAIS.has(fatia.estado)) {
    if (evento === 'amarelo') return ir(fatia, fatia.estado, { amarelos: fatia.amarelos + 1 });
    if (evento === 'amarelo_resolvido') return ir(fatia, fatia.estado, { amarelos: Math.max(0, fatia.amarelos - 1) });
    if (evento === 'parar') return ir(fatia, 'PARADA');
  }
  const acao = Object.hasOwn(TRANSICOES[fatia.estado], evento) ? TRANSICOES[fatia.estado][evento] : null;
  if (!acao) throw invalido();
  return acao(fatia);
}

/**
 * Que referência o evento exige na linha de comando: o relatório (arquivo que existe),
 * a decisão do dono (texto), o painel do semáforo (PAINEL.json) ou nada.
 * @param {string} evento
 * @returns {'relatorio' | 'decisao' | 'painel' | null}
 */
export function exigeReferencia(evento) {
  if (['revisao_ok', 'revisao_com_achados', 'pontual_ok', 'pontual_falhou'].includes(evento)) return 'relatorio';
  if (['degradada_autorizada', 'nova_ordem'].includes(evento)) return 'decisao';
  if (evento === 'verde') return 'painel';
  return null;
}

const PROXIMOS = {
  ORDEM: 'Dar a ordem de serviço ao construtor e iniciar a fatia (evento "iniciar").',
  EM_CONSTRUCAO: 'O construtor trabalha e entrega a fatia (evento "entregar").',
  SEMAFORO: 'Rodar o semáforo (testes e verificações) e registrar "verde" ou "vermelho".',
  CORRECAO: 'O construtor corrige o que o semáforo apontou e entrega de novo (evento "entregar").',
  REVISAO: 'Pedir a revisão a outro modelo e registrar o resultado ("revisao_ok", "revisao_com_achados" ou "revisao_indisponivel").',
  CORRECAO_POS_REVISAO: 'O construtor corrige os achados da revisão e entrega de novo (evento "entregar"). Só há esta correção.',
  REVISAO_PONTUAL: 'Conferir só o que foi corrigido e registrar "pontual_ok" ou "pontual_falhou".',
  AGUARDANDO_REVISAO: 'O revisor não está disponível. Esperar ("revisao_disponivel") ou pedir ao dono autorização para revisão degradada ("degradada_autorizada").',
  CONCLUIDA: 'Fatia concluída. Nada a fazer; siga para a próxima.',
  PARADA: 'Fatia parada: o teto de correções foi atingido ou alguém parou. Levar ao dono; só ele decide uma "nova_ordem".',
};

/**
 * @param {Fatia} fatia
 * @returns {string}
 */
export function proximoPasso(fatia) {
  const base = PROXIMOS[fatia.estado] ?? `Estado desconhecido: ${fatia.estado}.`;
  const aviso = fatia.amarelos > 0 ? ` Atenção: ${fatia.amarelos} amarelo(s) pendente(s).` : '';
  return base + aviso;
}

/** Relatório: arquivo que existe, não vazio, com "Modelo:" na primeira linha não vazia. @param {string} evento @param {string} ref */
function conferirRelatorio(evento, ref) {
  const caminho = ref ? path.resolve(ref) : '';
  if (!(ref && fs.existsSync(caminho) && fs.statSync(caminho).isFile())) {
    throw new ErroTransicao(`O evento "${evento}" exige, como 3º argumento, o caminho de um arquivo de relatório que exista.`);
  }
  const primeira = fs.readFileSync(caminho, 'utf8').split(/\r?\n/).find((l) => l.trim() !== '');
  if (primeira === undefined) throw new ErroTransicao(`O relatório "${ref}" está vazio.`);
  if (!primeira.trim().startsWith('Modelo:')) {
    throw new ErroTransicao(`O relatório "${ref}" precisa começar com uma linha "Modelo: <ID do modelo>".`);
  }
}

/** Decisão: ARQUIVO#ID, com o arquivo existente e contendo o ID. @param {string} evento @param {string} ref */
function conferirDecisao(evento, ref) {
  const corte = ref.lastIndexOf('#');
  const arquivo = corte > 0 ? ref.slice(0, corte).trim() : '';
  const id = corte > 0 ? ref.slice(corte + 1).trim() : '';
  if (!arquivo || !id) {
    throw new ErroTransicao(`O evento "${evento}" exige, como 3º argumento, a referência da decisão do dono no formato ARQUIVO#ID (por exemplo docs/projeto/DECISOES.md#D12).`);
  }
  const caminho = path.resolve(arquivo);
  if (!(fs.existsSync(caminho) && fs.statSync(caminho).isFile())) {
    throw new ErroTransicao(`O arquivo de decisões "${arquivo}" não existe.`);
  }
  const idExato = new RegExp(`(?<![0-9A-Za-z])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Za-z])`);
  if (!idExato.test(fs.readFileSync(caminho, 'utf8'))) {
    throw new ErroTransicao(`A decisão "${id}" não aparece em "${arquivo}".`);
  }
}

/** Painel: PAINEL.json existente, do commit atual; crítica exige geral "verde" e todas as provas verdes, não crítica aceita "verde" ou "verde-parcial" com todas as provas locais da config verdes. */
function conferirPainel(fatia, ref) {
  const caminho = ref ? path.resolve(ref) : '';
  if (!(ref && fs.existsSync(caminho) && fs.statSync(caminho).isFile())) {
    throw new ErroTransicao('O evento "verde" exige, como 3º argumento, o caminho de um arquivo PAINEL.json que exista.');
  }
  let painel;
  try { painel = JSON.parse(fs.readFileSync(caminho, 'utf8')); }
  catch { throw new ErroTransicao(`O painel "${ref}" não é um JSON válido.`); }
  let head;
  try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch { throw new ErroTransicao('Não consegui ler o commit atual do Git para conferir o painel.'); }
  if (!painel || painel.commit !== head) {
    throw new ErroTransicao(`O painel "${ref}" é do commit "${painel?.commit ?? 'ausente'}", diferente do commit atual "${head}".`);
  }
  const aceitos = fatia.critica ? ['verde'] : ['verde', 'verde-parcial'];
  if (!aceitos.includes(painel.geral)) {
    throw new ErroTransicao(fatia.critica
      ? `Fatia crítica exige painel do CI completo com geral "verde" (veio "${painel.geral}").`
      : `O painel "${ref}" não está verde (veio "${painel.geral}").`);
  }
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'semaforo.config.json'), 'utf8')); }
  catch { throw new ErroTransicao('Não consegui ler semaforo.config.json para conferir as provas do painel.'); }
  const provas = Array.isArray(cfg?.provas) ? cfg.provas : [];
  if (!provas.length) throw new ErroTransicao('semaforo.config.json está sem provas cadastradas.');
  const mapa = new Map((Array.isArray(painel.resultados) ? painel.resultados : []).map((r) => [r?.id, r?.cor]));
  if (fatia.critica) {
    if (painel.noCi !== true) {
      throw new ErroTransicao('Fatia crítica exige painel gerado no CI (noCi: true).');
    }
    const faltam = provas.map((p) => p?.id).filter((id) => !id || mapa.get(id) !== 'verde');
    if (faltam.length) {
      throw new ErroTransicao(`Painel da fatia crítica incompleto ou com prova não verde (${faltam.join(', ')}).`);
    }
    return;
  }
  // Não crítica: todas as provas do perfil "local" precisam estar no painel, verdes (amarelo só se a prova aceita amarelo).
  const faltam = provas
    .filter((p) => p?.perfil === 'local')
    .filter((p) => {
      const cor = mapa.get(p.id);
      return !(cor === 'verde' || (cor === 'amarelo' && p.seFalhar === 'amarelo'));
    })
    .map((p) => p.id ?? '(sem id)');
  if (faltam.length) {
    throw new ErroTransicao(`Painel incompleto ou com prova local não verde (${faltam.join(', ')}).`);
  }
}

/** @param {string[]} args @returns {number} */
function executarCli(args) {
  const [arquivo, evento, referencia] = args;
  if (!arquivo) {
    console.error('Uso: node estado-fatia.mjs <arquivo-da-fatia> [evento] [relatorio-ou-decisao-ou-painel]');
    return 1;
  }
  try {
    const texto = fs.readFileSync(arquivo, 'utf8');
    let fatia = lerFatia(texto);
    if (evento) {
      const tipo = exigeReferencia(evento);
      const ref = (referencia ?? '').trim();
      if (tipo === 'relatorio') conferirRelatorio(evento, ref);
      if (tipo === 'decisao') conferirDecisao(evento, ref);
      if (tipo === 'painel') conferirPainel(fatia, ref);
      const antes = fatia.estado;
      fatia = aplicarEvento(fatia, evento);
      const data = new Date().toISOString().slice(0, 10);
      fs.writeFileSync(arquivo, escreverFatia(texto, fatia, `${data}: ${evento} (${antes} -> ${fatia.estado})${tipo ? ` [${ref}]` : ''}`), 'utf8');
    }
    console.log(`Fatia ${fatia.id}: estado ${fatia.estado}.`);
    console.log(`Próximo passo: ${proximoPasso(fatia)}`);
    return 0;
  } catch (erro) {
    console.error(erro instanceof ErroTransicao || erro instanceof ErroLeitura
      ? erro.message : `Não consegui processar "${arquivo}": ${erro.message}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = executarCli(process.argv.slice(2));
}
