// Comando fixo do passo de painel no CI do GitHub Actions. Só módulos nativos do Node.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gravarPainel } from './painel.mjs';
import { combinarResultadosCi, lerConfigSemaforo, lerResultadoCi } from './painel-ci-provas.mjs';

const RE_SHA_40 = /^[0-9a-f]{40}$/i;

/** Executa a validação e montagem do painel no CI. Devolve 0 (sucesso), 1 (falha do CI) ou 2 (uso inválido). */
export function executarPainelCi({ argv = [], env = process.env, cwd = process.cwd() } = {}) {
  if (argv.length > 0) {
    console.error('Este script não aceita argumentos. Uso: node ferramentas/painel-ci.mjs');
    return 2;
  }

  const resSemaforo = env.RES_SEMAFORO ?? '';
  const resBanco = env.RES_BANCO ?? '';
  const commit = env.GITHUB_SHA ?? '';

  if (!RE_SHA_40.test(commit)) {
    console.error(`Variável GITHUB_SHA ausente ou inválida (precisa ter 40 caracteres hexadecimais; veio "${commit}").`);
    return 1;
  }

  let resultados;
  try {
    const provas = lerConfigSemaforo(cwd);
    const app = lerResultadoCi(cwd, 'resultados-app.json', { perfilEsperado: 'ci-app', commitEsperado: commit });
    const banco = lerResultadoCi(cwd, 'resultados-banco.json', { perfilEsperado: 'ci-banco', commitEsperado: commit });
    resultados = combinarResultadosCi(provas, { app, banco });
  } catch (e) {
    console.error(`Não consegui validar os resultados do CI: ${e.message}`);
    return 1;
  }

  const motivos = [];
  if (resSemaforo !== 'success') motivos.push(`o job "semaforo" terminou como "${resSemaforo || 'vazio'}" em vez de "success"`);
  if (resBanco !== 'success') motivos.push(`o job "banco" terminou como "${resBanco || 'vazio'}" em vez de "success"`);

  let codigoPainel;
  try {
    codigoPainel = gravarPainel({
      resultados,
      commit,
      noCi: true,
      // Job que não deu success: o painel gravado já sai vermelho, com o motivo na frase.
      avisoExtra: motivos.length > 0 ? `${motivos.join('; ')}.` : undefined,
      dirSaida: path.join(cwd, 'docs', 'projeto'),
      resumoGithub: env.GITHUB_STEP_SUMMARY,
      pastaConfig: cwd,
    });
  } catch (e) {
    console.error(`Não consegui montar o painel do CI: ${e.message}`);
    return 1;
  }

  if (codigoPainel !== 0) motivos.unshift('o painel deu vermelho');

  if (motivos.length > 0) {
    console.error(`CI reprovado: ${motivos.join('; ')}.`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = executarPainelCi({ argv: process.argv.slice(2), env: process.env, cwd: process.cwd() });
}
