/** Dinheiro vive sempre em centavos, número inteiro. Aqui só se formata para mostrar na tela. */
export function formatarReais(centavos: number): string {
  if (!Number.isSafeInteger(centavos) || centavos < 0) {
    throw new Error('valor em centavos precisa ser um inteiro seguro e não negativo');
  }
  const reais = Math.floor(centavos / 100);
  const resto = String(centavos % 100).padStart(2, '0');
  return `R$ ${reais.toLocaleString('pt-BR')},${resto}`;
}
