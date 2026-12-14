import { createHash, timingSafeEqual } from 'node:crypto';

const resumo = (texto: string): Buffer => createHash('sha256').update(texto, 'utf8').digest();

/**
 * Compara o token recebido com o esperado em tempo constante (os dois viram resumos do mesmo tamanho,
 * então o tamanho do token também não vaza). Token esperado vazio ou ausente recusa tudo.
 */
export function tokensIguais(recebido: string | null | undefined, esperado: string | null | undefined): boolean {
  if (!esperado || !recebido) return false;
  return timingSafeEqual(resumo(recebido), resumo(esperado));
}
