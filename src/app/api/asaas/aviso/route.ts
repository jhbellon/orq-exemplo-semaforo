import { registrarPagamento } from '@/domains/pagamentos/dal';
import { registrar } from '@/lib/registro';
import { tokensIguais } from '@/lib/token';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTO_QUE_PAGA = 'PAYMENT_RECEIVED';

type Aviso = { eventoId: string; tipo: string; pedidoId: string; valorReais: number };

/** Lê o corpo do aviso do Asaas e devolve só o que o app usa; formato torto (inclusive valor que não é número) vira null. */
function lerAviso(corpo: unknown): Aviso | null {
  if (typeof corpo !== 'object' || corpo === null) return null;
  const { id, event, payment } = corpo as { id?: unknown; event?: unknown; payment?: { externalReference?: unknown; value?: unknown } | null };
  const referencia = payment?.externalReference;
  const valor = payment?.value;
  if (typeof id !== 'string' || id === '' || typeof event !== 'string' || event === '') return null;
  if (typeof referencia !== 'string' || !UUID.test(referencia)) return null;
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return null;
  return { eventoId: id, tipo: event, pedidoId: referencia, valorReais: valor };
}

// Teto do valor aceito: 1e13 centavos (R$ 100 bilhões). Até aí `reais * 100` ainda é exato o bastante para arredondar sem juntar
// valores vizinhos (acima de ~9e13 reais dois valores de 2 casas viram o mesmo double). Não é o teto do banco (9007199254740991).
const TETO_CENTAVOS = 1e13;

/**
 * Reais em centavos, ou null se for negativo, passar do teto ou não for um valor de no máximo 2 casas (o double lido tem de ser
 * o mais próximo de um valor com 2 casas: `Number(v.toFixed(2)) === v`). Nunca devolve -0.
 */
function reaisParaCentavos(reais: number): number | null {
  if (reais < 0 || reais * 100 > TETO_CENTAVOS || Number(reais.toFixed(2)) !== reais) return null;
  return Math.round(reais * 100) + 0; // "+ 0" troca -0 por 0
}

/** Só o código do erro do banco (texto curto); a mensagem pode trazer endereço, usuário ou senha e nunca vai ao log. */
function codigoDoErro(erro: unknown): string {
  const codigo = typeof erro === 'object' && erro !== null ? (erro as { code?: unknown }).code : undefined;
  return typeof codigo === 'string' && /^[A-Za-z0-9_]{1,20}$/.test(codigo) ? codigo : 'desconhecido';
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
  const valorCentavos = reaisParaCentavos(aviso.valorReais);
  if (valorCentavos === null) {
    registrar('aviso', 'valor não confere', { eventoId: aviso.eventoId });
    return Response.json({ ok: true, processado: false });
  }
  try {
    const resultado = await registrarPagamento({ eventoId: aviso.eventoId, tipo: aviso.tipo, pedidoId: aviso.pedidoId, valorCentavos });
    if (!resultado.processado && resultado.motivo === 'nao_confere') registrar('aviso', 'valor não confere', { eventoId: aviso.eventoId });
    return Response.json({ ok: true, processado: resultado.processado });
  } catch (erro) {
    registrar('erro', 'falha ao registrar o aviso de pagamento', { eventoId: aviso.eventoId, codigo: codigoDoErro(erro) });
    return Response.json({ ok: false }, { status: 500 });
  }
}
