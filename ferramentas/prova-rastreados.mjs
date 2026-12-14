// Prova do semáforo: nenhum arquivo de segredo pode estar rastreado no Git. Só módulos nativos do Node.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ehCaminhoSegredo } from './caminho-segredo.mjs';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const raiz = path.resolve(process.argv[2] ?? '.');
  try {
    const saida = execFileSync('git', ['ls-files', '-z'], { cwd: raiz, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    const proibidos = saida.split('\0').filter(Boolean).filter((rel) => ehCaminhoSegredo(rel, { raiz }));
    if (proibidos.length) {
      for (const p of proibidos) console.log(`Arquivo de segredo rastreado no Git: ${p}`);
      process.exitCode = 1;
    } else {
      console.log('Nenhum arquivo de segredo rastreado no Git.');
      process.exitCode = 0;
    }
  } catch (e) {
    console.error(`Não consegui listar arquivos do Git: ${String(e.message).split('\n')[0]}`);
    process.exitCode = 2;
  }
}
