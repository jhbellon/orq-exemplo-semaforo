// Teste com banco (perfil ci-banco): o mesmo aviso de pagamento chegando ao mesmo tempo é processado uma vez só.
// Precisa de `supabase start`. Sem banco, falha com "não consegui rodar" (nunca pula, nunca passa vazio).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { registrarPagamentoCom } from '@/domains/pagamentos/dal';
import { lerAmbiente } from '../isolamento/ambiente';

let pool: Pool;
let tenant: string;

async function criarPedido(valorCentavos: number): Promise<string> {
  const r = await pool.query('insert into public.pedidos (tenant_id, valor_centavos, descricao) values ($1, $2, $3) returning id', [tenant, valorCentavos, 'Pedido do teste simultâneo']);
  return r.rows[0].id as string;
}

async function efeitos(pedidoId: string, eventoId: string) {
  const eventos = await pool.query('select count(*)::int as n from public.eventos_pagamento where evento_id = $1', [eventoId]);
  const pedido = await pool.query('select pago_em, pagamentos_registrados from public.pedidos where id = $1', [pedidoId]);
  return { eventos: eventos.rows[0].n as number, pagoEm: pedido.rows[0].pago_em as Date | null, registrados: pedido.rows[0].pagamentos_registrados as number };
}

describe('aviso de pagamento simultâneo (com banco)', () => {
  beforeAll(async () => {
    pool = new Pool({ connectionString: lerAmbiente().DB_URL, max: 10 });
    const org = await pool.query('insert into public.organizacoes (nome) values ($1) returning id', ['Organizacao do teste simultaneo']);
    tenant = org.rows[0].id as string;
  }, 60_000);

  afterAll(async () => {
    if (!pool) return;
    if (tenant) await pool.query('delete from public.organizacoes where id = $1', [tenant]); // apaga em cascata pedidos e eventos
    await pool.end();
  });

  it('cinco chamadas ao mesmo tempo com o mesmo evento: uma linha em eventos_pagamento e o pedido pago uma única vez', async () => {
    const pedidoId = await criarPedido(1000);
    const eventoId = `evt_${randomUUID()}`;
    const aviso = { eventoId, tipo: 'PAYMENT_RECEIVED', pedidoId };
    const resultados = await Promise.all(Array.from({ length: 5 }, () => registrarPagamentoCom(pool, aviso)));

    expect(resultados.filter((r) => r.processado)).toHaveLength(1);
    const e = await efeitos(pedidoId, eventoId);
    expect(e.eventos).toBe(1);
    expect(e.pagoEm).not.toBeNull();
    expect(e.registrados).toBe(1); // o efeito: o pedido foi marcado uma vez, não cinco
  }, 60_000);

  it('o mesmo evento chegando de novo depois não muda nada', async () => {
    const pedidoId = await criarPedido(2500);
    const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId };
    expect((await registrarPagamentoCom(pool, aviso)).processado).toBe(true);
    expect((await registrarPagamentoCom(pool, aviso)).processado).toBe(false);
    expect((await efeitos(pedidoId, aviso.eventoId)).registrados).toBe(1);
  }, 60_000);

  it('evento de pedido que não existe não grava nada e não marca ninguém', async () => {
    const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId: randomUUID() };
    expect((await registrarPagamentoCom(pool, aviso)).processado).toBe(false);
    const r = await pool.query('select count(*)::int as n from public.eventos_pagamento where evento_id = $1', [aviso.eventoId]);
    expect(r.rows[0].n).toBe(0);
  }, 60_000);
});
