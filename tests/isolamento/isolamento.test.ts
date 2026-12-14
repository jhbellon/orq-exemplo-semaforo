// Teste de isolamento entre clientes, descoberto pelo catálogo do Postgres (Tarefa 7). Leia o LEIA-ME.md desta pasta.
// Roda no CI do projeto (perfil ci-banco) ou com `supabase start` no PC. Na dúvida, falha com "não consegui rodar: <motivo>":
// nunca pula, nunca marca como pendente, nunca passa vazio.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Client } from 'pg';
import { analisarCatalogo, compararSomas } from './catalogo';
import type { Catalogo, Manifesto } from './catalogo';
import { decidirAlvoDeA, validarManifesto } from './manifesto';
import { ErroNaoRodou, clienteAnon, conectarCatalogo, criarUsuario, lerAmbiente, naoRodou, textoDoErro } from './ambiente';
import { rodarAtaques } from './ataques';
import { controlePositivo, resolverArgsDasFuncoes } from './controle';
import { compararCatalogos } from './releitura';
import type { Alvo, Ctx } from './operacoes';
import { chavesPrimarias, criarOrganizacao, lerCatalogo, procurarAlvo, semearTabelas, tirarSomas, vincular } from './semear';
import { lerRopa, problemasRopa } from './ropa';
import { juntarAchados, lerSchemasApi } from './utilitarios';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(PASTA, '..', '..');
const LIMITE_MS = 180_000;

type Resultado = { descoberta: string[]; vazamentos: string[]; mudancas: string[]; inconclusivos: string[]; ropa: string[] };

let pgAberto: Client | null = null;
let execucao: Promise<Resultado> | null = null;

function lerArquivo(caminho: string, o: string): string {
  try {
    return fs.readFileSync(caminho, 'utf8');
  } catch (e) {
    throw naoRodou(`não consegui ler ${o} (${caminho}): ${textoDoErro(e)}`);
  }
}

function lerManifesto(): Manifesto {
  let bruto: unknown;
  try {
    bruto = JSON.parse(lerArquivo(path.join(PASTA, 'tabelas.json'), 'o manifesto tabelas.json'));
  } catch (e) {
    throw e instanceof ErroNaoRodou ? e : naoRodou(`o tabelas.json não é um JSON válido: ${textoDoErro(e)}`);
  }
  const problemas = validarManifesto(bruto);
  if (problemas.length > 0) throw naoRodou(`o tabelas.json está com defeito: ${problemas.join(' | ')}`);
  return bruto as Manifesto;
}

function lerEsquemasExpostos(): string[] {
  const texto = lerArquivo(path.join(RAIZ, 'supabase', 'config.toml'), 'o supabase/config.toml');
  try {
    return lerSchemasApi(texto);
  } catch (e) {
    throw naoRodou(textoDoErro(e));
  }
}

/** Toda coluna das tabelas expostas (comuns, partições e estrangeiras) precisa estar no ROPA.yaml (passo 5). */
function conferirRopa(cat: Catalogo): string[] {
  const ropa = lerRopa(lerArquivo(path.join(RAIZ, 'docs', 'projeto', 'ROPA.yaml'), 'o ROPA.yaml'));
  return problemasRopa(ropa, cat.colunas, cat.esquemasExpostos);
}

async function rodar(): Promise<Resultado> {
  const env = lerAmbiente();
  const esquemas = lerEsquemasExpostos();
  const m = lerManifesto();
  const pg = await conectarCatalogo(env);
  pgAberto = pg;

  // Primeiro os clientes, os vínculos e os dados semeados; só depois o catálogo. Assim, um SQL do manifesto que mude
  // uma política, uma tabela ou uma função aparece na descoberta. O SQL de "descartavel" roda depois (no controle positivo),
  // por isso o catálogo é lido de novo depois do controle e qualquer diferença é problema.
  const donoA = await criarUsuario(env, 'dono de A');
  const membroA = await criarUsuario(env, 'membro de A');
  const donoB = await criarUsuario(env, 'dono de B');
  const extra = await criarUsuario(env, 'usuario extra (sem vinculo)');
  const tenantA = await criarOrganizacao(pg, m, 'Organizacao A de teste');
  const tenantB = await criarOrganizacao(pg, m, 'Organizacao B de teste');
  await vincular(pg, m, tenantA, donoA.id, 'dono');
  await vincular(pg, m, tenantA, membroA.id, 'membro');
  await vincular(pg, m, tenantB, donoB.id, 'dono');
  await semearTabelas(pg, m, tenantA, donoA.id);
  await semearTabelas(pg, m, tenantB, donoB.id);

  const cat = await lerCatalogo(pg, esquemas);
  const descoberta = analisarCatalogo(cat, m);
  const pks = await chavesPrimarias(pg, m);
  const alvos: Record<string, Alvo> = {};
  for (const [tabela, info] of Object.entries(m.tabelas)) {
    const linhaA = await procurarAlvo(pg, tabela, info, pks[tabela], { tenant: tenantA, usuario: membroA.id, membro: membroA.id });
    // Partição exclusiva por cliente (semControleProprio): A pode não ter linha, desde que B tenha (a semeadura de B continua).
    const linhaB = linhaA || !info.semControleProprio ? null
      : await procurarAlvo(pg, tabela, { ...info, alvo: undefined }, pks[tabela], { tenant: tenantB, usuario: donoB.id, membro: membroA.id });
    const alvo = decidirAlvoDeA(tabela, info, linhaA?.pk ?? null, linhaB !== null);
    if ('erro' in alvo) throw naoRodou(alvo.erro);
    alvos[tabela] = { tenant: tenantA, pk: alvo.pk };
  }
  const ctx: Ctx = { m, cat, pg, anon: clienteAnon(env), donoA, membroA, donoB, extra, tenantA, tenantB, alvos, pks, argsFuncoes: {} };
  ctx.argsFuncoes = resolverArgsDasFuncoes(ctx); // uma só resolução, com os valores de A, para o controle e para os ataques

  await controlePositivo(ctx);
  const mudouCatalogo = compararCatalogos(cat, await lerCatalogo(pg, esquemas));
  const antes = await tirarSomas(pg, m, pks);
  const { vazamentos, inconclusivos } = await rodarAtaques(ctx);
  const depois = await tirarSomas(pg, m, pks);
  return { descoberta: [...descoberta, ...mudouCatalogo], vazamentos, mudancas: compararSomas(antes, depois), inconclusivos, ropa: conferirRopa(cat) };
}

/** Roda tudo uma vez só; qualquer erro vira "não consegui rodar: <motivo>" em todos os testes. */
function executar(): Promise<Resultado> {
  if (!execucao) {
    execucao = rodar().catch((e: unknown) => {
      throw e instanceof ErroNaoRodou ? e : naoRodou(textoDoErro(e));
    });
  }
  return execucao;
}

const semProblemas = (titulo: string, lista: string[]): void => {
  expect(lista, [titulo, ...lista.map((l) => `- ${l}`)].join('\n')).toEqual([]);
};

describe('isolamento entre clientes (descoberto pelo catálogo)', () => {
  afterAll(async () => {
    try {
      await pgAberto?.end();
    } catch {
      // a conexão de catálogo já pode ter caído; não há o que fazer
    }
  });

  it('a descoberta pelo catálogo não acha tabela, coluna, visão, função, bucket ou política perigosa', async () => {
    semProblemas('O catálogo tem problemas:', (await executar()).descoberta);
  }, LIMITE_MS);

  it('nenhum ataque passa, nenhum dado mudou e nenhum ataque ficou inconclusivo (o controle positivo funcionou)', async () => {
    const r = await executar();
    semProblemas('Os ataques entre clientes e de anon não ficaram limpos:', juntarAchados(r));
  }, LIMITE_MS);

  it('os dados e os objetos do Storage ficaram intactos depois dos ataques', async () => {
    semProblemas('Os dados mudaram durante os ataques:', (await executar()).mudancas);
  }, LIMITE_MS);

  it('toda coluna das tabelas expostas está no ROPA.yaml', async () => {
    semProblemas('Faltam colunas no ROPA:', (await executar()).ropa);
  }, LIMITE_MS);
});
