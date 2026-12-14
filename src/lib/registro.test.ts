import { describe, expect, it } from 'vitest';
import { mascararDados, mascararEmail, mascararTexto } from './registro';

describe('registro: máscara de CPF e e-mail', () => {
  it('mascara CPF com pontuação, escondendo todos os dígitos', () => {
    expect(mascararTexto('cliente 123.456.789-00 pagou')).toBe('cliente ***.***.***-** pagou');
  });

  it('mascara CPF sem pontuação e com espaços', () => {
    expect(mascararTexto('cpf 12345678900')).toBe('cpf ***.***.***-**');
    expect(mascararTexto('cpf 123 456 789 00')).toBe('cpf ***.***.***-**');
  });

  it('mascara e-mail deixando só a primeira letra e o domínio', () => {
    expect(mascararEmail('maria.teste@example.com')).toBe('m***@example.com');
    expect(mascararTexto('contato: joao@example.org.')).toBe('contato: j***@example.org.');
  });

  it('não mexe em números que não são CPF (centavos, ids longos)', () => {
    expect(mascararTexto('valor 100000 centavos, pedido 42')).toBe('valor 100000 centavos, pedido 42');
    expect(mascararTexto('id 1234567890123')).toBe('id 1234567890123');
  });

  it('mascara texto dentro de objetos e listas, sem alterar números', () => {
    const entrada = { evento: 'x', pagador: { email: 'ana@example.com', cpf: '123.456.789-00' }, itens: ['bob@example.net'], valor: 1000, ok: true, nada: null };
    expect(mascararDados(entrada)).toEqual({
      evento: 'x',
      pagador: { email: 'a***@example.com', cpf: '***.***.***-**' },
      itens: ['b***@example.net'],
      valor: 1000,
      ok: true,
      nada: null,
    });
  });
});
