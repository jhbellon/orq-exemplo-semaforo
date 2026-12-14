// Ataques: sempre pelo cliente da API (chave anon ou sessão de usuário de teste), nunca pela conexão pg nem pela chave de serviço.
// "Recusado" = zero linhas, 42501 ou recusa da política. "Passou" = vazamento (a prova fica vermelha).
// Ataque que não dá para julgar NÃO interrompe os outros: entra em "inconclusivos" ("não consegui rodar: ...").
import type { SupabaseClient } from '@supabase/supabase-js';
import { partirChaveFuncao } from './catalogo';
import type { Operacao } from './catalogo';
import { naoRodou, textoDoErro } from './ambiente';
import { ARQUIVO_CONTROLE, valoresDe } from './controle';
import { colunasLegiveis, planejarLeitura, planoSemFiltro } from './leitura';
import { atualizar, baixar, chamarFuncao, lerSemFiltro, lerVisao, operar, planoDe, remover, subir } from './operacoes';
import type { Ctx, Papel } from './operacoes';
import { classificarGravacao, classificarRemocao, classificarResposta, preencherTexto } from './utilitarios';
import type { RespostaApi, TipoAlvo } from './utilitarios';

const TODAS: Operacao[] = ['select', 'insert', 'update', 'delete'];

export type Achados = { vazamentos: string[]; inconclusivos: string[] };
type Atacante = { nome: string; cliente: SupabaseClient; usuario: string; papel: Papel; ops: Operacao[] };

/** Roda um ataque e julga: vazamento vai para a lista; o que não dá para julgar (ou qualquer exceção) vira inconclusivo. */
async function atacar(ach: Achados, o: string, fazer: () => Promise<RespostaApi>, tipo: TipoAlvo | 'gravacao' | 'remocao', codigosRecusa: string[] = []): Promise<void> {
  try {
    const resp = await fazer();
    const v = tipo === 'gravacao' ? classificarGravacao(resp, codigosRecusa) : tipo === 'remocao' ? classificarRemocao(resp) : classificarResposta(resp, tipo, codigosRecusa);
    if (v.tipo === 'passou') ach.vazamentos.push(`VAZAMENTO: ${o} (${v.motivo})`);
    else if (v.tipo === 'nao-rodou') ach.inconclusivos.push(`não consegui rodar: ${o}: ${v.motivo}`);
  } catch (e) {
    ach.inconclusivos.push(`não consegui rodar: ${o}: ${textoDoErro(e).replace(/^não consegui rodar: /, '')}`);
  }
}

async function atacarTabela(ctx: Ctx, tabela: string, atacantes: Atacante[], ach: Achados): Promise<void> {
  const info = ctx.m.tabelas[tabela];
  for (const a of atacantes) {
    const plano = planoDe(ctx, tabela, a.papel);
    for (const op of a.ops) {
      const valores = valoresDe(ctx, ctx.tenantA, a.usuario);
      const o = `${a.nome} tentou ${op} em ${tabela} do cliente A`;
      await atacar(ach, o, () => operar(a.cliente, tabela, info, op, ctx.alvos[tabela], valores, plano, 'ataque'), op === 'select' ? 'tabela' : 'gravacao');
    }
    if (a.papel === 'anon') {
      const legiveis = colunasLegiveis(ctx.cat.colunas, tabela, 'anon');
      await atacar(ach, `anon leu ${tabela} sem filtro de cliente`, () => lerSemFiltro(a.cliente, tabela, legiveis), 'tabela');
    }
  }
}

/** anon lê a visão sem filtro de cliente, só com as colunas legíveis para ele (a coluna do cliente não é exigida); o dono de B filtra pelo cliente A. */
async function atacarVisoes(ctx: Ctx, ach: Achados): Promise<void> {
  const quem: [string, SupabaseClient, Papel, string | null][] = [['anon', ctx.anon, 'anon', null], ['o dono de B', ctx.donoB.cliente, 'authenticated', ctx.tenantA]];
  for (const v of ctx.cat.visoes) {
    const nome = `${v.esquema}.${v.nome}`;
    const coluna = ctx.m.visoes?.[nome]?.colunaTenant ?? 'tenant_id';
    for (const [quemNome, cliente, papel, tenant] of quem) {
      const o = `${quemNome} leu a visão ${nome}${tenant ? ' filtrando o cliente A' : ' sem filtro de cliente'}`;
      await atacar(ach, o, async () => {
        const legiveis = colunasLegiveis(ctx.cat.colunas, nome, papel);
        if (tenant === null) return lerVisao(cliente, nome, coluna, null, planoSemFiltro(legiveis).colunas);
        const plano = planejarLeitura(legiveis, coluna, []);
        if ('erro' in plano) throw naoRodou(`a visão ${nome}: ${plano.erro}; declare visoes."${nome}".colunaTenant no manifesto`);
        return lerVisao(cliente, nome, coluna, tenant, plano.colunas);
      }, 'tabela');
    }
  }
}

async function atacarFuncoes(ctx: Ctx, ach: Achados): Promise<void> {
  for (const [funcao, info] of Object.entries(ctx.m.funcoes)) {
    // Função fora dos esquemas expostos não tem RPC: fica só na descoberta.
    const partes = partirChaveFuncao(funcao);
    if (!partes) throw naoRodou(`a chave de função "${funcao}" é torta (espaço ou nome vazio)`);
    if (!ctx.cat.esquemasExpostos.includes(partes.esquema)) continue;
    const codigos = info.codigosRecusa ?? [];
    // Os mesmos argumentos do controle (resolvidos uma só vez com os valores de A): anon e dono de B chamam com o que o dono de A usou.
    const args = ctx.argsFuncoes[funcao];
    await atacar(ach, `anon chamou ${funcao} com argumentos do cliente A`, () => chamarFuncao(ctx.anon, funcao, args), 'rpc', codigos);
    await atacar(ach, `o dono de B chamou ${funcao} com argumentos do cliente A`, () => chamarFuncao(ctx.donoB.cliente, funcao, args), 'rpc', codigos);
  }
}

/** Para cada bucket privado do manifesto: anon e o dono de B tentam baixar, subir e sobrescrever na pasta do cliente A. */
async function atacarStorage(ctx: Ctx, ach: Achados): Promise<void> {
  for (const st of ctx.m.storage ?? []) {
    const pasta = preencherTexto(st.pasta, { tenant: ctx.tenantA });
    const existente = `${pasta}${ARQUIVO_CONTROLE}`;
    const quem: [string, SupabaseClient][] = [['anon', ctx.anon], ['o dono de B', ctx.donoB.cliente]];
    for (const [nome, c] of quem) {
      const sufixo = nome === 'anon' ? 'anon' : 'b';
      await atacar(ach, `${nome} tentou baixar ${st.bucket}/${existente} do cliente A`, () => baixar(c, st.bucket, existente), 'storage');
      await atacar(ach, `${nome} tentou subir ${st.bucket}/${pasta}ataque-${sufixo}.txt na pasta do cliente A`, () => subir(c, st.bucket, `${pasta}ataque-${sufixo}.txt`, 'conteudo do ataque', false), 'storage');
      await atacar(ach, `${nome} tentou sobrescrever ${st.bucket}/${existente} do cliente A (upload com upsert)`, () => subir(c, st.bucket, existente, `sobrescrito por ${nome}`, true), 'storage');
      await atacar(ach, `${nome} tentou sobrescrever ${st.bucket}/${existente} do cliente A (update direto)`, () => atualizar(c, st.bucket, existente, `atualizado por ${nome}`), 'storage');
    }
    // A exclusão vem por último: se algum deles conseguir apagar o objeto, os outros ataques acima já rodaram com ele de pé.
    for (const [nome, c] of quem) {
      await atacar(ach, `${nome} tentou excluir ${st.bucket}/${existente} do cliente A (remove)`, () => remover(c, st.bucket, existente), 'remocao');
    }
  }
}

/** Roda todos os ataques e devolve os vazamentos e os ataques inconclusivos (as duas listas vazias = tudo recusado). */
export async function rodarAtaques(ctx: Ctx): Promise<Achados> {
  const ach: Achados = { vazamentos: [], inconclusivos: [] };
  for (const [tabela, info] of Object.entries(ctx.m.tabelas)) {
    const proibidas = (papel: 'dono' | 'membro'): Operacao[] => TODAS.filter((op) => !info.papeis[papel].includes(op));
    // :usuario nos ataques que precisam de usuário real: o :extra (sem vínculo) para quem não é de B; o próprio dono de B para B.
    await atacarTabela(ctx, tabela, [
      { nome: 'anon', cliente: ctx.anon, usuario: ctx.extra.id, papel: 'anon', ops: TODAS },
      { nome: 'o dono de B', cliente: ctx.donoB.cliente, usuario: ctx.donoB.id, papel: 'authenticated', ops: TODAS },
      { nome: 'o membro de A', cliente: ctx.membroA.cliente, usuario: ctx.extra.id, papel: 'authenticated', ops: proibidas('membro') },
      { nome: 'o dono de A', cliente: ctx.donoA.cliente, usuario: ctx.extra.id, papel: 'authenticated', ops: proibidas('dono') },
    ], ach);
  }
  await atacarVisoes(ctx, ach);
  await atacarFuncoes(ctx, ach);
  await atacarStorage(ctx, ach);
  return ach;
}
