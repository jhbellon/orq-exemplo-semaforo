import 'server-only';
import { createClient } from '@supabase/supabase-js';

export type Pedido = { id: string; descricao: string; valorCentavos: number; pagoEm: string | null };

/** O servidor do app ainda não recebeu o endereço e a chave pública do Supabase. */
export class ConfiguracaoAusente extends Error {
  constructor() {
    super('SUPABASE_URL e SUPABASE_ANON_KEY não estão configuradas');
    this.name = 'ConfiguracaoAusente';
  }
}

/**
 * Lista os pedidos que o usuário pode ver. Quem decide é o RLS do banco: a consulta usa a chave anon mais o token da
 * sessão do usuário, nunca a chave de serviço. Sem token (ninguém logado) devolve lista vazia sem consultar o banco:
 * `anon` não tem permissão de leitura nas tabelas, então a consulta só daria erro.
 */
export async function listarPedidos(tokenDeAcesso: string | undefined): Promise<Pedido[]> {
  const url = process.env.SUPABASE_URL;
  const chave = process.env.SUPABASE_ANON_KEY;
  if (!url || !chave) throw new ConfiguracaoAusente();
  if (!tokenDeAcesso) return [];
  const cliente = createClient(url, chave, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${tokenDeAcesso}` } },
  });
  const { data, error } = await cliente
    .from('pedidos')
    .select('id, descricao, valor_centavos, pago_em')
    .order('descricao')
    .limit(100);
  if (error) throw new Error(`não consegui ler os pedidos: ${error.message}`);
  return (data ?? []).map((l) => ({ id: l.id, descricao: l.descricao, valorCentavos: Number(l.valor_centavos), pagoEm: l.pago_em }));
}
