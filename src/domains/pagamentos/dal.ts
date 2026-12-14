import 'server-only';
import { Pool } from 'pg';

export type AvisoPagamento = { eventoId: string; tipo: string; pedidoId: string; valorCentavos: number };
/** `repetido`: o evento já tinha sido gravado. `nao_confere`: não há pedido com esse id e esse valor (nada foi gravado). */
export type Resultado = { processado: true } | { processado: false; motivo: 'repetido' | 'nao_confere' };

/** O pouco que a gravação precisa de um `Pool` do `pg` (o teste com banco passa um pool de verdade). */
export type PoolMinimo = Pick<Pool, 'connect'>;

// Uma conexão só para o app inteiro. Ela entra com o papel do servidor (ignora RLS), por isso só este arquivo a usa.
let pool: Pool | undefined;
function poolDoServidor(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL não está configurada');
  pool ??= new Pool({ connectionString: url, max: 5 });
  return pool;
}

/**
 * Confere o valor e, só se bater, grava o evento e marca o pedido como pago, tudo na mesma transação.
 * 1) `select ... for update` trava o pedido: quem muda o valor ao mesmo tempo espera (ou o aviso espera e vê o valor novo).
 *    Sem pedido ou com valor diferente: desfaz e não grava nada (`nao_confere`).
 * 2) `insert ... on conflict do nothing returning`: duas chamadas com o mesmo evento_id esperam uma pela outra, e só a
 *    primeira recebe a linha de volta. A outra devolve `repetido` e não muda nada.
 */
export async function registrarPagamentoCom(banco: PoolMinimo, aviso: AvisoPagamento): Promise<Resultado> {
  const conexao = await banco.connect();
  try {
    await conexao.query('begin');
    const pedido = await conexao.query('select tenant_id, valor_centavos from public.pedidos where id = $1 for update', [aviso.pedidoId]);
    // O pg devolve bigint como texto; o valor do aviso é inteiro seguro, então a comparação em texto é exata.
    if (pedido.rowCount !== 1 || String(pedido.rows[0].valor_centavos) !== String(aviso.valorCentavos)) {
      await conexao.query('rollback');
      return { processado: false, motivo: 'nao_confere' };
    }
    const evento = await conexao.query(
      `insert into public.eventos_pagamento (evento_id, tenant_id, pedido_id, tipo) values ($1, $2, $3, $4)
       on conflict (evento_id) do nothing
       returning evento_id`,
      [aviso.eventoId, pedido.rows[0].tenant_id, aviso.pedidoId, aviso.tipo],
    );
    if (evento.rowCount !== 1) {
      await conexao.query('rollback');
      return { processado: false, motivo: 'repetido' };
    }
    await conexao.query(
      `update public.pedidos
          set pago_em = coalesce(pago_em, now()), pagamentos_registrados = pagamentos_registrados + 1
        where id = $1`,
      [aviso.pedidoId],
    );
    await conexao.query('commit');
    return { processado: true };
  } catch (erro) {
    await conexao.query('rollback').catch(() => undefined);
    throw erro;
  } finally {
    conexao.release();
  }
}

export function registrarPagamento(aviso: AvisoPagamento): Promise<Resultado> {
  return registrarPagamentoCom(poolDoServidor(), aviso);
}
