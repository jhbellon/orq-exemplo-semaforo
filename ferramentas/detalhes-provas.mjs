// Detalhes dos testes que falharam, lidos dos relatórios JSON (Vitest e Playwright). Só módulos nativos do Node.
// O semáforo guarda só a primeira linha da saída de cada prova, e a prova de testes diz apenas "N teste(s) falharam de M".
// Aqui sai o motivo de verdade (título do teste e mensagem), para a conferência das armadilhas comparar a frase esperada.
import fs from 'node:fs';
import path from 'node:path';

// eslint-disable-next-line no-control-regex
const SEM_COR = /\u001b\[[0-9;]*m/g;
const limpar = (t) => String(t ?? '').replace(SEM_COR, '');

// Cada falha é { titulo, mensagem }: a conferência precisa distinguir a frase no título da frase na mensagem.
function falhasDoVitest(obj) {
  const falhas = [];
  for (const arq of obj.testResults ?? []) {
    const casos = arq.assertionResults ?? [];
    for (const c of casos.filter((x) => x?.status === 'failed')) {
      falhas.push({ titulo: String(c.fullName ?? c.title ?? ''), mensagem: (c.failureMessages ?? []).join('\n') });
    }
    if (arq.status === 'failed' && casos.length === 0 && arq.message) falhas.push({ titulo: String(arq.name ?? ''), mensagem: String(arq.message) });
  }
  return falhas;
}

function falhasDoPlaywright(suites) {
  const falhas = [];
  for (const s of suites ?? []) {
    for (const spec of s.specs ?? []) {
      if (spec?.ok !== false) continue;
      const msgs = [];
      for (const t of spec.tests ?? []) {
        for (const r of t.results ?? []) {
          if (r?.error?.message) msgs.push(r.error.message);
          for (const e of r?.errors ?? []) if (e?.message) msgs.push(e.message);
        }
      }
      falhas.push({ titulo: String(spec.title ?? ''), mensagem: msgs.join('\n') });
    }
    falhas.push(...falhasDoPlaywright(s.suites));
  }
  return falhas;
}

/** Falhas de um relatório do Vitest ou do Playwright, cada uma como { titulo, mensagem } (sem cores do terminal); vazio se não houver falha ou o formato for outro. */
export function falhasDosTestes(relatorio) {
  if (!relatorio || typeof relatorio !== 'object') return [];
  return [...falhasDoVitest(relatorio), ...falhasDoPlaywright(relatorio.suites)]
    .map((f) => ({ titulo: limpar(f.titulo).trim(), mensagem: limpar(f.mensagem).trim() }));
}

/** Título e mensagem dos testes que falharam num relatório do Vitest ou do Playwright, juntos num texto; vazio se não houver falha ou o formato for outro. */
export function textoDasFalhas(relatorio) {
  return falhasDosTestes(relatorio).map((f) => `${f.titulo}\n${f.mensagem}`).join('\n\n').trim();
}

/** Para cada prova cujo comando traz `--relatorio <arquivo>`, o que `ler` tira desse arquivo (relativo à raiz). Arquivo ausente ou torto é ignorado. */
function porRelatorio({ raiz, provas }, ler) {
  const saida = {};
  for (const p of provas ?? []) {
    const cmd = Array.isArray(p.comando) ? p.comando : [];
    const i = cmd.indexOf('--relatorio');
    if (i < 0 || !cmd[i + 1]) continue;
    try {
      const valor = ler(JSON.parse(fs.readFileSync(path.resolve(raiz, cmd[i + 1]), 'utf8')));
      if (valor.length > 0) saida[p.id] = valor;
    } catch {
      // relatório ausente ou ilegível: a conferência segue só com a frase do semáforo
    }
  }
  return saida;
}

/**
 * Separa a saída do ESLint (formato stylish) em blocos por arquivo: a linha sem recuo é o caminho; as linhas com recuo são os achados dele.
 * Cada bloco é { arquivo, texto }, e `texto` só traz os achados daquele arquivo.
 */
export function blocosDaSaidaEslint(saida) {
  const blocos = [];
  let atual = null;
  for (const linha of limpar(saida).split(/\r?\n/)) {
    if (linha.trim() === '') continue;
    if (/^\s/.test(linha)) { if (atual) atual.texto += `${linha}\n`; continue; }
    atual = { arquivo: linha.trim().replace(/\\/g, '/'), texto: '' };
    blocos.push(atual);
  }
  return blocos;
}

/** Por prova, o texto das falhas (título e mensagem juntos). */
export function lerDetalhes({ raiz, provas }) {
  return porRelatorio({ raiz, provas }, textoDasFalhas);
}

/** Por prova, as falhas separadas em { titulo, mensagem }. */
export function lerFalhas({ raiz, provas }) {
  return porRelatorio({ raiz, provas }, falhasDosTestes);
}
