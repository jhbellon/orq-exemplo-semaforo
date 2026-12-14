// Plano de leitura por coluna: o ataque pede só as colunas que o papel pode ler (funções puras, sem banco).
// Escrito só com sintaxe de TypeScript que o Node apaga sozinho; o leitura.prova.mjs importa este arquivo direto.

export type ColunaLegivel = { esquema: string; tabela: string; coluna: string; anon?: boolean; authenticated?: boolean };
export type PlanoLeitura = { colunas: string[]; filtro: 'tenant' | 'pk' } | { erro: string };

/** Colunas que o papel pode ler (has_column_privilege) na tabela "esquema.nome". */
export function colunasLegiveis(colunas: ColunaLegivel[], tabela: string, papel: 'anon' | 'authenticated'): string[] {
  const ponto = tabela.indexOf('.');
  const esquema = tabela.slice(0, ponto);
  const nome = tabela.slice(ponto + 1);
  return colunas.filter((c) => c.esquema === esquema && c.tabela === nome && c[papel] === true).map((c) => c.coluna);
}

/**
 * Decide o que pedir e como filtrar. Filtra pelo cliente se a coluna dele é legível; senão, pela chave da linha-alvo;
 * se nem isso, devolve o motivo (o ataque fica inconclusivo). Sem nenhuma coluna legível pede "*": o banco responde 42501.
 */
export function planejarLeitura(legiveis: string[], colunaTenant: string, pk: string[]): PlanoLeitura {
  if (legiveis.length === 0) return { colunas: ['*'], filtro: 'tenant' };
  if (legiveis.includes(colunaTenant)) return { colunas: legiveis, filtro: 'tenant' };
  if (pk.length > 0 && pk.every((k) => legiveis.includes(k))) return { colunas: legiveis, filtro: 'pk' };
  return { erro: `o papel não lê a coluna do cliente (${colunaTenant}) nem a chave da linha (${pk.join(', ') || 'sem chave'}); não há como filtrar a leitura` };
}

/** Como filtrar uma leitura já planejada. Nunca devolve "sem filtro": sem cliente legível e sem chave da linha, o resultado é um erro. */
export function escolherFiltro(plano: PlanoLeitura, pk: Record<string, unknown>): { filtro: 'tenant' | 'pk' } | { erro: string } {
  if ('erro' in plano) return { erro: plano.erro };
  if (plano.filtro === 'tenant') return { filtro: 'tenant' };
  if (Object.keys(pk).length > 0) return { filtro: 'pk' };
  return { erro: 'a leitura precisa ser filtrada pela chave da linha, e o teste não tem a chave dessa linha; ele nunca lê sem filtro' };
}

/** Leitura de visão sem filtro de cliente (anon): só as colunas legíveis. Sem nenhuma, pede "*" e o banco recusa (42501), o que é recusa válida. */
export function planoSemFiltro(legiveis: string[]): { colunas: string[] } {
  return { colunas: legiveis.length > 0 ? legiveis : ['*'] };
}
