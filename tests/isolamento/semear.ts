// Parte do teste que usa a conexão de catálogo (pg): ler o catálogo, semear, achar a linha-alvo e tirar as somas de conferência.
// Aqui só se lê o catálogo, se semeia dados inventados e se apaga, pela chave, a linha descartável do controle. Nenhum ataque passa por esta conexão.
import type { Client } from 'pg';
import {
  SQL_BUCKETS, SQL_CHAVE_PRIMARIA, SQL_COLUNAS, SQL_FUNCOES, SQL_OBJETOS_STORAGE, SQL_POLITICAS,
  SQL_TABELAS, SQL_VISOES, problemaDaLimpeza, quotarIdent, quotarTabela, sqlApagarPorChave, sqlSoma,
} from './catalogo';
import type { Catalogo, InfoTabela, Manifesto } from './catalogo';
import { naoRodou, textoDoErro } from './ambiente';
import { resolverObjeto, trocarMarcadores } from './utilitarios';
import type { Valores } from './utilitarios';
import { colunaTenant } from './operacoes';
import type { Alvo } from './operacoes';

export type Pks = Record<string, string[]>;

/** Roda um SQL do manifesto trocando os marcadores por parâmetros. */
export async function rodarSql(pg: Client, sql: string, valores: Valores): Promise<Record<string, unknown>[]> {
  const q = trocarMarcadores(sql, valores);
  try {
    return (await pg.query(q.texto, q.params)).rows;
  } catch (e) {
    throw naoRodou(`o SQL do manifesto falhou (${textoDoErro(e)}): ${sql}`);
  }
}

async function ler(pg: Client, sql: string, params: unknown[]): Promise<Record<string, unknown>[]> {
  try {
    return (await pg.query(sql, params)).rows;
  } catch (e) {
    throw naoRodou(`consulta ao catálogo falhou (${textoDoErro(e)})`);
  }
}

/** Lê o catálogo dos esquemas expostos (e as funções de todos os esquemas, menos pg_catalog e information_schema). */
export async function lerCatalogo(pg: Client, esquemas: string[]): Promise<Catalogo> {
  const [tabelas, colunas, visoes, funcoes, buckets, politicas] = [
    await ler(pg, SQL_TABELAS, [esquemas]), await ler(pg, SQL_COLUNAS, [esquemas]), await ler(pg, SQL_VISOES, [esquemas]),
    await ler(pg, SQL_FUNCOES, [['pg_catalog', 'information_schema']]), await ler(pg, SQL_BUCKETS, []), await ler(pg, SQL_POLITICAS, []),
  ];
  return { esquemasExpostos: esquemas, tabelas, colunas, visoes, funcoes, buckets, politicas } as unknown as Catalogo;
}

/** Cria o cliente (organização) e devolve o id. */
export async function criarOrganizacao(pg: Client, m: Manifesto, nome: string): Promise<string> {
  const linhas = await rodarSql(pg, m.cliente.criar, { nome });
  const id = linhas[0] ? Object.values(linhas[0])[0] : undefined;
  if (typeof id !== 'string' || id === '') throw naoRodou('cliente.criar precisa devolver o id da organização (returning id)');
  return id;
}

export async function vincular(pg: Client, m: Manifesto, tenant: string, usuario: string, papel: 'dono' | 'membro'): Promise<void> {
  await rodarSql(pg, m.cliente.vincular, { tenant, usuario, papel });
}

/** Semeia as tabelas que têm "semear" para um cliente. */
export async function semearTabelas(pg: Client, m: Manifesto, tenant: string, usuario: string): Promise<void> {
  for (const info of Object.values(m.tabelas)) {
    if (!info.semear) continue;
    // Partição exclusiva por cliente (semControleProprio): o mesmo SQL de semear pode ser recusado para o cliente que não é o dela.
    // Aqui a recusa é esperada e ignorada; a falta de linha nos dois clientes é conferida depois (decidirAlvoDeA).
    if (info.semControleProprio) await rodarSql(pg, info.semear, { tenant, usuario }).catch(() => undefined);
    else await rodarSql(pg, info.semear, { tenant, usuario });
  }
}

/** Descobre a chave primária de cada tabela do manifesto (pelo catálogo). */
export async function chavesPrimarias(pg: Client, m: Manifesto): Promise<Pks> {
  const pks: Pks = {};
  for (const tabela of Object.keys(m.tabelas)) {
    const linhas = await ler(pg, SQL_CHAVE_PRIMARIA, [quotarTabela(tabela)]);
    pks[tabela] = linhas.map((l) => String(l.coluna));
  }
  return pks;
}

/** Acha a linha que o teste vai mirar: a do cliente de valores.tenant (e, se houver "alvo", a que bate com ele). */
export async function acharAlvo(pg: Client, tabela: string, info: InfoTabela, pk: string[], valores: Valores): Promise<Alvo> {
  const alvo = await procurarAlvo(pg, tabela, info, pk, valores);
  if (!alvo) throw naoRodou(`não há linha de ${tabela} do cliente ${valores.tenant} para o teste usar (use "semear" ou "cliente.vincular")`);
  return alvo;
}

/** Como acharAlvo, mas devolve null quando o cliente não tem linha (quem chama decide se isso é problema). */
export async function procurarAlvo(pg: Client, tabela: string, info: InfoTabela, pk: string[], valores: Valores): Promise<Alvo | null> {
  if (pk.length === 0) throw naoRodou(`a tabela ${tabela} não tem chave primária`);
  const filtro = resolverObjeto(info.alvo ?? {}, valores);
  const colunas = [colunaTenant(info), ...Object.keys(filtro)];
  const onde = colunas.map((c, i) => `${quotarIdent(c)} = $${i + 1}`).join(' and ');
  const sql = `select ${pk.map(quotarIdent).join(', ')} from ${quotarTabela(tabela)} where ${onde} order by ${pk.map(quotarIdent).join(', ')} limit 1`;
  const linhas = await ler(pg, sql, [valores.tenant, ...Object.values(filtro)]);
  if (!linhas[0]) return null;
  return { tenant: valores.tenant, pk: linhas[0] };
}

/** Soma de conferência de cada tabela do manifesto e dos objetos do Storage (só leitura). */
export async function tirarSomas(pg: Client, m: Manifesto, pks: Pks): Promise<Record<string, string>> {
  const somas: Record<string, string> = {};
  for (const tabela of Object.keys(m.tabelas)) {
    const l = (await ler(pg, sqlSoma(tabela, pks[tabela] ?? []), []))[0];
    somas[tabela] = `${String(l?.n)}:${String(l?.h)}`;
  }
  somas['storage.objects'] = JSON.stringify(await ler(pg, SQL_OBJETOS_STORAGE, []));
  return somas;
}

/** Apaga, pela chave primária e pela conexão de catálogo, uma linha criada pelo "descartavel". Se não apagou nenhuma, é "não consegui rodar" (nunca em silêncio). */
export async function apagarPorChave(pg: Client, tabela: string, pk: Record<string, unknown>): Promise<void> {
  const colunas = Object.keys(pk);
  let apagadas: number | null = null;
  try {
    apagadas = (await pg.query(sqlApagarPorChave(tabela, colunas), colunas.map((c) => pk[c]))).rowCount;
  } catch (e) {
    throw naoRodou(`não consegui apagar a linha descartável de ${tabela}: ${textoDoErro(e)}`);
  }
  const problema = problemaDaLimpeza(tabela, apagadas);
  if (problema) throw naoRodou(problema);
}
