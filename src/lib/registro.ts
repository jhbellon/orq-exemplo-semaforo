// Máscara de CPF e e-mail para qualquer registro (log) ou mensagem de erro. Só ES2017: sem lookbehind.
const CPF = /(^|\D)\d{3}[.\s-]?\d{3}[.\s-]?\d{3}[.\s-]?\d{2}(?!\d)/g;
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;

/** `maria@example.com` vira `m***@example.com`. */
export function mascararEmail(texto: string): string {
  return texto.replace(EMAIL, '$1***@$2');
}

/** Troca CPF (com ou sem pontuação) por `***.***.***-**` e e-mail por `x***@dominio`, em qualquer parte do texto. */
export function mascararTexto(texto: string): string {
  return mascararEmail(texto.replace(CPF, '$1***.***.***-**'));
}

/** Aplica a máscara em todo texto dentro de objetos e listas; números e outros valores passam como estão. */
export function mascararDados(valor: unknown): unknown {
  if (typeof valor === 'string') return mascararTexto(valor);
  if (Array.isArray(valor)) return valor.map(mascararDados);
  if (valor !== null && typeof valor === 'object') {
    return Object.fromEntries(Object.entries(valor).map(([chave, v]) => [chave, mascararDados(v)]));
  }
  return valor;
}

/** Único jeito de escrever no log do servidor: o texto e os dados passam pela máscara antes. */
export function registrar(nivel: 'info' | 'aviso' | 'erro', mensagem: string, dados?: unknown): void {
  const linha = mascararTexto(mensagem);
  const extra = dados === undefined ? [] : [mascararDados(dados)];
  if (nivel === 'erro') console.error(linha, ...extra);
  else if (nivel === 'aviso') console.warn(linha, ...extra);
  else console.info(linha, ...extra);
}
