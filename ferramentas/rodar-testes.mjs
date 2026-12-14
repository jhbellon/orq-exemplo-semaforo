// Executa uma suíte de testes e prova que houve testes reais pelo relatório JSON. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolverComando } from './semaforo.mjs';

/** Extrai { total, passaram, falhas, pulados } de relatórios JSON do Vitest, Jest, Playwright ou formato simples. */
export function lerContagemRelatorio(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const montar = (total, passaram, falhas, pulados) => (
    [total, passaram, falhas, pulados].every((n) => Number.isInteger(n) && n >= 0) && passaram + falhas + pulados === total
      ? { total, passaram, falhas, pulados } : null
  );
  if (typeof obj.numTotalTests === 'number') {
    const falhas = Number(obj.numFailedTests ?? 0);
    const pulados = Number(obj.numPendingTests ?? 0) + Number(obj.numTodoTests ?? 0);
    if (typeof obj.numFailedTests !== 'number') return null; // relatório incompleto
    if (typeof obj.numPassedTests !== 'number') return null; // sem contagem de aprovados: não se infere
    return montar(obj.numTotalTests, obj.numPassedTests, falhas, pulados);
  }
  if (obj.stats && typeof obj.stats === 'object') {
    const exp = Number(obj.stats.expected ?? 0);
    const unexp = Number(obj.stats.unexpected ?? 0);
    const flaky = Number(obj.stats.flaky ?? 0);
    const skipped = Number(obj.stats.skipped ?? 0);
    if ('expected' in obj.stats || 'unexpected' in obj.stats) {
      return montar(exp + unexp + flaky + skipped, exp + flaky, unexp, skipped);
    }
  }
  if (typeof obj.total === 'number') {
    const falhas = Number(obj.falhas ?? 0);
    const pulados = Number(obj.pulados ?? 0);
    if (typeof obj.passaram !== 'number') return null;
    return montar(obj.total, obj.passaram, falhas, pulados);
  }
  if (typeof obj.tests === 'number') {
    const falhas = Number(obj.failures ?? 0);
    const pulados = Number(obj.skipped ?? 0);
    if (typeof obj.passed !== 'number') return null;
    return montar(obj.tests, obj.passed, falhas, pulados);
  }
  return null;
}

/** Separa comando e --relatorio tanto em "-- <cmd> --relatorio <arq>" quanto "--relatorio <arq> -- <cmd>". */
export function analisarArgs(argv) {
  const idxRel = argv.indexOf('--relatorio');
  const relatorio = idxRel >= 0 ? argv[idxRel + 1] : undefined;
  const idxSep = argv.indexOf('--');
  if (!relatorio || idxSep < 0) return { relatorio: null, comando: [] };
  const comando = [];
  for (let i = idxSep + 1; i < argv.length; i++) {
    if (i === idxRel) { i++; continue; }
    comando.push(argv[i]);
  }
  return { relatorio, comando };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { relatorio, comando } = analisarArgs(process.argv.slice(2));
  if (!relatorio || !comando.length) {
    console.error('Uso: node ferramentas/rodar-testes.mjs -- <comando> --relatorio <arquivo.json>');
    process.exitCode = 2;
  } else {
    const arq = path.resolve(relatorio);
    fs.rmSync(arq, { force: true });
    const [prog, ...args] = comando;
    const { bin, args: argsResolvidos } = resolverComando(prog, args);
    const r = spawnSync(bin, argsResolvidos, { encoding: 'utf8', shell: false, maxBuffer: 32 * 1024 * 1024 });
    if (r.error) {
      console.error(`Não consegui rodar os testes: ${r.error.message}`);
      process.exitCode = 2;
    } else if (!fs.existsSync(arq)) {
      console.error(`Relatório de testes ausente: ${relatorio}`);
      process.exitCode = 2;
    } else {
      let contagem = null;
      try { contagem = lerContagemRelatorio(JSON.parse(fs.readFileSync(arq, 'utf8'))); } catch { contagem = null; }
      if (!contagem || contagem.total <= 0) {
        console.error(`Relatório ilegível, sem contagem de aprovados, inconsistente (passaram + falhas + pulados diferente do total) ou com zero testes executados (${relatorio}).`);
        process.exitCode = 2;
      } else if (contagem.falhas > 0 || r.status !== 0) {
        console.log(`${contagem.falhas} teste(s) falharam de ${contagem.total}.`);
        process.exitCode = 1;
      } else if (contagem.pulados > 0) {
        console.log(`${contagem.pulados} teste(s) pulado(s)/pendente(s) de ${contagem.total}.`);
        process.exitCode = 1;
      } else if (contagem.passaram <= 0) {
        console.error(`Nenhum teste passou de ${contagem.total} (${relatorio}).`);
        process.exitCode = 2;
      } else {
        console.log(`Todos os ${contagem.passaram} teste(s) passaram.`);
        process.exitCode = 0;
      }
    }
  }
}
