// Leitura do ROPA.yaml sem biblioteca de YAML (funções puras, sem pacote npm).

/** Tira o comentário "# ..." de uma linha, respeitando aspas. */
function tirarComentario(linha: string): string {
  let aspa = '';
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (aspa) {
      if (c === aspa) aspa = '';
    } else if (c === '"' || c === "'") aspa = c;
    else if (c === '#') return linha.slice(0, i);
  }
  return linha;
}

/**
 * Cabeçalho de bloco de texto do YAML: "|", ">", "|-", ">+", "|2-" etc. Falha fechada: valor que começa com marcação (!) ou
 * âncora (&) e tem "|" ou ">" ("!!str |", "&texto |") também é tratado como bloco.
 */
const ehBloco = (valor: string): boolean => {
  const v = valor.trim();
  return /^[|>][0-9+-]*$/.test(v) || (/^[!&]/.test(v) && /[|>]/.test(v));
};

/** Lê tabelas.<nome>.colunas.<coluna> do ROPA.yaml pela indentação (sem biblioteca de YAML). */
export function lerRopa(texto: string): Record<string, string[]> {
  const ropa: Record<string, string[]> = {};
  let emTabelas = false;
  let indTabela = -1;
  let tabela = '';
  let indColunas = -1;
  let indColuna = -1;
  let indBloco = -1; // indentação da chave cujo valor é um bloco de texto; as linhas mais indentadas são texto, não chaves
  for (const bruta of texto.split(/\r?\n/)) {
    const linha = tirarComentario(bruta).replace(/\s+$/, '');
    if (linha.trim() === '') continue;
    const ind = linha.length - linha.trimStart().length;
    if (indBloco >= 0) {
      if (ind > indBloco) continue;
      indBloco = -1;
    }
    const m = /^(["']?)([^"':]+)\1\s*:(.*)$/.exec(linha.trim());
    if (!m) continue;
    const chave = m[2].trim();
    const bloco = ehBloco(m[3]);
    if (bloco) indBloco = ind;
    if (ind === 0) {
      emTabelas = !bloco && chave === 'tabelas';
      indTabela = -1;
      tabela = '';
      indColunas = -1;
      continue;
    }
    if (!emTabelas || bloco) continue; // chave com bloco de texto não abre mapeamento
    if (indTabela < 0) indTabela = ind;
    if (ind === indTabela) {
      tabela = chave;
      ropa[tabela] = [];
      indColunas = -1;
      indColuna = -1;
      continue;
    }
    if (!tabela) continue;
    if (indColunas >= 0 && ind <= indColunas) {
      indColunas = -1;
      indColuna = -1;
    }
    if (indColunas < 0) {
      if (chave === 'colunas') indColunas = ind;
      continue;
    }
    if (indColuna < 0) indColuna = ind;
    if (ind === indColuna && m[3].trim() === '') ropa[tabela].push(chave);
  }
  return ropa;
}

/**
 * A coluna está no ROPA? Aceita o nome da tabela com ou sem o esquema (dos dois lados).
 * "homonimas" = em quantos esquemas expostos existe uma tabela com esse nome: chave sem esquema só vale se for 1.
 */
export function colunaNoRopa(ropa: Record<string, string[]>, tabela: string, coluna: string, homonimas = 1): boolean {
  const partir = (n: string): [string, string] => (n.includes('.') ? [n.slice(0, n.indexOf('.')), n.slice(n.indexOf('.') + 1)] : ['', n]);
  const [esquemaBuscado, nomeBuscado] = partir(tabela);
  return Object.keys(ropa).some((chave) => {
    const [esquema, nome] = partir(chave);
    if (nome !== nomeBuscado || !ropa[chave].includes(coluna)) return false;
    if (esquema === '') return homonimas <= 1;
    return esquemaBuscado === '' || esquema === esquemaBuscado;
  });
}

type ColunaDoCatalogo = { esquema: string; tabela: string; coluna: string; tipoRel: string };

/** Toda coluna de tabela (comum, partição ou estrangeira) dos esquemas expostos precisa estar no ROPA. Lista vazia = tudo certo. */
export function problemasRopa(ropa: Record<string, string[]>, colunas: ColunaDoCatalogo[], esquemasExpostos: string[]): string[] {
  const doRopa = colunas.filter((c) => ['r', 'p', 'f'].includes(c.tipoRel) && esquemasExpostos.includes(c.esquema));
  const esquemasDoNome: Record<string, Set<string>> = {};
  for (const c of doRopa) (esquemasDoNome[c.tabela] ??= new Set<string>()).add(c.esquema);
  const problemas: string[] = [];
  for (const c of doRopa) {
    const homonimas = esquemasDoNome[c.tabela].size;
    if (colunaNoRopa(ropa, `${c.esquema}.${c.tabela}`, c.coluna, homonimas)) continue;
    const dica = homonimas > 1 ? ` Há tabelas "${c.tabela}" em ${homonimas} esquemas expostos: use esquema.tabela no ROPA.` : '';
    problemas.push(`A coluna ${c.esquema}.${c.tabela}.${c.coluna} não está no docs/projeto/ROPA.yaml.${dica}`);
  }
  return problemas;
}
