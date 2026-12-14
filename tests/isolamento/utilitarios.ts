// Funções puras do teste de isolamento (sem banco, sem pacote npm).
// Escrito só com sintaxe de TypeScript que o Node apaga sozinho (sem enum, namespace ou decorators),
// para o utilitarios.prova.mjs importar este arquivo direto, no PC, sem Vitest.

export type ErroApi = { code?: string; message?: string; status?: number | string };
export type RespostaApi = { data?: unknown; count?: number | null; error?: ErroApi | null };
export type TipoAlvo = 'tabela' | 'storage' | 'rpc';
export type Veredito = { tipo: 'recusado' | 'passou' | 'nao-rodou'; motivo: string };
export type Valores = Record<string, string>;

/** Tira o comentário "# ..." de uma linha, respeitando aspas. */
function tirarComentario(linha: string): string {
  let aspa = '';
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (aspa) {
      if (c === aspa) aspa = '';
    } else if (c === '"' || c === "'") aspa = c;
    else if (c === '#') return linha.slice(0, i);
  }
  return linha;
}

/** Lê `schemas` do trecho [api] do supabase/config.toml. Falha se não achar. */
export function lerSchemasApi(toml: string): string[] {
  const linhas = toml.split(/\r?\n/).map(tirarComentario);
  const inicio = linhas.findIndex((l) => /^\s*\[api\]\s*$/.test(l));
  if (inicio < 0) throw new Error('não achei o trecho [api] no config.toml');
  let fim = linhas.findIndex((l, i) => i > inicio && /^\s*\[/.test(l));
  if (fim < 0) fim = linhas.length;
  const corpo = linhas.slice(inicio + 1, fim).join('\n');
  const m = /^\s*schemas\s*=\s*\[([^\]]*)\]/m.exec(corpo);
  if (!m) throw new Error('não achei "schemas" no trecho [api] do config.toml');
  const nomes = [...m[1].matchAll(/"([^"]*)"|'([^']*)'/g)].map((x) => x[1] ?? x[2]).filter((s) => s !== '');
  if (nomes.length === 0) throw new Error('a lista "schemas" do trecho [api] está vazia');
  return nomes;
}

/** Lê DB_URL, API_URL e ANON_KEY da saída de `supabase status -o env`. */
export function lerStatusEnv(saida: string): { DB_URL: string; API_URL: string; ANON_KEY: string } {
  const lidos: Record<string, string> = {};
  for (const linha of saida.split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(linha.trim());
    if (m) lidos[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  const faltam = ['DB_URL', 'API_URL', 'ANON_KEY'].filter((k) => !lidos[k]);
  if (faltam.length > 0) throw new Error(`faltam na saída do "supabase status -o env": ${faltam.join(', ')}`);
  return { DB_URL: lidos.DB_URL, API_URL: lidos.API_URL, ANON_KEY: lidos.ANON_KEY };
}

/** Posição logo depois do fecho encontrado (ou o fim do texto, se o fecho não existir). */
function depoisDe(sql: string, fim: number, tamanho: number): number {
  return fim < 0 ? sql.length : fim + tamanho;
}

/**
 * Troca :marcador por $1, $2... (o valor vai nos parâmetros, nunca colado no texto).
 * Não mexe em ::tipo, em texto entre aspas simples, em identificador entre aspas duplas,
 * em texto entre $$ nem em comentário "--". Marcador desconhecido falha.
 */
export function trocarMarcadores(sql: string, valores: Valores): { texto: string; params: string[] } {
  const params: string[] = [];
  const indice: Record<string, number> = {};
  let texto = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const resto = sql.slice(i);
    const etiqueta = c === '$' ? /^\$[A-Za-z_]*\$/.exec(resto) : null;
    if (c === "'" || c === '"') {
      const ate = depoisDe(sql, sql.indexOf(c, i + 1), 1);
      texto += sql.slice(i, ate);
      i = ate;
    } else if (c === '-' && sql[i + 1] === '-') {
      const fim = sql.indexOf('\n', i);
      const ate = fim < 0 ? sql.length : fim;
      texto += sql.slice(i, ate);
      i = ate;
    } else if (etiqueta) {
      const ate = depoisDe(sql, sql.indexOf(etiqueta[0], i + etiqueta[0].length), etiqueta[0].length);
      texto += sql.slice(i, ate);
      i = ate;
    } else if (c === ':' && sql[i + 1] === ':') {
      texto += '::';
      i += 2;
    } else if (c === ':' && /[A-Za-z_]/.test(sql[i + 1] ?? '')) {
      const nome = (/^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i + 1)) as RegExpExecArray)[0];
      if (!(nome in valores)) throw new Error(`marcador desconhecido ":${nome}" no SQL do manifesto`);
      if (!(nome in indice)) {
        params.push(valores[nome]);
        indice[nome] = params.length;
      }
      texto += `$${indice[nome]}`;
      i += 1 + nome.length;
    } else {
      texto += c;
      i += 1;
    }
  }
  return { texto, params };
}

/** Troca um valor que é exatamente um marcador (":tenant"); entra em objetos e listas aninhados. O resto fica como está. */
export function resolverValor(v: unknown, valores: Valores): unknown {
  if (typeof v === 'string') {
    const m = /^:([A-Za-z_][A-Za-z0-9_]*)$/.exec(v);
    if (!m) return v;
    if (!(m[1] in valores)) throw new Error(`marcador desconhecido ":${m[1]}" no manifesto`);
    return valores[m[1]];
  }
  if (Array.isArray(v)) return v.map((x) => resolverValor(x, valores));
  if (typeof v === 'object' && v !== null) return resolverObjeto(v as Record<string, unknown>, valores);
  return v;
}

export function resolverObjeto(obj: Record<string, unknown>, valores: Valores): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  for (const [chave, v] of Object.entries(obj)) saida[chave] = resolverValor(v, valores);
  return saida;
}

/** Troca :marcador por texto dentro de um caminho (ex.: ":tenant/"). Só para caminhos do Storage, nunca para SQL. */
export function preencherTexto(texto: string, valores: Valores): string {
  return texto.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_inteiro: string, nome: string) => {
    if (!(nome in valores)) throw new Error(`marcador desconhecido ":${nome}" no manifesto`);
    return valores[nome];
  });
}

const RE_RECUSA = /row-level security|permission denied|not authorized|unauthorized|forbidden|insufficient privilege/i;

type Decisao = 'recusado' | 'nao-rodou';

/** Erro de tabela ou de função: o código vale mais que o texto. Só 42501, código do manifesto ou erro sem código com mensagem de recusa. */
function decidirErro(e: ErroApi, codigosRecusa: string[]): Decisao {
  const codigo = String(e.code ?? '');
  if (codigo === '42501' || (codigo !== '' && codigosRecusa.includes(codigo))) return 'recusado';
  return codigo === '' && RE_RECUSA.test(String(e.message ?? '')) ? 'recusado' : 'nao-rodou';
}

/**
 * Erro do Storage, em ordem fixa. Primeiro viram "nao-rodou": status 401, status 5xx e "Bucket not found", seja qual for a mensagem.
 * Só depois valem as recusas: 403, política de linha (row-level security) e objeto não encontrado.
 */
function decidirErroStorage(e: ErroApi): Decisao {
  const msg = String(e.message ?? '');
  const codigo = String(e.code ?? '');
  const status = Number(e.status);
  if (status === 401 || (status >= 500 && status <= 599) || /bucket not found/i.test(msg) || /bucket not found/i.test(codigo)) return 'nao-rodou';
  const ehObjeto = /object not found/i.test(msg) || /^not_found$/i.test(codigo) || /^not_found$/i.test(msg);
  return status === 403 || /row-level security/i.test(msg) || ehObjeto ? 'recusado' : 'nao-rodou';
}

function veredictoDoErro(e: ErroApi, tipo: TipoAlvo, codigosRecusa: string[]): Veredito {
  const detalhe = `${String(e.code ?? '')} ${String(e.message ?? '')}`.trim() || `status ${String(e.status ?? '')}`;
  const d = tipo === 'storage' ? decidirErroStorage(e) : decidirErro(e, codigosRecusa);
  return d === 'recusado' ? { tipo: 'recusado', motivo: detalhe } : { tipo: 'nao-rodou', motivo: `erro inesperado: ${detalhe}` };
}

/**
 * Classifica a resposta de um ataque de leitura ou de função.
 * recusado = zero linhas ou recusa pelo código/forma do erro; passou = vazamento; nao-rodou = qualquer outro caso.
 */
export function classificarResposta(resp: RespostaApi | undefined, tipo: TipoAlvo, codigosRecusa: string[] = []): Veredito {
  if (!resp || (resp.error == null && resp.data === undefined)) {
    return { tipo: 'nao-rodou', motivo: 'a chamada não devolveu resposta' };
  }
  if (resp.error) return veredictoDoErro(resp.error, tipo, codigosRecusa);
  const d = resp.data;
  if (tipo === 'storage') {
    return d == null
      ? { tipo: 'nao-rodou', motivo: 'o Storage não devolveu dado nem erro' }
      : { tipo: 'passou', motivo: 'o Storage entregou ou aceitou o objeto' };
  }
  if (d == null) {
    return { tipo: 'nao-rodou', motivo: tipo === 'rpc' ? 'a função não devolveu nada; faça ela recusar com erro 42501 ou devolver lista vazia' : 'a tabela não devolveu lista (com .select() o PostgREST sempre devolve uma)' };
  }
  if (Array.isArray(d) && d.length === 0) return { tipo: 'recusado', motivo: 'zero linhas' };
  return { tipo: 'passou', motivo: Array.isArray(d) ? `${d.length} linha(s) devolvida(s)` : 'a chamada devolveu conteúdo' };
}

/** Classifica insert, update e delete feitos sem pedir a linha de volta (com contagem exata). */
export function classificarGravacao(resp: RespostaApi | undefined, codigosRecusa: string[] = []): Veredito {
  if (!resp) return { tipo: 'nao-rodou', motivo: 'a chamada não devolveu resposta' };
  if (resp.error) return veredictoDoErro(resp.error, 'tabela', codigosRecusa);
  if (typeof resp.count !== 'number' || !Number.isSafeInteger(resp.count) || resp.count < 0) return { tipo: 'nao-rodou', motivo: 'a gravação não informou quantas linhas afetou (count válido: inteiro seguro, zero ou mais)' };
  return resp.count > 0
    ? { tipo: 'passou', motivo: `a gravação afetou ${resp.count} linha(s)` }
    : { tipo: 'recusado', motivo: 'a gravação não afetou nenhuma linha' };
}

/** Junta vazamentos, mudanças e ataques inconclusivos num relatório só (vazio = nada a reprovar). */
export function juntarAchados(a: { vazamentos: string[]; mudancas: string[]; inconclusivos: string[] }): string[] {
  const partes: [string, string[]][] = [
    ['Vazamentos', a.vazamentos], ['Dados que mudaram durante os ataques', a.mudancas], ['Ataques inconclusivos', a.inconclusivos],
  ];
  return partes.filter(([, l]) => l.length > 0).flatMap(([titulo, l]) => [`${titulo} (${l.length}):`, ...l.map((x) => `- ${x}`)]);
}

/**
 * Classifica a exclusão de objeto do Storage (remove). O Storage não dá erro quando a política esconde o objeto:
 * devolve lista vazia. Lista com objeto = o objeto foi apagado (vazamento); lista vazia = nada apagado (recusado).
 */
export function classificarRemocao(resp: RespostaApi | undefined): Veredito {
  if (!resp) return { tipo: 'nao-rodou', motivo: 'a chamada não devolveu resposta' };
  if (resp.error) return veredictoDoErro(resp.error, 'storage', []);
  if (!Array.isArray(resp.data)) return { tipo: 'nao-rodou', motivo: 'o Storage não devolveu a lista de objetos removidos' };
  return resp.data.length > 0
    ? { tipo: 'passou', motivo: `o Storage apagou ${resp.data.length} objeto(s)` }
    : { tipo: 'recusado', motivo: 'o Storage não apagou nenhum objeto' };
}
