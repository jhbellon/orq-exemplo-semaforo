import { describe, expect, it } from 'vitest';
import { formatarReais } from './dinheiro';

describe('dinheiro: centavos inteiros viram texto em reais', () => {
  it('formata com vírgula e milhar', () => {
    expect(formatarReais(0)).toBe('R$ 0,00');
    expect(formatarReais(5)).toBe('R$ 0,05');
    expect(formatarReais(1000)).toBe('R$ 10,00');
    expect(formatarReais(123456789)).toBe('R$ 1.234.567,89');
  });

  it('recusa valor que não é inteiro seguro ou é negativo', () => {
    expect(() => formatarReais(10.5)).toThrow();
    expect(() => formatarReais(-1)).toThrow();
    expect(() => formatarReais(Number.NaN)).toThrow();
  });
});
