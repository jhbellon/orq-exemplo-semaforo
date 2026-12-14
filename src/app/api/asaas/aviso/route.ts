import { registrarPagamento } from '@/domains/pagamentos/dal';
import { registrar } from '@/lib/registro';
import { tokensIguais } from '@/lib/token';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTO_QUE_PAGA = 'PAYMENT_RECEIVED';

type Aviso = { eventoId: string; tipo: string; pedidoId: string };

/** Lê o corpo do aviso do Asaas e devolve só o que o app usa; formato torto vira null. */
function lerAviso(corpo: unknown): Aviso | null {
  if (typeof corpo !== 'object' || corpo === null) return null;
  const { id, event, payment } = corpo as { id?: unknown; event?: unknown; payment?: { externalReference?: unknown } | null };
  const referencia = payment?.externalReference;
  if (typeof id !== 'string' || id === '' || typeof event !== 'string' || event === '') return null;
  if (typeof referencia !== 'string' || !UUID.test(referencia)) return null;
  return { eventoId: id, tipo: event, pedidoId: referencia };
}

export async function POST(request: Request): Promise<Response> {
  // Primeiro a autenticação, em tempo constante; nada do corpo é lido antes disso.
  if (!tokensIguais(request.headers.get('asaas-access-token'), process.env.ASAAS_WEBHOOK_TOKEN)) {
    return Response.json({ ok: false }, { status: 401 });
  }
  let corpo: unknown;
  try {
    corpo = await request.json();
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  const aviso = lerAviso(corpo);
  if (!aviso) return Response.json({ ok: false }, { status: 400 });
  if (aviso.tipo !== EVENTO_QUE_PAGA) return Response.json({ ok: true, processado: false });
  try {
    const { processado } = await registrarPagamento(aviso);
    return Response.json({ ok: true, processado });
  } catch (erro) {
    registrar('erro', 'falha ao registrar o aviso de pagamento', { eventoId: aviso.eventoId, erro: erro instanceof Error ? erro.message : 'desconhecido' });
    return Response.json({ ok: false }, { status: 500 });
  }
}
