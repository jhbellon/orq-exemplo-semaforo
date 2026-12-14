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
 * Grava o evento e, só se o evento era novo, marca o pedido como pago, tudo na mesma transação.
 * O aviso só vale para o pedido cujo valor (em centavos) é igual ao do aviso: valor diferente não grava nada.
 * `insert ... on conflict do nothing returning`: duas chamadas simultâneas com o mesmo evento_id esperam uma pela outra,
 * e só a primeira recebe a linha de volta. A segunda não muda nada.
 */
export async function registrarPagamentoCom(banco: PoolMinimo, aviso: AvisoPagamento): Promise<Resultado> {
  const conexao = await banco.connect();
  try {
    await conexao.query('begin');
    const evento = await conexao.query(
      `insert into public.eventos_pagamento (evento_id, tenant_id, pedido_id, tipo)
       select $1, p.tenant_id, p.id, $3 from public.pedidos p where p.id = $2 and p.valor_centavos = $4
       on conflict (evento_id) do nothing
       returning evento_id`,
      [aviso.eventoId, aviso.pedidoId, aviso.tipo, aviso.valorCentavos],
    );
    const novo = evento.rowCount === 1;
    let resultado: Resultado = { processado: true };
    if (!novo) {
      const confere = await conexao.query('select 1 from public.pedidos where id = $1 and valor_centavos = $2', [aviso.pedidoId, aviso.valorCentavos]);
      resultado = { processado: false, motivo: confere.rowCount === 1 ? 'repetido' : 'nao_confere' };
    } else {
      await conexao.query(
        `update public.pedidos
            set pago_em = coalesce(pago_em, now()), pagamentos_registrados = pagamentos_registrados + 1
          where id = $1`,
        [aviso.pedidoId],
      );
    }
    await conexao.query('commit');
    return resultado;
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
