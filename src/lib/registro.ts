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

// Nomes de campo que nunca vão ao log com valor, de qualquer tipo. A comparação ignora maiúsculas, sublinhado e hífen.
const CAMPOS_SENSIVEIS = ['cpf', 'cnpj', 'email', 'telefone', 'token', 'senha', 'authorization'];
const campoSensivel = (chave: string): boolean => {
  const normal = chave.toLowerCase().replace(/[^a-z0-9]/g, '');
  return CAMPOS_SENSIVEIS.some((nome) => normal.includes(nome));
};

/**
 * Aplica a máscara em objetos e listas: campo com nome sensível vira `***` (qualquer tipo de valor, até objeto inteiro);
 * nos outros campos, todo texto passa pela máscara de CPF e e-mail e os números ficam como estão.
 */
export function mascararDados(valor: unknown, caminho: WeakSet<object> = new WeakSet()): unknown {
  if (typeof valor === 'string') return mascararTexto(valor);
  if (valor === null || typeof valor !== 'object') return valor;
  if (caminho.has(valor)) return '[circular]'; // só o caminho atual conta: o mesmo objeto em dois campos não é ciclo
  caminho.add(valor);
  try {
    if (Array.isArray(valor)) return valor.map((v) => mascararDados(v, caminho));
    return Object.fromEntries(Object.entries(valor).map(([chave, v]) => [chave, campoSensivel(chave) ? '***' : mascararDados(v, caminho)]));
  } finally {
    caminho.delete(valor);
  }
}

/** Único jeito de escrever no log do servidor: o texto e os dados passam pela máscara antes. */
export function registrar(nivel: 'info' | 'aviso' | 'erro', mensagem: string, dados?: unknown): void {
  const linha = mascararTexto(mensagem);
  const extra = dados === undefined ? [] : [mascararDados(dados)];
  if (nivel === 'erro') console.error(linha, ...extra);
  else if (nivel === 'aviso') console.warn(linha, ...extra);
  else console.info(linha, ...extra);
}
