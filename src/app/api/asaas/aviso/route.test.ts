import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { registrarPagamento } = vi.hoisted(() => ({ registrarPagamento: vi.fn() }));
vi.mock('@/domains/pagamentos/dal', () => ({ registrarPagamento }));

import { POST } from './route';

const TOKEN = 'token-de-teste-sem-numeros';
const PEDIDO = '00000000-0000-4000-8000-000000000001';
const corpo = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ id: 'evt_teste_a', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_teste_a', externalReference: PEDIDO, value: 10 }, ...extra });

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
    expect(registrarPagamento).toHaveBeenCalledWith({ eventoId: 'evt_teste_a', tipo: 'PAYMENT_RECEIVED', pedidoId: PEDIDO, valorCentavos: 1000 });
  });

  it('sem token configurado no servidor, recusa até quem manda um token', async () => {
    vi.stubEnv('ASAAS_WEBHOOK_TOKEN', '');
    const r = await POST(pedido({ 'asaas-access-token': TOKEN }));
    expect(r.status).toBe(401);
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  it('evento repetido responde 200 sem processar de novo', async () => {
    registrarPagamento.mockResolvedValue({ processado: false, motivo: 'repetido' });
    const r = await POST(pedido({ 'asaas-access-token': TOKEN }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, processado: false });
  });

  it('corpo inválido com token certo responde 400', async () => {
    expect((await POST(pedido({ 'asaas-access-token': TOKEN }, 'não é json'))).status).toBe(400);
    expect((await POST(pedido({ 'asaas-access-token': TOKEN }, corpo({ id: '' })))).status).toBe(400);
    expect((await POST(pedido({ 'asaas-access-token': TOKEN }, corpo({ payment: { externalReference: 'nao-e-uuid', value: 10 } })))).status).toBe(400);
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

  it('valor ausente ou que não é número responde 400 e não toca no banco', async () => {
    const h = { 'asaas-access-token': TOKEN };
    const comValor = (value: unknown) => corpo({ payment: { externalReference: PEDIDO, value } });
    expect((await POST(pedido(h, corpo({ payment: { externalReference: PEDIDO } })))).status).toBe(400);
    expect((await POST(pedido(h, comValor('10.00')))).status).toBe(400);
    expect((await POST(pedido(h, comValor(null)))).status).toBe(400);
    expect((await POST(pedido(h, comValor({ x: 1 })))).status).toBe(400);
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  it('converte reais em centavos arredondando (19,90 vira 1990)', async () => {
    await POST(pedido({ 'asaas-access-token': TOKEN }, corpo({ payment: { externalReference: PEDIDO, value: 19.9 } })));
    expect(registrarPagamento).toHaveBeenCalledWith(expect.objectContaining({ valorCentavos: 1990 }));
  });

  const h = { 'asaas-access-token': TOKEN };
  const comValor = (value: number) => pedido(h, corpo({ payment: { externalReference: PEDIDO, value } }));

  it.each([[19.9, 1990], [0.07, 7], [0, 0], [10, 1000], [1.15, 115], [8.2, 820], [-0, 0], [134217728.02, 13421772802], [99999999999.99, 9999999999999]])('valor %s reais vira %s centavos', async (reais, centavos) => {
    const r = await POST(comValor(reais));
    expect(r.status).toBe(200);
    expect(registrarPagamento).toHaveBeenCalledWith(expect.objectContaining({ valorCentavos: centavos }));
    expect(Object.is(registrarPagamento.mock.calls[0][0].valorCentavos, -0)).toBe(false);
  });

  it.each([[-10], [-0.004], [-0.01], [10.004], [1.005], [0.001], [90071992547409.9], [9.1e13], [1e300], [-1e300], [89999999999999.99], [89999999999999.98], [100000000000.01]])('valor %s é rejeitado com 200 sem processar e sem tocar no banco', async (valor) => {
    const r = await POST(comValor(valor));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, processado: false });
    expect(registrarPagamento).not.toHaveBeenCalled();
  });

  describe('registro (log)', () => {
    const aviso = vi.spyOn(console, 'warn');
    const erro = vi.spyOn(console, 'error');
    beforeEach(() => { aviso.mockReset().mockImplementation(() => undefined); erro.mockReset().mockImplementation(() => undefined); });
    afterAll(() => { aviso.mockRestore(); erro.mockRestore(); });

    it('valor que não confere: 200 sem processar e o log diz só "valor não confere" com o eventoId', async () => {
      registrarPagamento.mockResolvedValue({ processado: false, motivo: 'nao_confere' });
      const r = await POST(pedido({ 'asaas-access-token': TOKEN }));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true, processado: false });
      expect(aviso).toHaveBeenCalledWith('valor não confere', { eventoId: 'evt_teste_a' });
    });

    it('valor rejeitado na rota também registra só "valor não confere" com o eventoId', async () => {
      await POST(comValor(10.004));
      expect(aviso).toHaveBeenCalledWith('valor não confere', { eventoId: 'evt_teste_a' });
    });

    it('evento repetido não escreve "valor não confere"', async () => {
      registrarPagamento.mockResolvedValue({ processado: false, motivo: 'repetido' });
      await POST(pedido({ 'asaas-access-token': TOKEN }));
      expect(aviso).not.toHaveBeenCalled();
    });

    it('falha do banco: o log leva só o código do erro, nunca a mensagem', async () => {
      registrarPagamento.mockRejectedValue(Object.assign(new Error('senha do banco: abc123 em 10.0.0.1'), { code: '28P01' }));
      await POST(pedido({ 'asaas-access-token': TOKEN }));
      expect(erro).toHaveBeenCalledWith('falha ao registrar o aviso de pagamento', { eventoId: 'evt_teste_a', codigo: '28P01' });
      expect(JSON.stringify(erro.mock.calls)).not.toContain('abc123');
    });

    it('falha sem código (ou com código comprido): o log diz "desconhecido"', async () => {
      registrarPagamento.mockRejectedValue(new Error('detalhe interno'));
      await POST(pedido({ 'asaas-access-token': TOKEN }));
      registrarPagamento.mockRejectedValue(Object.assign(new Error('x'), { code: 'senha com espaço e texto muito comprido' }));
      await POST(pedido({ 'asaas-access-token': TOKEN }));
      for (const chamada of erro.mock.calls) expect(chamada[1]).toEqual({ eventoId: 'evt_teste_a', codigo: 'desconhecido' });
      expect(erro).toHaveBeenCalledTimes(2);
    });
  });
});
