import { describe, expect, it } from 'vitest';
import { tokensIguais } from './token';

describe('token: comparação em tempo constante', () => {
  it('aceita só o token idêntico', () => {
    expect(tokensIguais('segredo-de-teste', 'segredo-de-teste')).toBe(true);
    expect(tokensIguais('segredo-de-testf', 'segredo-de-teste')).toBe(false);
  });

  it('recusa token ausente, vazio ou de tamanho diferente', () => {
    expect(tokensIguais(null, 'segredo-de-teste')).toBe(false);
    expect(tokensIguais('', 'segredo-de-teste')).toBe(false);
    expect(tokensIguais('segredo', 'segredo-de-teste')).toBe(false);
  });

  it('recusa tudo quando o token esperado não está configurado', () => {
    expect(tokensIguais('', '')).toBe(false);
    expect(tokensIguais('qualquer', undefined)).toBe(false);
  });
});
