// Prova do semáforo: nenhum arquivo de código pode passar de 300 linhas. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LIMITE = 300;
const PASTAS_PULADAS = new Set(['.git', 'node_modules', '_backup_skills_originais', '.next', '.vercel', 'dist', 'coverage']);
const EXT_CODIGO = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.mts', '.cts', '.css', '.scss', '.sql', '.sh', '.ps1']);

/** Percorre a raiz (pulando pastas geradas) e lista arquivos de código com mais de 300 linhas. */
export function verificarTamanho(raiz) {
  const grandes = [];
  const andar = (dir, rel = '') => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!PASTAS_PULADAS.has(e.name)) andar(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name);
        continue;
      }
      if (!e.isFile() || !EXT_CODIGO.has(path.extname(e.name).toLowerCase())) continue;
      const full = path.join(dir, e.name);
      const texto = fs.readFileSync(full, 'utf8');
      const linhas = texto === '' ? 0 : texto.split(/\r?\n/).length;
      if (linhas > LIMITE) grandes.push({ caminho: rel ? `${rel}/${e.name}` : e.name, linhas });
    }
  };
  andar(path.resolve(raiz));
  return grandes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const raiz = process.argv[2] ?? '.';
  try {
    if (!fs.existsSync(raiz) || !fs.statSync(raiz).isDirectory()) {
      console.error(`Pasta não encontrada: ${raiz}`);
      process.exitCode = 2;
    } else {
      const grandes = verificarTamanho(raiz);
      if (grandes.length) {
        for (const g of grandes) console.log(`Acima de ${LIMITE} linhas: ${g.caminho} (${g.linhas} linhas)`);
        process.exitCode = 1;
      } else {
        console.log(`Todos os arquivos de código têm até ${LIMITE} linhas.`);
        process.exitCode = 0;
      }
    }
  } catch (e) {
    console.error(`Não consegui verificar o tamanho dos arquivos: ${e.message}`);
    process.exitCode = 2;
  }
}
