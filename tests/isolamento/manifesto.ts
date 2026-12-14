// Formato do tabelas.json e a conferência dele (funções puras, sem banco, sem pacote npm).
// Escrito só com sintaxe de TypeScript que o Node apaga sozinho; o manifesto.prova.mjs importa este arquivo direto.

export type Operacao = 'select' | 'insert' | 'update' | 'delete';
export type InfoTabela = {
  semear?: string;
  /** SQL que cria a linha em que o papel vai mexer (update/delete sem insert); precisa devolver a chave primária (returning). */
  descartavel?: string;
  colunaTenant?: string;
  alvo?: Record<string, unknown>;
  /** Só em partição exposta: o dono de A pode não ter linha própria nela (partições exclusivas por cliente). Exige "motivo". Os ataques continuam. */
  semControleProprio?: boolean;
  motivo?: string;
  inserir: Record<string, unknown>;
  alterar: Record<string, unknown>;
  papeis: { dono: Operacao[]; membro: Operacao[] };
};
export type InfoFuncao = {
  papeis: string[];
  /** Argumentos do cliente A, resolvidos uma só vez: servem ao controle (papel permitido) e aos ataques (anon e dono de B). As chaves são os nomes dos parâmetros. */
  args: Record<string, unknown>;
  /** Só P0001 (raise exception) vale como recusa além do 42501. */
  codigosRecusa?: string[];
};
export type ItemStorage = { bucket: string; pasta: string };
export type Manifesto = {
  cliente: { criar: string; vincular: string };
  tabelas: Record<string, InfoTabela>;
  funcoes: Record<string, InfoFuncao>;
  bucketsPublicos: { id: string; motivo: string }[];
  storage?: ItemStorage[];
  visoes?: Record<string, { colunaTenant?: string }>;
};
/** O que a análise do catálogo realmente lê do manifesto. */
export type ManifestoLido = {
  tabelas: Record<string, { semControleProprio?: boolean }>;
  funcoes: Record<string, { papeis: string[]; args: Record<string, unknown> }>;
  bucketsPublicos: { id: string }[];
  storage?: { bucket: string }[];
};

const OPERACOES = ['select', 'insert', 'update', 'delete'];
const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const ehOperacao = (v: unknown): v is Operacao => typeof v === 'string' && OPERACOES.includes(v);
const ehTexto = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Espaço no começo ou no fim, ou ao redor do ponto, ou esquema ou nome vazios: a chave torta passaria na descoberta e escaparia da execução. */
function chaveTorta(chave: string, comPonto: boolean): boolean {
  if (chave === '' || chave !== chave.trim()) return true;
  if (!comPonto) return false;
  const cabeca = chave.includes('(') ? chave.slice(0, chave.indexOf('(')) : chave;
  const ponto = cabeca.indexOf('.');
  if (ponto < 1 || ponto === cabeca.length - 1) return true;
  return cabeca.slice(0, ponto) !== cabeca.slice(0, ponto).trim() || cabeca.slice(ponto + 1) !== cabeca.slice(ponto + 1).trim();
}

function validarPapel(t: string, papel: string, ops: unknown, comDescartavel: boolean, p: string[]): void {
  if (!Array.isArray(ops)) { p.push(`Tabela ${t}: falta papeis.${papel} (lista de operações; [] se nada é permitido).`); return; }
  for (const op of ops) if (!ehOperacao(op)) p.push(`Tabela ${t}: operação inválida ${JSON.stringify(op) ?? String(op)} em papeis.${papel} (cada item é um texto: select, insert, update ou delete).`);
  if ((ops.includes('update') || ops.includes('delete')) && !ops.includes('insert') && !comDescartavel) {
    p.push(`Tabela ${t}: papeis.${papel} tem update ou delete sem insert; declare "descartavel" (SQL que cria a linha em que o papel vai mexer) ou permita insert.`);
  }
}

function validarFuncao(f: string, info: unknown, p: string[]): void {
  if (!f.includes('.')) p.push(`Função "${f}" deve ser esquema.nome (ou esquema.nome(assinatura), se houver mais de uma com o mesmo nome).`);
  else if (chaveTorta(f, true)) p.push(`Função ${JSON.stringify(f)}: a chave não pode ter espaço no começo, no fim ou ao redor do ponto, nem esquema ou nome vazios.`);
  if (!ehObjeto(info)) { p.push(`Função ${f}: a entrada precisa ser um objeto.`); return; }
  if (!Array.isArray(info.papeis)) p.push(`Função ${f}: falta "papeis".`);
  else if (!info.papeis.every((r) => r === 'anon' || r === 'authenticated')) p.push(`Função ${f}: papeis só aceita "anon" e "authenticated".`);
  if ('controle' in info || 'ataque' in info) p.push(`Função ${f}: "controle" e "ataque" saíram; use um só "args" (e "codigosRecusa" no nível da função).`);
  if (!ehObjeto(info.args)) p.push(`Função ${f}: falta "args" (objeto com os argumentos do cliente A; as chaves são os nomes dos parâmetros; {} se não há parâmetros).`);
  const codigos = info.codigosRecusa;
  if (codigos === undefined) return;
  if (!Array.isArray(codigos)) p.push(`Função ${f}: codigosRecusa deve ser uma lista (só aceita "P0001").`);
  else for (const c of codigos) if (c !== 'P0001') p.push(`Função ${f}: codigosRecusa: ${JSON.stringify(c) ?? String(c)} não vale; só aceita "P0001" (o código de raise exception).`);
}

function validarStorage(st: unknown, p: string[]): void {
  if (st === undefined) return;
  if (!Array.isArray(st)) { p.push('"storage" precisa ser uma lista de { "bucket", "pasta" }, um item por bucket privado.'); return; }
  const vistos = new Set<string>();
  for (const item of st) {
    if (!ehObjeto(item) || !ehTexto(item.bucket) || !ehTexto(item.pasta)) { p.push('Cada item de "storage" precisa de "bucket" e "pasta".'); continue; }
    if (chaveTorta(item.bucket, false)) p.push(`Bucket ${JSON.stringify(item.bucket)} em "storage": o nome não pode ter espaço no começo ou no fim.`);
    if (vistos.has(item.bucket)) p.push(`"storage" repete o bucket "${item.bucket}".`);
    vistos.add(item.bucket);
  }
}

/** O controle positivo e a linha própria de A são exigidos nesta entrada? Só deixam de ser com "semControleProprio" (partição exclusiva por cliente). */
export const exigeControleProprio = (info: { semControleProprio?: boolean }): boolean => info.semControleProprio !== true;

/**
 * Alvo de A numa tabela, dado o que a conexão de catálogo achou (a chave da linha de A, ou null; e se B tem linha).
 * Sem "semControleProprio", a linha de A é exigida. Com ele, pode faltar (chave vazia: update e delete filtram pelo cliente), mas ao menos
 * um dos dois clientes precisa ter linha, senão a leitura de anon não prova nada.
 */
export function decidirAlvoDeA(tabela: string, info: { semControleProprio?: boolean }, linhaDeA: Record<string, unknown> | null, bTemLinha: boolean): { pk: Record<string, unknown> } | { erro: string } {
  if (linhaDeA) return { pk: linhaDeA };
  if (!exigeControleProprio(info)) {
    return bTemLinha ? { pk: {} } : { erro: `${tabela}: nenhum cliente (nem A, nem B) tem linha nesta entrada (semControleProprio); use "semear" ou "cliente.vincular"` };
  }
  return { erro: `não há linha de ${tabela} do cliente A para o teste usar (use "semear" ou "cliente.vincular"; se é partição exclusiva por cliente, declare "semControleProprio": true com "motivo")` };
}

/** Quem não tem nenhuma operação permitida em nenhuma tabela: sem isso a sessão dele não é provada. */
export function participantesSemControle(m: { tabelas: Record<string, { papeis: { dono: string[]; membro: string[] } }> }): string[] {
  const faz = (papel: 'dono' | 'membro'): boolean => Object.values(m.tabelas).some((t) => {
    const ops: unknown = ehObjeto(t?.papeis) ? t.papeis[papel] : undefined;
    return Array.isArray(ops) && ops.some(ehOperacao);
  });
  const quem: [string, 'dono' | 'membro'][] = [['do dono de A', 'dono'], ['do membro de A', 'membro'], ['do dono de B', 'dono']];
  return quem.filter(([, papel]) => !faz(papel)).map(([nome, papel]) => `o manifesto não deixa provar que a sessão ${nome} funciona (papeis.${papel} está vazio em todas as tabelas)`);
}

/** Confere o formato do tabelas.json. Lista vazia = válido. */
export function validarManifesto(m: unknown): string[] {
  const p: string[] = [];
  if (!ehObjeto(m)) return ['O manifesto precisa ser um objeto JSON.'];
  const cliente = m.cliente;
  for (const campo of ['criar', 'vincular']) {
    if (!ehObjeto(cliente) || !ehTexto(cliente[campo])) p.push(`Falta cliente.${campo} (SQL com marcadores :nome, :tenant, :usuario, :papel).`);
  }
  if (!ehObjeto(m.tabelas) || Object.keys(m.tabelas).length === 0) p.push('O manifesto precisa de pelo menos uma tabela em "tabelas".');
  else {
    for (const [t, info] of Object.entries(m.tabelas)) {
      if (!t.includes('.')) p.push(`Nome de tabela "${t}" deve ser esquema.tabela.`);
      else if (chaveTorta(t, true)) p.push(`Tabela ${JSON.stringify(t)}: a chave não pode ter espaço no começo, no fim ou ao redor do ponto, nem esquema ou nome vazios.`);
      if (!ehObjeto(info)) { p.push(`Tabela ${t}: a entrada precisa ser um objeto.`); continue; }
      if (!ehObjeto(info.inserir)) p.push(`Tabela ${t}: falta "inserir" (colunas da linha que o ataque tenta criar).`);
      if (!ehObjeto(info.alterar)) p.push(`Tabela ${t}: falta "alterar" (colunas que o ataque tenta trocar por valor diferente).`);
      if (info.semear !== undefined && !ehTexto(info.semear)) p.push(`Tabela ${t}: "semear" deve ser texto SQL.`);
      if (info.descartavel !== undefined && !ehTexto(info.descartavel)) p.push(`Tabela ${t}: "descartavel" deve ser texto SQL.`);
      if (info.alvo !== undefined && !ehObjeto(info.alvo)) p.push(`Tabela ${t}: "alvo" deve ser um objeto.`);
      if ('semControleProprio' in info && info.semControleProprio !== true) p.push(`Tabela ${t}: "semControleProprio" só pode ser true (para exigir a linha própria, tire o campo).`);
      if (info.semControleProprio === true && !(ehTexto(info.motivo) && info.motivo.trim().length >= 10)) p.push(`Tabela ${t}: "semControleProprio" exige "motivo" (texto de ao menos 10 caracteres).`);
      if (info.motivo !== undefined && info.semControleProprio === undefined) p.push(`Tabela ${t}: "motivo" só vale junto com "semControleProprio".`);
      if (!ehObjeto(info.papeis)) p.push(`Tabela ${t}: falta papeis.dono e papeis.membro.`);
      else for (const papel of ['dono', 'membro']) validarPapel(t, papel, info.papeis[papel], ehTexto(info.descartavel), p);
    }
  }
  if (!ehObjeto(m.funcoes)) p.push('Falta "funcoes" ({} se não houver nenhuma).');
  else {
    for (const [f, info] of Object.entries(m.funcoes)) validarFuncao(f, info, p);
  }
  if (!Array.isArray(m.bucketsPublicos)) p.push('Falta "bucketsPublicos" ([] se não houver nenhum).');
  else {
    for (const b of m.bucketsPublicos) {
      if (!ehObjeto(b) || !ehTexto(b.id) || !ehTexto(b.motivo)) p.push('Cada item de bucketsPublicos precisa de "id" e "motivo".');
      else if (chaveTorta(b.id, false)) p.push(`Bucket público ${JSON.stringify(b.id)}: o id não pode ter espaço no começo ou no fim.`);
    }
  }
  validarStorage(m.storage, p);
  if (m.visoes !== undefined) {
    if (!ehObjeto(m.visoes)) p.push('"visoes" precisa ser um objeto { "esquema.visao": { "colunaTenant" } }.');
    else for (const v of Object.keys(m.visoes)) if (!v.includes('.') || chaveTorta(v, true)) p.push(`Visão ${JSON.stringify(v)}: a chave deve ser esquema.visao, sem espaço no começo, no fim ou ao redor do ponto.`);
  }
  return p;
}
