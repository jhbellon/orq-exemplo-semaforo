import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { createClient, limit } = vi.hoisted(() => ({ createClient: vi.fn(), limit: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

import { ConfiguracaoAusente, listarPedidos } from './dal';

describe('listarPedidos (DAL)', () => {
  beforeEach(() => {
    createClient.mockReset();
    limit.mockReset();
    const consulta = { select: () => consulta, order: () => consulta, limit };
    createClient.mockReturnValue({ from: () => consulta });
    limit.mockResolvedValue({ data: [{ id: 'p1', descricao: 'Pedido', valor_centavos: 1000, pago_em: null }], error: null });
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:9');
    vi.stubEnv('SUPABASE_ANON_KEY', 'chave-ficticia');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('sem sessão devolve lista vazia sem chamar o cliente do Supabase', async () => {
    expect(await listarPedidos(undefined)).toEqual([]);
    expect(await listarPedidos('')).toEqual([]);
    expect(createClient).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });

  it('com sessão consulta o banco com o token do usuário', async () => {
    const pedidos = await listarPedidos('token-da-sessao');
    expect(pedidos).toEqual([{ id: 'p1', descricao: 'Pedido', valorCentavos: 1000, pagoEm: null }]);
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(createClient.mock.calls[0][2].global.headers.Authorization).toBe('Bearer token-da-sessao');
  });

  it('sem configuração do Supabase avisa que o serviço não está configurado, com ou sem sessão', async () => {
    vi.stubEnv('SUPABASE_URL', '');
    await expect(listarPedidos(undefined)).rejects.toBeInstanceOf(ConfiguracaoAusente);
    await expect(listarPedidos('token')).rejects.toBeInstanceOf(ConfiguracaoAusente);
    expect(createClient).not.toHaveBeenCalled();
  });
});
