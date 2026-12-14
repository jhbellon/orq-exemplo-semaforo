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

/**
 * Sonda o `pg_stat_activity` (por outra conexão do pool) até haver uma sessão esperando lock num `for update` **bloqueada pela
 * conexão que segura a linha** (`pidDoDono`, via `pg_blocking_pids`); outra consulta bloqueada por outro motivo não conta.
 * Falha clara em 5 s.
 */
async function esperarSessaoNoLock(pidDoDono: number): Promise<void> {
  const limite = Date.now() + 5000;
  while (Date.now() < limite) {
    const r = await pool.query(
      "select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike '%for update%' and $1 = any(pg_blocking_pids(pid)) and pid <> pg_backend_pid()",
      [pidDoDono],
    );
    if (r.rowCount) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error('nenhuma sessão ficou esperando, num "for update", o lock segurado pela conexão do teste em 5 s: o aviso não trava o pedido antes de conferir o valor');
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
    const aviso = { eventoId, tipo: 'PAYMENT_RECEIVED', pedidoId, valorCentavos: 1000 };
    const resultados = await Promise.all(Array.from({ length: 5 }, () => registrarPagamentoCom(pool, aviso)));

    expect(resultados.filter((r) => r.processado)).toHaveLength(1);
    const e = await efeitos(pedidoId, eventoId);
    expect(e.eventos).toBe(1);
    expect(e.pagoEm).not.toBeNull();
    expect(e.registrados).toBe(1); // o efeito: o pedido foi marcado uma vez, não cinco
  }, 60_000);

  it('o mesmo evento chegando de novo depois não muda nada', async () => {
    const pedidoId = await criarPedido(2500);
    const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId, valorCentavos: 2500 };
    expect((await registrarPagamentoCom(pool, aviso)).processado).toBe(true);
    expect((await registrarPagamentoCom(pool, aviso)).processado).toBe(false);
    expect((await efeitos(pedidoId, aviso.eventoId)).registrados).toBe(1);
  }, 60_000);

  it('evento de pedido que não existe não grava nada e não marca ninguém', async () => {
    const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId: randomUUID(), valorCentavos: 100 };
    expect((await registrarPagamentoCom(pool, aviso)).processado).toBe(false);
    const r = await pool.query('select count(*)::int as n from public.eventos_pagamento where evento_id = $1', [aviso.eventoId]);
    expect(r.rows[0].n).toBe(0);
  }, 60_000);

  it('valor certo paga o pedido uma vez; repetir o mesmo evento informa "repetido"', async () => {
    const pedidoId = await criarPedido(1990);
    const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId, valorCentavos: 1990 };
    expect(await registrarPagamentoCom(pool, aviso)).toEqual({ processado: true });
    expect(await registrarPagamentoCom(pool, aviso)).toEqual({ processado: false, motivo: 'repetido' });
    expect((await efeitos(pedidoId, aviso.eventoId)).registrados).toBe(1);
  }, 60_000);

  it('valor errado não paga o pedido e não grava o evento', async () => {
    const pedidoId = await criarPedido(1000);
    for (const valorCentavos of [999, 1001, 0, 100000]) {
      const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId, valorCentavos };
      expect(await registrarPagamentoCom(pool, aviso)).toEqual({ processado: false, motivo: 'nao_confere' });
      const e = await efeitos(pedidoId, aviso.eventoId);
      expect(e).toEqual({ eventos: 0, pagoEm: null, registrados: 0 });
    }
  }, 60_000);

  it('aviso com a referência de um pedido de outra organização e valor que não é o dele não paga esse pedido', async () => {
    const outra = await pool.query('insert into public.organizacoes (nome) values ($1) returning id', ['Outra organizacao do teste']);
    try {
      const pedidoB = await pool.query('insert into public.pedidos (tenant_id, valor_centavos, descricao) values ($1, 7777, $2) returning id', [outra.rows[0].id, 'Pedido de B']);
      const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId: pedidoB.rows[0].id as string, valorCentavos: 1000 };
      expect((await registrarPagamentoCom(pool, aviso)).processado).toBe(false);
      expect((await efeitos(pedidoB.rows[0].id as string, aviso.eventoId)).registrados).toBe(0);
    } finally {
      await pool.query('delete from public.organizacoes where id = $1', [outra.rows[0].id]);
    }
  }, 60_000);

  it('o valor do pedido muda por outra conexão enquanto o aviso espera: o aviso vê o valor novo e não paga', async () => {
    const pedidoId = await criarPedido(1000);
    const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId, valorCentavos: 1000 };
    const outra = await pool.connect();
    try {
      await outra.query('begin');
      const pidDoDono = (await outra.query('select pg_backend_pid() as pid')).rows[0].pid as number;
      await outra.query('update public.pedidos set valor_centavos = 10000 where id = $1', [pedidoId]); // segura o lock da linha
      const espera = registrarPagamentoCom(pool, aviso);
      await esperarSessaoNoLock(pidDoDono); // só segue quando o aviso está mesmo parado no `for update`
      await outra.query('commit');
      expect(await espera).toEqual({ processado: false, motivo: 'nao_confere' });
    } finally {
      await outra.query('rollback').catch(() => undefined); // se o teste falhou na espera, não deixa a transação aberta
      outra.release();
    }
    expect(await efeitos(pedidoId, aviso.eventoId)).toEqual({ eventos: 0, pagoEm: null, registrados: 0 });
  }, 60_000);

  it('o mesmo evento repetido com valor certo é "repetido"; com valor errado é "nao_confere"', async () => {
    const pedidoId = await criarPedido(500);
    const aviso = { eventoId: `evt_${randomUUID()}`, tipo: 'PAYMENT_RECEIVED', pedidoId, valorCentavos: 500 };
    expect(await registrarPagamentoCom(pool, aviso)).toEqual({ processado: true });
    expect(await registrarPagamentoCom(pool, aviso)).toEqual({ processado: false, motivo: 'repetido' });
    expect(await registrarPagamentoCom(pool, { ...aviso, valorCentavos: 501 })).toEqual({ processado: false, motivo: 'nao_confere' });
    expect((await efeitos(pedidoId, aviso.eventoId)).registrados).toBe(1);
  }, 60_000);
});
