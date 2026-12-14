import { describe, expect, it } from 'vitest';

// Teste vermelho de propósito: prova que a proteção da `main` bloqueia a junção. Nunca deve ser juntado.
describe('prova da proteção da main', () => {
  it('falha de propósito', () => {
    expect(1 + 1).toBe(3);
  });
});
