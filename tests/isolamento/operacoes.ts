// Operações feitas sempre pelo cliente da API do Supabase (REST e Storage), nunca pela conexão de catálogo.
import type { Client } from 'pg';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Catalogo, InfoTabela, Manifesto, Operacao } from './catalogo';
import { partirChaveFuncao } from './catalogo';
import type { Ator } from './ambiente';
import { naoRodou } from './ambiente';
import { colunasLegiveis, escolherFiltro, planejarLeitura } from './leitura';
import type { PlanoLeitura } from './leitura';
import { resolverObjeto } from './utilitarios';
import type { ErroApi, RespostaApi, Valores } from './utilitarios';

type Rec = Record<string, unknown>;
type RespostaBruta = { data: unknown; count?: number | null; error: (ErroApi & { statusCode?: string | number }) | null };
type ComContagem = { count: 'exact' };
/** Só o pedaço do construtor de consultas que usamos (evita depender dos tipos genéricos do pacote). */
type Consulta = PromiseLike<RespostaBruta> & {
  eq(coluna: string, valor: unknown): Consulta;
  match(filtro: Rec): Consulta;
  limit(n: number): Consulta;
  select(): Consulta;
};
type Construtor = {
  select(colunas: string): Consulta;
  insert(linha: Rec, opcoes?: ComContagem): Consulta;
  update(linha: Rec, opcoes?: ComContagem): Consulta;
  delete(opcoes?: ComContagem): Consulta;
};

export const dividir = (nome: string): [string, string] => {
  const i = nome.indexOf('.');
  return [nome.slice(0, i), nome.slice(i + 1)];
};
/** A chave da função no manifesto pode trazer a assinatura: "public.f(uuid)". O RPC usa só esquema e nome. */
export function dividirFuncao(chave: string): [string, string] {
  // A mesma partição da descoberta (partirChaveFuncao): chave torta não é "consertada" aqui, vira "não consegui rodar".
  const p = partirChaveFuncao(chave);
  if (!p) throw naoRodou(`chave de função torta no manifesto: "${chave}"`);
  return [p.esquema, p.nome];
}
export const colunaTenant = (info: InfoTabela): string => info.colunaTenant ?? 'tenant_id';

/** Normaliza a resposta (erro do REST, do RPC ou do Storage) para o formato que o classificador entende. */
export function paraResposta(r: RespostaBruta): RespostaApi {
  const e = r.error;
  return { data: r.data, count: r.count ?? null, error: e ? { code: e.code, message: e.message, status: e.status ?? e.statusCode } : null };
}

export type Alvo = { tenant: string; pk: Rec };

/** Tudo o que controle e ataques precisam: o manifesto, o catálogo, os clientes (A e B), os usuários de teste e a linha-alvo de cada tabela. */
export type Ctx = {
  m: Manifesto;
  cat: Catalogo;
  pg: Client; // conexão de catálogo: cria e apaga a linha "descartavel" do controle positivo e busca chaves de linhas próprias; nunca ataca
  anon: SupabaseClient;
  donoA: Ator;
  membroA: Ator;
  donoB: Ator;
  extra: Ator; // usuário de teste sem vínculo com nenhum cliente (marcador :extra)
  tenantA: string;
  tenantB: string;
  alvos: Record<string, Alvo>;
  pks: Record<string, string[]>;
  /** Argumentos de cada função, resolvidos uma só vez com os valores de A (item 1 do ciclo 2). */
  argsFuncoes: Record<string, Rec>;
};

export type Papel = 'anon' | 'authenticated';

/** Plano de leitura da tabela para o papel: só as colunas que ele pode ler. */
export function planoDe(ctx: Ctx, tabela: string, papel: Papel): PlanoLeitura {
  return planejarLeitura(colunasLegiveis(ctx.cat.colunas, tabela, papel), colunaTenant(ctx.m.tabelas[tabela]), ctx.pks[tabela] ?? []);
}

/**
 * Faz uma operação numa tabela. Select miram o cliente (ou a chave da linha, se a coluna do cliente não é legível); nunca leem sem filtro.
 * Update e delete miram a linha pela chave primária.
 * Modo "ataque": gravação SEM pedir a linha de volta, com contagem exata (RETURNING também aplicaria as políticas de leitura).
 * Modo "controle": gravação com .select(), porque precisa da chave da linha criada.
 */
export async function operar(
  c: SupabaseClient, tabela: string, info: InfoTabela, op: Operacao, alvo: Alvo, valores: Valores, plano: PlanoLeitura, modo: 'ataque' | 'controle',
): Promise<RespostaApi> {
  const [esquema, nome] = dividir(tabela);
  const t = c.schema(esquema).from(nome) as unknown as Construtor;
  const contar: ComContagem | undefined = modo === 'ataque' ? { count: 'exact' } : undefined;
  const volta = (q: Consulta): Consulta => (modo === 'controle' ? q.select() : q);
  if (op === 'select') {
    if ('erro' in plano) throw naoRodou(`${tabela}: ${plano.erro}`);
    const f = escolherFiltro(plano, alvo.pk);
    if ('erro' in f) throw naoRodou(`${tabela}: ${f.erro}`);
    const q = t.select(plano.colunas.join(','));
    return paraResposta(f.filtro === 'tenant' ? await q.eq(colunaTenant(info), alvo.tenant) : await q.match(alvo.pk));
  }
  const semChave = Object.keys(alvo.pk).length === 0;
  // Sem a chave da linha só se filtra pelo cliente, e só em partição exclusiva por cliente (semControleProprio); nunca sem filtro.
  const miraLinha = (q: Consulta): Consulta => (semChave ? q.eq(colunaTenant(info), alvo.tenant) : q.match(alvo.pk));
  if (op !== 'insert' && semChave && !info.semControleProprio) throw naoRodou(`${tabela}: ${op} sem a chave da linha; o teste nunca altera nem apaga sem filtro`);
  if (op === 'insert') return paraResposta(await volta(t.insert(resolverObjeto(info.inserir, valores), contar)));
  if (op === 'update') return paraResposta(await volta(miraLinha(t.update(resolverObjeto(info.alterar, valores), contar))));
  return paraResposta(await volta(miraLinha(t.delete(contar))));
}

/** Lê uma tabela sem filtro de cliente, pedindo uma linha só (qualquer linha já é vazamento). */
export async function lerSemFiltro(c: SupabaseClient, tabela: string, colunas: string[]): Promise<RespostaApi> {
  const [esquema, nome] = dividir(tabela);
  const t = c.schema(esquema).from(nome) as unknown as Construtor;
  return paraResposta(await t.select(colunas.length > 0 ? colunas.join(',') : '*').limit(1));
}

/** Lê uma visão. Com tenant, filtra pelo cliente; sem tenant (anon), lê sem filtro as colunas dadas e pede só uma linha (qualquer linha já é vazamento). */
export async function lerVisao(c: SupabaseClient, visao: string, coluna: string, tenant: string | null, colunas: string[]): Promise<RespostaApi> {
  const [esquema, nome] = dividir(visao);
  const t = c.schema(esquema).from(nome) as unknown as Construtor;
  const q = t.select(colunas.join(','));
  return paraResposta(tenant === null ? await q.limit(1) : await q.eq(coluna, tenant));
}

/** Chama uma função pelo RPC. */
export async function chamarFuncao(c: SupabaseClient, funcao: string, args: Rec): Promise<RespostaApi> {
  const [esquema, nome] = dividirFuncao(funcao);
  const s = c.schema(esquema) as unknown as { rpc(nome: string, args: Rec): PromiseLike<RespostaBruta> };
  return paraResposta(await s.rpc(nome, args));
}

export async function baixar(c: SupabaseClient, bucket: string, caminho: string): Promise<RespostaApi> {
  return paraResposta((await c.storage.from(bucket).download(caminho)) as unknown as RespostaBruta);
}

export async function subir(c: SupabaseClient, bucket: string, caminho: string, conteudo: string, sobrescrever: boolean): Promise<RespostaApi> {
  const r = await c.storage.from(bucket).upload(caminho, Buffer.from(conteudo), { upsert: sobrescrever, contentType: 'text/plain' });
  return paraResposta(r as unknown as RespostaBruta);
}

/** Sobrescrita direta de um objeto que já existe (update() do Storage, um caminho diferente do upload com upsert). */
export async function atualizar(c: SupabaseClient, bucket: string, caminho: string, conteudo: string): Promise<RespostaApi> {
  const r = await c.storage.from(bucket).update(caminho, Buffer.from(conteudo), { contentType: 'text/plain' });
  return paraResposta(r as unknown as RespostaBruta);
}

/** Exclusão de um objeto que já existe (remove() do Storage). Lista vazia na resposta = nada foi apagado. */
export async function remover(c: SupabaseClient, bucket: string, caminho: string): Promise<RespostaApi> {
  const r = await c.storage.from(bucket).remove([caminho]);
  return paraResposta(r as unknown as RespostaBruta);
}
