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
      pagador: { email: '***', cpf: '***' },
      itens: ['b***@example.net'],
      valor: 1000,
      ok: true,
      nada: null,
    });
  });

  it('mascara pelo nome do campo, qualquer que seja o tipo do valor (número inclusive)', () => {
    expect(mascararDados({ cpf: 12345678900, cnpj: 12345678000199, telefone: 11987654321 })).toEqual({ cpf: '***', cnpj: '***', telefone: '***' });
  });

  it('mascara campo sensível dentro de objetos aninhados e de listas', () => {
    const entrada = { a: { b: { cpf: 12345678900 } }, lista: [{ senha: 'abc' }, { ok: 1 }], nada: { token: null } };
    expect(mascararDados(entrada)).toEqual({ a: { b: { cpf: '***' } }, lista: [{ senha: '***' }, { ok: 1 }], nada: { token: '***' } });
  });

  it('reconhece variações de maiúsculas, sublinhado e hífen no nome do campo', () => {
    const entrada = { CPF: 1, Cpf_Pagador: 2, 'e-mail': 'x', E_Mail: 'y', emailCliente: 'z', Authorization: 'Bearer abc', access_token: 't', SENHA: 's', senha_usuario: 'u', Telefone: 3, CNPJ: 4 };
    const saida = mascararDados(entrada) as Record<string, unknown>;
    for (const chave of Object.keys(entrada)) expect(saida[chave]).toBe('***');
  });

  it('esconde o valor inteiro do campo sensível, mesmo que ele seja um objeto', () => {
    expect(mascararDados({ authorization: { esquema: 'Bearer', valor: 'segredo-longo' } })).toEqual({ authorization: '***' });
  });

  it('não mexe em campos comuns com número', () => {
    expect(mascararDados({ valor: 1000, pedidoId: 'abc', eventoId: 'evt_1', codigo: '42501' })).toEqual({ valor: 1000, pedidoId: 'abc', eventoId: 'evt_1', codigo: '42501' });
  });

  it('objeto que aponta para si não derruba a máscara: o ponto circular vira [circular]', () => {
    const o: Record<string, unknown> = { nome: 'x' };
    o.eu = o;
    expect(mascararDados(o)).toEqual({ nome: 'x', eu: '[circular]' });
  });

  it('lista que contém a si mesma e ciclo indireto viram [circular]', () => {
    const l: unknown[] = [1];
    l.push(l);
    expect(mascararDados(l)).toEqual([1, '[circular]']);
    const a: Record<string, unknown> = {};
    const b: Record<string, unknown> = { a };
    a.b = b;
    expect(mascararDados(a)).toEqual({ b: { a: '[circular]' } });
  });

  it('o mesmo objeto em dois campos (sem ciclo) NÃO é marcado como circular', () => {
    const comum = { cidade: 'Recife', contato: 'ana@example.com' };
    expect(mascararDados({ a: comum, b: comum, c: [comum, comum] })).toEqual({
      a: { cidade: 'Recife', contato: 'a***@example.com' },
      b: { cidade: 'Recife', contato: 'a***@example.com' },
      c: [{ cidade: 'Recife', contato: 'a***@example.com' }, { cidade: 'Recife', contato: 'a***@example.com' }],
    });
  });
});
