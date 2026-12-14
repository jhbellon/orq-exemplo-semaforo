// Consultas ao catálogo do Postgres e análise das linhas devolvidas (funções puras, sem banco).
// Escrito só com sintaxe de TypeScript que o Node apaga sozinho; o catalogo.prova.mjs importa este arquivo direto.

import type { ManifestoLido } from './manifesto';

export type { InfoFuncao, InfoTabela, Manifesto, ManifestoLido, Operacao } from './manifesto';

export type Catalogo = {
  esquemasExpostos: string[];
  tabelas: { esquema: string; nome: string; rls: boolean; tipoRel?: string; particao?: boolean }[];
  colunas: { esquema: string; tabela: string; coluna: string; tipo: string; tipoRel: string; anon?: boolean; authenticated?: boolean }[];
  visoes: { esquema: string; nome: string; tipoRel: string; opcoes: string[] | null }[];
  funcoes: { esquema: string; nome: string; dono?: string; assinatura?: string; secdef: boolean; anon: boolean; authenticated: boolean }[];
  buckets: { id: string; publico: boolean }[];
  politicas: { esquema: string; tabela: string; nome: string; papeis: string[]; qual: string | null; check: string | null }[];
};

/**
 * Esquemas do próprio Supabase, ignorados nas regras de função executável.
 * Lista explícita. Só será conferida contra um Supabase de verdade no primeiro CI (Tarefa 8).
 */
export const ESQUEMAS_DO_SUPABASE: string[] = [
  'auth', 'storage', 'realtime', 'extensions', 'graphql', 'graphql_public', 'vault', 'pgbouncer',
  'pgsodium', 'supabase_functions', 'supabase_migrations', 'net', 'cron', 'pg_catalog', 'information_schema',
];

/**
 * Donos (papéis do Postgres) das funções do próprio Supabase. Função num esquema de ESQUEMAS_DO_SUPABASE só é ignorada se o dono estiver aqui;
 * qualquer outro dono (inclusive postgres e dono desconhecido) é analisado. Só será conferida contra um Supabase de verdade no primeiro CI (Tarefa 8).
 */
export const DONOS_DO_SUPABASE: string[] = [
  'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'supabase_realtime_admin', 'supabase_functions_admin', 'pgbouncer',
];

// Todas as consultas só leem. $1 = lista de esquemas (text[]), salvo onde está dito.
export const SQL_TABELAS = `select n.nspname as esquema, c.relname as nome, c.relrowsecurity as rls, c.relkind::text as "tipoRel", c.relispartition as particao
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = any($1::text[]) and c.relkind in ('r', 'p', 'f')
order by 1, 2`;

export const SQL_COLUNAS = `select n.nspname as esquema, c.relname as tabela, a.attname as coluna, t.typname as tipo, c.relkind::text as "tipoRel",
  has_column_privilege('anon', c.oid, a.attnum, 'select') as anon,
  has_column_privilege('authenticated', c.oid, a.attnum, 'select') as authenticated
from pg_attribute a
join pg_class c on c.oid = a.attrelid
join pg_namespace n on n.oid = c.relnamespace
join pg_type t on t.oid = a.atttypid
where n.nspname = any($1::text[]) and c.relkind in ('r', 'p', 'f', 'v', 'm') and a.attnum > 0 and not a.attisdropped
order by 1, 2, a.attnum`;

export const SQL_VISOES = `select n.nspname as esquema, c.relname as nome, c.relkind::text as "tipoRel", c.reloptions::text[] as opcoes
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = any($1::text[]) and c.relkind in ('v', 'm')
order by 1, 2`;

// $1 = esquemas que nem entram na leitura (pg_catalog, information_schema). Os esquemas do Supabase entram: o dono decide em analisarCatalogo.
// Só funções comuns (procedimentos não são chamáveis pela API). "Executável" exige também USAGE no esquema. Gatilhos e funções de extensão não entram.
export const SQL_FUNCOES = `select n.nspname as esquema, p.proname as nome, pg_get_userbyid(p.proowner) as dono,
  pg_get_function_identity_arguments(p.oid) as assinatura, p.prosecdef as secdef,
  (has_schema_privilege('anon', n.oid, 'usage') and has_function_privilege('anon', p.oid, 'execute')) as anon,
  (has_schema_privilege('authenticated', n.oid, 'usage') and has_function_privilege('authenticated', p.oid, 'execute')) as authenticated
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname <> all($1::text[]) and n.nspname not like 'pg\\_%'
  and p.prokind = 'f'
  and p.prorettype not in ('pg_catalog.trigger'::regtype, 'pg_catalog.event_trigger'::regtype)
  and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  and ((has_schema_privilege('anon', n.oid, 'usage') and has_function_privilege('anon', p.oid, 'execute'))
    or (has_schema_privilege('authenticated', n.oid, 'usage') and has_function_privilege('authenticated', p.oid, 'execute')))
order by 1, 2, 4`;

export const SQL_BUCKETS = `select id, public as publico from storage.buckets order by id`;

export const SQL_POLITICAS = `select schemaname as esquema, tablename as tabela, policyname as nome, roles::text[] as papeis, qual, with_check as "check"
from pg_policies
where (schemaname = 'storage' and tablename = 'objects') or (schemaname = 'realtime' and tablename = 'messages')
order by 1, 2, 3`;

// $1 = nome da tabela com esquema (texto)
export const SQL_CHAVE_PRIMARIA = `select a.attname as coluna
from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
where i.indrelid = $1::regclass and i.indisprimary
order by array_position(i.indkey::int2[], a.attnum)`;

export const SQL_OBJETOS_STORAGE = `select bucket_id, name, metadata->>'eTag' as etag from storage.objects order by bucket_id, name`;

const ROTULO_PAPEIS = ['anon', 'authenticated', 'public'];
const RE_DINHEIRO = /^(valor|preco|preço|total)|_centavos$/i;
const TIPOS_INTEIROS = ['int2', 'int4', 'int8'];
const semEspacos = (s: string | null): string => (s ?? '').replace(/\s+/g, '').replace(/^\(+|\)+$/g, '');

const semEspacosSql = (s: string): string => s.replace(/\s+/g, '');

/** Parte uma lista de parâmetros nas vírgulas de fora de parênteses e de aspas ("numeric(10,2), p_x text" vira dois itens). */
function partirParametros(texto: string): string[] {
  const itens: string[] = [];
  let atual = '';
  let fundo = 0;
  let aspas = false;
  for (const c of texto) {
    if (c === '"') aspas = !aspas;
    else if (!aspas && c === '(') fundo += 1;
    else if (!aspas && c === ')') fundo -= 1;
    if (c === ',' && fundo === 0 && !aspas) { itens.push(atual); atual = ''; } else atual += c;
  }
  if (atual.trim() !== '') itens.push(atual);
  return itens.map((i) => i.trim()).filter((i) => i !== '');
}

// Tipos de duas ou mais palavras: sozinhos no item, são tipo de parâmetro sem nome (e não "nome tipo").
const RE_TIPO_COMPOSTO = /^(double precision|(character|bit) varying( ?\(.*\))?|(timestamp|time)( ?\(.*\))? (with|without) time zone)$/i;

/** Nomes dos parâmetros, lidos de pg_get_function_identity_arguments ("p_tenant uuid, VARIADIC p_ids uuid[]"). semNome conta os parâmetros sem nome. */
export function nomesDosParametros(assinatura: string): { nomes: string[]; semNome: number } {
  const nomes: string[] = [];
  let semNome = 0;
  for (const bruto of partirParametros(assinatura)) {
    if (/^OUT\s/i.test(bruto)) continue; // parâmetro de saída não é argumento do cliente
    const item = bruto.replace(/^(INOUT|VARIADIC|IN)\s+/i, '').trim();
    const aspas = /^"((?:[^"]|"")*)"(?:\s+(\S[\s\S]*))?$/.exec(item);
    const partes = item.split(/\s+/);
    if (aspas) {
      if (aspas[2] === undefined) semNome += 1; else nomes.push(aspas[1].replace(/""/g, '"'));
    } else if (partes.length === 1 || RE_TIPO_COMPOSTO.test(item)) semNome += 1;
    else nomes.push(partes[0]);
  }
  return { nomes, semNome };
}

/**
 * Parte a chave de função do manifesto ("esquema.nome" ou "esquema.nome(assinatura)") num só lugar, usado pela descoberta, pelo controle e pelos ataques.
 * Devolve null se a chave for torta (espaço no começo, no fim ou ao redor do ponto, esquema ou nome vazios).
 */
export function partirChaveFuncao(chave: string): { esquema: string; nome: string; assinatura: string | undefined } | null {
  const abre = chave.indexOf('(');
  if (abre >= 0 && !chave.endsWith(')')) return null;
  const cabeca = abre >= 0 ? chave.slice(0, abre) : chave;
  const ponto = cabeca.indexOf('.');
  if (ponto < 1) return null;
  const esquema = cabeca.slice(0, ponto);
  const nome = cabeca.slice(ponto + 1);
  if (nome === '' || esquema !== esquema.trim() || nome !== nome.trim()) return null;
  return { esquema, nome, assinatura: abre >= 0 ? chave.slice(abre + 1, -1) : undefined };
}

/** Chave canônica ("esquema.nome" ou "esquema.nome(assinatura sem espaços)"); a chave torta fica como veio (o validador já a recusou). */
const chaveCanonica = (chave: string): string => {
  const p = partirChaveFuncao(chave);
  return p ? `${p.esquema}.${p.nome}${p.assinatura === undefined ? '' : `(${semEspacosSql(p.assinatura)})`}` : semEspacosSql(chave);
};

const mesmoConjunto = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/** As chaves de args precisam ser exatamente os nomes dos parâmetros; nenhuma outra função homônima pode aceitar as mesmas chaves. */
function problemasDeArgs(c: Catalogo, f: Catalogo['funcoes'][number], tipo: string, args: Record<string, unknown>, p: string[]): void {
  const chaves = Object.keys(args);
  const assinatura = f.assinatura ?? '';
  const { nomes, semNome } = nomesDosParametros(assinatura);
  if (f.assinatura === undefined) p.push(`${tipo}: o catálogo não trouxe a assinatura; não dá para comprovar os "args" do manifesto.`);
  else if (semNome > 0) p.push(`${tipo}(${assinatura}) tem parâmetro sem nome; o RPC chama por nome e o teste não consegue provar essa função.`);
  else if (!mesmoConjunto(chaves, nomes)) {
    p.push(`${tipo}: as chaves de "args" (${chaves.join(', ') || 'nenhuma'}) precisam ser exatamente os nomes dos parâmetros da assinatura (${nomes.join(', ') || 'nenhum'}).`);
  }
  for (const g of c.funcoes) {
    if (g === f || g.esquema !== f.esquema || g.nome !== f.nome) continue;
    if (mesmoConjunto(chaves, nomesDosParametros(g.assinatura ?? '').nomes)) {
      p.push(`${tipo}: chamada ambígua; a outra função ${g.esquema}.${g.nome}(${g.assinatura ?? ''}) aceita os mesmos nomes de argumento (${chaves.join(', ') || 'nenhum'}).`);
    }
  }
}

/** Regras das funções: precisam estar no manifesto, com os papéis certos e os args certos; homônimas, só com a assinatura na chave. */
function problemasDeFuncoes(c: Catalogo, m: ManifestoLido, p: string[]): void {
  const ignorados = new Set(ESQUEMAS_DO_SUPABASE);
  const chaves = new Map(Object.entries(m.funcoes).map(([k, v]) => [chaveCanonica(k), v]));
  for (const f of c.funcoes) {
    const nome = `${f.esquema}.${f.nome}`;
    const papeis = [f.anon ? 'anon' : '', f.authenticated ? 'authenticated' : ''].filter((x) => x !== '');
    if (papeis.length === 0 || (ignorados.has(f.esquema) && DONOS_DO_SUPABASE.includes(f.dono ?? ''))) continue;
    if (!f.secdef && !c.esquemasExpostos.includes(f.esquema)) continue;
    const homonimas = c.funcoes.filter((g) => g.esquema === f.esquema && g.nome === f.nome).length;
    const comAssinatura = `${nome}(${f.assinatura ?? ''})`;
    const noManifesto = homonimas > 1 ? chaves.get(chaveCanonica(comAssinatura)) : (chaves.get(chaveCanonica(nome)) ?? chaves.get(chaveCanonica(comAssinatura)));
    const tipo = f.secdef ? `Função ${nome} (SECURITY DEFINER)` : `Função ${nome}`;
    if (!noManifesto) {
      const dica = homonimas > 1 ? ` Há ${homonimas} funções com esse nome: a chave do manifesto precisa trazer a assinatura, assim: "${comAssinatura}".` : '';
      p.push(`${tipo}${f.assinatura ? `(${f.assinatura})` : ''} é executável por ${papeis.join(' e ')} e está fora do manifesto.${dica}`);
      continue;
    }
    for (const papel of papeis) {
      if (!noManifesto.papeis.includes(papel)) p.push(`${tipo} é executável por ${papel}, que o manifesto não lista em papeis.`);
    }
    problemasDeArgs(c, f, tipo, noManifesto.args, p);
  }
}

/** Todo bucket do catálogo: público em bucketsPublicos, privado em storage; e todo item de storage precisa existir. */
function problemasDeBuckets(c: Catalogo, m: ManifestoLido, p: string[]): void {
  const publicos = new Set(m.bucketsPublicos.map((b) => b.id));
  const privados = new Set((m.storage ?? []).map((b) => b.bucket));
  for (const b of c.buckets) {
    if (b.publico && !publicos.has(b.id)) p.push(`Bucket "${b.id}" é público e está fora de bucketsPublicos.`);
    if (!b.publico && !privados.has(b.id)) {
      p.push(`Bucket privado "${b.id}" está fora de "storage" no manifesto: o teste não prova o isolamento dos arquivos dele. Declare { "bucket": "${b.id}", "pasta": ... } em storage.`);
    }
  }
  const existentes = new Set(c.buckets.map((b) => b.id));
  for (const id of privados) if (!existentes.has(id)) p.push(`O manifesto lista o bucket "${id}" em storage, que não existe no Storage.`);
}

/** Transforma as linhas do catálogo numa lista de problemas, em português. Lista vazia = nada a reprovar. */
export function analisarCatalogo(c: Catalogo, m: ManifestoLido): string[] {
  const p: string[] = [];
  const nomesNoCatalogo = new Set(c.tabelas.map((t) => `${t.esquema}.${t.nome}`));

  for (const t of c.tabelas) {
    const nome = `${t.esquema}.${t.nome}`;
    if (t.tipoRel === 'f') {
      p.push(`Tabela ${nome} é estrangeira e está num esquema exposto: ela não tem RLS. Tire do esquema exposto ou troque por uma visão com security_invoker.`);
      continue;
    }
    if (!t.rls) p.push(`Tabela ${nome} está sem RLS ligada.${t.particao ? ' (partição)' : ''}`);
    if (m.tabelas[nome]?.semControleProprio && !t.particao) p.push(`Tabela ${nome}: "semControleProprio" só vale para partição; tire o campo do manifesto.`);
    if (!(nome in m.tabelas)) {
      p.push(t.particao
        ? `Tabela ${nome} (partição) está fora do manifesto tabelas.json: partição em esquema exposto também é consultada pela API, então declare uma entrada própria para ela no manifesto (para o teste atacá-la).`
        : `Tabela ${nome} está fora do manifesto tabelas.json.`);
    }
  }
  for (const nome of Object.keys(m.tabelas)) {
    if (!nomesNoCatalogo.has(nome)) p.push(`O manifesto lista ${nome}, que não existe nos esquemas expostos.`);
  }
  for (const col of c.colunas) {
    if (!['r', 'p', 'f'].includes(col.tipoRel)) continue;
    if (RE_DINHEIRO.test(col.coluna) && !TIPOS_INTEIROS.includes(col.tipo)) {
      p.push(`Coluna ${col.esquema}.${col.tabela}.${col.coluna} parece dinheiro e é do tipo ${col.tipo}; use inteiro (centavos).`);
    }
  }
  for (const v of c.visoes) {
    const nome = `${v.esquema}.${v.nome}`;
    if (v.tipoRel === 'm') p.push(`A visão ${nome} é materializada e não respeita RLS.`);
    else if (!(v.opcoes ?? []).some((o) => /^security_invoker=(true|on)$/i.test(o))) p.push(`Visão ${nome} sem security_invoker = true.`);
  }
  problemasDeFuncoes(c, m, p);
  problemasDeBuckets(c, m, p);
  for (const pol of c.politicas) {
    const papeis = pol.papeis.filter((r) => ROTULO_PAPEIS.includes(r));
    if (papeis.length > 0 && (semEspacos(pol.qual) === 'true' || semEspacos(pol.check) === 'true')) {
      p.push(`Em ${pol.esquema}.${pol.tabela}, a política "${pol.nome}" libera tudo (true) para ${papeis.join(', ')}.`);
    }
  }
  return p;
}

/** Entre aspas duplas, como identificador do Postgres. */
export const quotarIdent = (s: string): string => `"${s.replace(/"/g, '""')}"`;

/** "public.pedidos" vira "public"."pedidos". */
export function quotarTabela(tabela: string): string {
  const ponto = tabela.indexOf('.');
  if (ponto < 1 || ponto === tabela.length - 1) throw new Error(`nome de tabela sem esquema: "${tabela}" (use esquema.tabela)`);
  return `${quotarIdent(tabela.slice(0, ponto))}.${quotarIdent(tabela.slice(ponto + 1))}`;
}

/** Apaga uma linha pela chave primária (os valores vão nos parâmetros $1, $2... na ordem de "chave"). */
export function sqlApagarPorChave(tabela: string, chave: string[]): string {
  if (chave.length === 0) throw new Error(`a tabela ${tabela} não tem chave primária; o teste não consegue apagar a linha descartável pela chave`);
  return `delete from ${quotarTabela(tabela)} where ${chave.map((k, i) => `${quotarIdent(k)} = ${'$'}${i + 1}`).join(' and ')}`;
}

/** Se a limpeza da linha descartável não apagou nenhuma linha, a chave mudou no meio do teste: devolve o problema (ou null se tudo certo). */
export function problemaDaLimpeza(tabela: string, apagadas: number | null): string | null {
  if (apagadas !== null && apagadas > 0) return null;
  return `a limpeza de ${tabela} não apagou nenhuma linha: a linha descartável sobrou com outra chave (o update mudou a chave primária?)`;
}

/** Soma de conferência: contagem e md5 das linhas ordenadas pela chave primária. Só lê. */
export function sqlSoma(tabela: string, chave: string[]): string {
  if (chave.length === 0) throw new Error(`a tabela ${tabela} não tem chave primária; o teste não consegue conferir os dados`);
  const ordem = chave.map((k) => `t.${quotarIdent(k)}`).join(', ');
  return `select count(*)::text as n, coalesce(md5(string_agg(t::text, '|' order by ${ordem})), '') as h from ${quotarTabela(tabela)} t`;
}

/** Compara as somas de antes e de depois dos ataques. Lista vazia = nada mudou. */
export function compararSomas(antes: Record<string, string>, depois: Record<string, string>): string[] {
  const p: string[] = [];
  for (const k of Object.keys(antes)) {
    if (!(k in depois)) p.push(`${k} sumiu depois dos ataques.`);
    else if (antes[k] !== depois[k]) p.push(`${k} mudou durante os ataques (antes ${antes[k].slice(0, 40)}, depois ${depois[k].slice(0, 40)}).`);
  }
  for (const k of Object.keys(depois)) {
    if (!(k in antes)) p.push(`${k} apareceu durante os ataques.`);
  }
  return p;
}
