// Detalhes dos testes que falharam, lidos dos relatórios JSON (Vitest e Playwright). Só módulos nativos do Node.
// O semáforo guarda só a primeira linha da saída de cada prova, e a prova de testes diz apenas "N teste(s) falharam de M".
// Aqui sai o motivo de verdade (título do teste e mensagem), para a conferência das armadilhas comparar a frase esperada.
import fs from 'node:fs';
import path from 'node:path';

// eslint-disable-next-line no-control-regex
const SEM_COR = /\u001b\[[0-9;]*m/g;
const limpar = (t) => String(t ?? '').replace(SEM_COR, '');

function falhasDoVitest(obj) {
  const partes = [];
  for (const arq of obj.testResults ?? []) {
    const casos = arq.assertionResults ?? [];
    for (const c of casos.filter((x) => x?.status === 'failed')) {
      partes.push(`${c.fullName ?? c.title ?? ''}\n${(c.failureMessages ?? []).join('\n')}`);
    }
    if (arq.status === 'failed' && casos.length === 0 && arq.message) partes.push(`${arq.name ?? ''}\n${arq.message}`);
  }
  return partes;
}

function falhasDoPlaywright(suites) {
  const partes = [];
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
      partes.push(`${spec.title ?? ''}\n${msgs.join('\n')}`);
    }
    partes.push(...falhasDoPlaywright(s.suites));
  }
  return partes;
}

/** Título e mensagem dos testes que falharam num relatório do Vitest ou do Playwright; vazio se não houver falha ou o formato for outro. */
export function textoDasFalhas(relatorio) {
  if (!relatorio || typeof relatorio !== 'object') return '';
  const partes = [...falhasDoVitest(relatorio), ...falhasDoPlaywright(relatorio.suites)];
  return limpar(partes.join('\n\n')).trim();
}

/** Para cada prova cujo comando traz `--relatorio <arquivo>`, o texto das falhas desse arquivo (relativo à raiz). Arquivo ausente ou torto é ignorado. */
export function lerDetalhes({ raiz, provas }) {
  const detalhes = {};
  for (const p of provas ?? []) {
    const cmd = Array.isArray(p.comando) ? p.comando : [];
    const i = cmd.indexOf('--relatorio');
    if (i < 0 || !cmd[i + 1]) continue;
    try {
      const texto = textoDasFalhas(JSON.parse(fs.readFileSync(path.resolve(raiz, cmd[i + 1]), 'utf8')));
      if (texto) detalhes[p.id] = texto;
    } catch {
      // relatório ausente ou ilegível: a conferência segue só com a frase do semáforo
    }
  }
  return detalhes;
}
