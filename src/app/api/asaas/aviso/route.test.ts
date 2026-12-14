import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { registrarPagamento } = vi.hoisted(() => ({ registrarPagamento: vi.fn() }));
vi.mock('@/domains/pagamentos/dal', () => ({ registrarPagamento }));

import { POST } from './route';

const TOKEN = 'token-de-teste-sem-numeros';
const PEDIDO = '00000000-0000-4000-8000-000000000001';
const corpo = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id: 'evt_teste_a', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_teste_a', externalReference: PEDIDO }, ...extra });

function pedido(headers: Record<string, string>, body: string = corpo()): Request {
  return new Request('http://localhost/api/asaas/aviso', { method: 'POST', headers, body });
}

describe('rota de aviso do Asaas', () => {
  beforeEach(() => {
    vi.stubEnv('ASAAS_WEBHOOK_TOKEN', TOKEN);
    registrarPagamento.mockReset();
    registrarPagamento.mockResolvedValue({ processado: true });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sem token responde 401 e não toca no banco', async () => {
    const r = await POST(pedido({}));
    expect(r.status).toBe(401);
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  it('com token errado responde 401 e não toca no banco', async () => {
    const r = await POST(pedido({ 'asaas-access-token': 'token-errado-sem-numeros' }));
    expect(r.status).toBe(401);
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  it('com token certo responde 200 e registra o pagamento uma vez', async () => {
    const r = await POST(pedido({ 'asaas-access-token': TOKEN }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, processado: true });
    expect(registrarPagamento).toHaveBeenCalledTimes(1);
    expect(registrarPagamento).toHaveBeenCalledWith({ eventoId: 'evt_teste_a', tipo: 'PAYMENT_RECEIVED', pedidoId: PEDIDO });
  });

  it('sem token configurado no servidor, recusa até quem manda um token', async () => {
    vi.stubEnv('ASAAS_WEBHOOK_TOKEN', '');
    const r = await POST(pedido({ 'asaas-access-token': TOKEN }));
    expect(r.status).toBe(401);
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  it('evento repetido responde 200 sem processar de novo', async () => {
    registrarPagamento.mockResolvedValue({ processado: false });
    const r = await POST(pedido({ 'asaas-access-token': TOKEN }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, processado: false });
  });

  it('corpo inválido com token certo responde 400', async () => {
    expect((await POST(pedido({ 'asaas-access-token': TOKEN }, 'não é json'))).status).toBe(400);
    expect((await POST(pedido({ 'asaas-access-token': TOKEN }, corpo({ id: '' })))).status).toBe(400);
    expect((await POST(pedido({ 'asaas-access-token': TOKEN }, corpo({ payment: { externalReference: 'nao-e-uuid' } })))).status).toBe(400);
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  it('evento que não é de pagamento recebido é ignorado com 200', async () => {
    const r = await POST(pedido({ 'asaas-access-token': TOKEN }, corpo({ event: 'PAYMENT_CREATED' })));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, processado: false });
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  it('falha do banco responde 500 sem vazar a mensagem', async () => {
    registrarPagamento.mockRejectedValue(new Error('detalhe interno do banco'));
    const r = await POST(pedido({ 'asaas-access-token': TOKEN }));
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain('detalhe interno');
  });
});
