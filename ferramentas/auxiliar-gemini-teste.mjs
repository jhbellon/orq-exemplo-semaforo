// Ajudas dos testes do chamar-gemini (agy falso, origem temporária, casa falsa). Não é teste.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chamarGemini } from './chamar-gemini.mjs';

export const MODELO = 'gemini-4-hydrogen-low';
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
export const ev = (o) => JSON.stringify(o);
export const init = (model, modo = 'request-review') => ev({ event: 'init', init: { cwd: 'x', permission_mode: modo, ...(model ? { model } : {}) } });
export const final = (response = 'resposta do gemini', status = 'SUCCESS') => ev({ event: 'result', result: { status, response } });

/** Origem temporária: repositório Git com .env (canário) e README. */
export function montar() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-teste-'));
  const origem = path.join(base, 'origem');
  fs.mkdirSync(origem);
  git(origem, 'init', '-q');
  git(origem, 'config', 'user.name', 'Teste');
  git(origem, 'config', 'user.email', 'teste@example.com');
  fs.writeFileSync(path.join(origem, '.env'), 'CANARIO=canario-teste-0001\n');
  fs.writeFileSync(path.join(origem, 'README.md'), '# Projeto de teste\n');
  git(origem, 'add', '-A');
  git(origem, 'commit', '-q', '-m', 'inicio');
  const casa = path.join(base, 'casa');
  fs.mkdirSync(casa);
  const pedido = path.join(base, 'pedido.txt');
  fs.writeFileSync(pedido, 'Liste os arquivos desta pasta.\n');
  let n = 0;
  /** Cria um agy falso: imprime as linhas, escreve o stderr, roda o efeito e sai com o código. */
  const falso = ({ linhas = [init(MODELO), final()], stderr = '', codigo = 0, efeito = '' } = {}) => {
    const arq = path.join(base, `falso-${n++}.mjs`);
    fs.writeFileSync(arq, `import fs from 'node:fs';\nimport path from 'node:path';\nglobalThis.args = process.argv.slice(2);\n${efeito}\n`
      + `for (const l of ${JSON.stringify(linhas)}) console.log(l);\nprocess.stderr.write(${JSON.stringify(stderr)});\nprocess.exit(${codigo});\n`);
    return { programa: process.execPath, argsIniciais: [arq] };
  };
  // As cópias vão para uma pasta de teste (nunca a pasta real das cópias) e a raiz protegida é falsa.
  const pastaCopias = path.join(base, 'copias');
  const raizProtegida = '/raiz-falsa-do-teste';
  const chamar = (executavel, extra = {}) => chamarGemini({ raiz: origem, modelo: MODELO, pedido, minutos: 2, executavel, casa, pastaCopias, raizProtegida, ...extra });
  return { base, origem, casa, pedido, pastaCopias, raizProtegida, falso, chamar, limpar: () => fs.rmSync(base, { recursive: true, force: true }) };
}

export async function com(fn) {
  const t = montar();
  const antes = { a: process.env.GEMINI_API_KEY, b: process.env.GOOGLE_API_KEY, o: process.env.ORIGEM_TESTE };
  delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_API_KEY;
  process.env.ORIGEM_TESTE = t.origem;
  const relatorios = [];
  try { await fn(t, relatorios); } finally {
    for (const [k, v] of [['GEMINI_API_KEY', antes.a], ['GOOGLE_API_KEY', antes.b], ['ORIGEM_TESTE', antes.o]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    for (const r of relatorios) fs.rmSync(r, { force: true });
    t.limpar();
  }
}

