// Controle positivo: cada usuário faz, na própria organização, o que o manifesto permite, e tem de dar certo.
// Se falhar, o resultado é "não consegui rodar" (nunca "isolado"): sem isso um ataque recusado não prova nada.
// Cobre: tabelas (dono de A, membro de A, dono de B), visões, funções e o Storage (dono de A e dono de B, em cada bucket privado).
// O select do controle nunca é feito sem filtro. A linha "descartavel" que sobrar é apagada, pela chave, logo depois do controle das tabelas
// e antes do de visões, funções e Storage: assim o que o controle provar existir continua existindo nos ataques.
import { randomUUID } from 'node:crypto';
import { partirChaveFuncao } from './catalogo';
import type { Operacao } from './catalogo';
import type { Ator } from './ambiente';
import { naoRodou } from './ambiente';
import { exigeControleProprio, participantesSemControle } from './manifesto';
import { baixar, chamarFuncao, lerVisao, operar, planoDe, subir } from './operacoes';
import type { Ctx } from './operacoes';
import { colunasLegiveis, planejarLeitura } from './leitura';
import { acharAlvo, apagarPorChave, rodarSql } from './semear';
import { classificarResposta, preencherTexto, resolverObjeto } from './utilitarios';
import type { RespostaApi, Valores } from './utilitarios';

type Rec = Record<string, unknown>;
type Criada = { tabela: string; pk: Rec };

const ORDEM: Operacao[] = ['select', 'insert', 'update', 'delete'];
export const ARQUIVO_CONTROLE = 'controle.txt';

/** Valores dos marcadores para quem age: :tenant é o cliente alvo, :usuario é quem age, :membro é o membro de A, :extra é o usuário sem vínculo. */
export function valoresDe(ctx: Ctx, tenant: string, usuario: string): Valores {
  return { tenant, usuario, membro: ctx.membroA.id, extra: ctx.extra.id, uuid: randomUUID() };
}

/** Argumentos de cada função, resolvidos uma só vez com os valores de A (:usuario é o dono de A). Servem ao controle e aos ataques. */
export function resolverArgsDasFuncoes(ctx: Ctx): Record<string, Rec> {
  const args: Record<string, Rec> = {};
  for (const [funcao, info] of Object.entries(ctx.m.funcoes)) args[funcao] = resolverObjeto(info.args, valoresDe(ctx, ctx.tenantA, ctx.donoA.id));
  return args;
}

function exigirSucesso(resp: RespostaApi, o: string): Record<string, unknown> {
  const v = classificarResposta(resp, 'tabela');
  const linhas = Array.isArray(resp.data) ? (resp.data as Record<string, unknown>[]) : [];
  if (v.tipo !== 'passou' || !linhas[0]) throw naoRodou(`controle positivo falhou: ${o} (${v.motivo}). Sem isso um ataque recusado não prova nada`);
  return linhas[0];
}

/** Cria, pela conexão de catálogo, a linha em que o papel vai mexer (update ou delete sem insert) e devolve a chave dela. */
async function criarDescartavel(ctx: Ctx, tabela: string, sql: string, valores: Valores): Promise<Record<string, unknown>> {
  const linha = (await rodarSql(ctx.pg, sql, valores))[0];
  const pk = ctx.pks[tabela] ?? [];
  if (!linha || pk.length === 0 || pk.some((c) => !(c in linha))) {
    throw naoRodou(`o "descartavel" de ${tabela} precisa devolver a chave primária da linha (${pk.join(', ')}) com returning`);
  }
  return Object.fromEntries(pk.map((c) => [c, linha[c]]));
}

/** Devolve quantas operações deram certo de verdade (o controle só vale se for ao menos uma). */
async function controleDoPapel(ctx: Ctx, ator: Ator, papel: 'dono' | 'membro', tenant: string, rotulo: string, criadas: Criada[]): Promise<number> {
  let sucessos = 0;
  for (const [tabela, info] of Object.entries(ctx.m.tabelas)) {
    if (!exigeControleProprio(info)) continue; // partição exclusiva por cliente (semControleProprio): ninguém tem linha própria em todas; os ataques continuam
    const permitidas = ORDEM.filter((op) => info.papeis[papel].includes(op));
    const valores = valoresDe(ctx, tenant, ator.id);
    const plano = planoDe(ctx, tabela, 'authenticated');
    let linha: Rec | null = null;
    const mexe = permitidas.includes('update') || permitidas.includes('delete');
    if (mexe && !permitidas.includes('insert')) {
      if (!info.descartavel) throw naoRodou(`o manifesto de ${tabela} permite update ou delete sem insert e não tem "descartavel"`);
      linha = await criarDescartavel(ctx, tabela, info.descartavel, valores);
      if (!permitidas.includes('delete')) criadas.push({ tabela, pk: linha }); // com delete permitido, o próprio controle apaga a linha
    }
    // O select nunca é feito sem filtro. Se a coluna do cliente não é legível, filtra pela chave de uma linha do próprio cliente (achada pela conexão de catálogo).
    let chave: Rec = {};
    if (permitidas.includes('select') && !('erro' in plano) && plano.filtro === 'pk') {
      chave = (await acharAlvo(ctx.pg, tabela, { ...info, alvo: undefined }, ctx.pks[tabela] ?? [], { tenant, usuario: ator.id, membro: ctx.membroA.id })).pk;
    }
    for (const op of permitidas) {
      const o = `${ator.nome} (${papel} de ${rotulo}) fazendo ${op} em ${tabela}`;
      const resp = await operar(ator.cliente, tabela, info, op, { tenant, pk: op === 'select' ? chave : linha ?? {} }, valores, plano, 'controle');
      const lida = exigirSucesso(resp, o);
      sucessos += 1;
      if (op === 'insert') {
        const faltam = ctx.pks[tabela].filter((c) => !(c in lida));
        if (faltam.length > 0) throw naoRodou(`o insert em ${tabela} não devolveu a chave primária (${faltam.join(', ')})`);
        linha = Object.fromEntries(ctx.pks[tabela].map((c) => [c, lida[c]]));
      }
    }
  }
  return sucessos;
}

/** O dono de A lê cada visão filtrando o próprio cliente e recebe ao menos uma linha. */
async function controleVisoes(ctx: Ctx): Promise<void> {
  for (const v of ctx.cat.visoes) {
    const nome = `${v.esquema}.${v.nome}`;
    const coluna = ctx.m.visoes?.[nome]?.colunaTenant ?? 'tenant_id';
    const plano = planejarLeitura(colunasLegiveis(ctx.cat.colunas, nome, 'authenticated'), coluna, []);
    if ('erro' in plano) throw naoRodou(`controle positivo falhou: a visão ${nome} (${plano.erro}); declare visoes."${nome}".colunaTenant no manifesto`);
    const veredito = classificarResposta(await lerVisao(ctx.donoA.cliente, nome, coluna, ctx.tenantA, plano.colunas), 'tabela');
    if (veredito.tipo !== 'passou') throw naoRodou(`controle positivo falhou: o dono de A não recebeu nenhuma linha da visão ${nome} (${veredito.motivo})`);
  }
}

/** Um papel permitido chama cada função (de esquema exposto) com os argumentos de A e recebe resposta não vazia. */
async function controleFuncoes(ctx: Ctx): Promise<void> {
  for (const [funcao, info] of Object.entries(ctx.m.funcoes)) {
    const partes = partirChaveFuncao(funcao);
    if (!partes) throw naoRodou(`a chave de função "${funcao}" é torta (espaço ou nome vazio)`);
    if (!ctx.cat.esquemasExpostos.includes(partes.esquema)) continue;
    const cliente = info.papeis.includes('authenticated') ? ctx.donoA.cliente : ctx.anon;
    const v = classificarResposta(await chamarFuncao(cliente, funcao, ctx.argsFuncoes[funcao]), 'rpc');
    if (v.tipo !== 'passou') throw naoRodou(`controle positivo falhou: a função ${funcao} não devolveu resposta não vazia (${v.motivo})`);
  }
}

/** Em cada bucket privado, o dono de cada cliente sobe e baixa um arquivo na própria pasta. */
async function controleStorage(ctx: Ctx): Promise<void> {
  for (const st of ctx.m.storage ?? []) {
    for (const [dono, tenant, rotulo] of [[ctx.donoA, ctx.tenantA, 'A'], [ctx.donoB, ctx.tenantB, 'B']] as [Ator, string, string][]) {
      const caminho = `${preencherTexto(st.pasta, { tenant })}${ARQUIVO_CONTROLE}`;
      const sobe = classificarResposta(await subir(dono.cliente, st.bucket, caminho, `conteudo de controle ${randomUUID()}`, false), 'storage');
      if (sobe.tipo !== 'passou') throw naoRodou(`controle positivo falhou: o dono de ${rotulo} não conseguiu subir ${caminho} em ${st.bucket} (${sobe.motivo})`);
      const desce = classificarResposta(await baixar(dono.cliente, st.bucket, caminho), 'storage');
      if (desce.tipo !== 'passou') throw naoRodou(`controle positivo falhou: o dono de ${rotulo} não conseguiu baixar ${caminho} em ${st.bucket} (${desce.motivo})`);
    }
  }
}

/** Roda o controle positivo de tabelas, visões, funções e Storage. Falha com "não consegui rodar". */
export async function controlePositivo(ctx: Ctx): Promise<void> {
  const sem = participantesSemControle(ctx.m);
  if (sem.length > 0) throw naoRodou(sem.join('; '));
  const criadas: Criada[] = [];
  // O dono de B também: se a sessão dele não funcionasse, os ataques dele "recusados" não provariam nada.
  const quem: [string, Ator, 'dono' | 'membro', string, string][] = [
    ['o dono de A', ctx.donoA, 'dono', ctx.tenantA, 'A'], ['o membro de A', ctx.membroA, 'membro', ctx.tenantA, 'A'], ['o dono de B', ctx.donoB, 'dono', ctx.tenantB, 'B'],
  ];
  const zerados: string[] = [];
  for (const [nome, ator, papel, tenant, rotulo] of quem) {
    if ((await controleDoPapel(ctx, ator, papel, tenant, rotulo, criadas)) === 0) zerados.push(nome);
  }
  if (zerados.length > 0) throw naoRodou(`controle positivo: ${zerados.join(', ')} não teve nenhuma operação com sucesso real; sem isso os ataques dele não provam nada`);
  // A linha descartável que sobrou sai já, antes dos controles de visões, funções e Storage (e da soma "antes").
  for (const { tabela, pk } of criadas) await apagarPorChave(ctx.pg, tabela, pk);
  await controleVisoes(ctx);
  await controleFuncoes(ctx);
  await controleStorage(ctx);
}
