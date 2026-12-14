// Comparação do catálogo lido duas vezes (função pura, sem banco, sem pacote npm).
// Escrito só com sintaxe de TypeScript que o Node apaga sozinho; o releitura.prova.mjs importa este arquivo direto.

import type { Catalogo } from './catalogo';

const SECOES = ['tabelas', 'colunas', 'visoes', 'funcoes', 'buckets', 'politicas'] as const;

/** Texto estável de um valor: as chaves dos objetos entram em ordem alfabética. */
function estavel(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(estavel).join(',')}]`;
  if (typeof v === 'object' && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${estavel(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

/** Conta quantas vezes cada linha aparece (a ordem das linhas e das chaves não importa; linha repetida conta). */
function contar(linhas: unknown[]): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const l of linhas) {
    const k = estavel(l);
    mapa.set(k, (mapa.get(k) ?? 0) + 1);
  }
  return mapa;
}

const curto = (t: string): string => (t.length > 240 ? `${t.slice(0, 240)}...` : t);

/** Compara a primeira leitura do catálogo com a releitura (depois do controle positivo). Lista vazia = nada mudou. */
export function compararCatalogos(antes: Catalogo, depois: Catalogo): string[] {
  const p: string[] = [];
  if (estavel(antes.esquemasExpostos) !== estavel(depois.esquemasExpostos)) {
    p.push(`o catálogo mudou durante o teste: esquemasExpostos era ${estavel(antes.esquemasExpostos)} e ficou ${estavel(depois.esquemasExpostos)}.`);
  }
  for (const secao of SECOES) {
    const a = contar(antes[secao] as unknown[]);
    const d = contar(depois[secao] as unknown[]);
    for (const [k, n] of a) {
      if ((d.get(k) ?? 0) < n) p.push(`o catálogo mudou durante o teste: em ${secao}, sumiu ${curto(k)}.`);
    }
    for (const [k, n] of d) {
      if ((a.get(k) ?? 0) < n) p.push(`o catálogo mudou durante o teste: em ${secao}, apareceu ${curto(k)}.`);
    }
  }
  return p;
}
