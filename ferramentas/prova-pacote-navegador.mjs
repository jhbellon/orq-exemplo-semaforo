// Prova do semáforo: canários secretos fora do pacote do navegador (.next) e de arquivos "use client". Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PASTAS_PULADAS = new Set(['.git', 'node_modules', '_backup_skills_originais', '.next', '.vercel', 'dist', 'coverage']);
const EXT_CODIGO = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const RE_USE_CLIENT = /(?:^|\r?\n)\s*['"]use client['"]\s*;?/;
// NEXT_PUBLIC_* com cara de segredo: SERVICE, SECRET, KEY, TOKEN ou PASSWORD só como palavra inteira (separada por "_"). Chaves feitas para ser públicas (anon/publishable) ficam de fora.
const RE_PUBLIC_SECRETO = /(?<![A-Za-z0-9_])NEXT_PUBLIC_(?:[A-Z0-9]+_)*(?:SERVICE|SECRET|KEY|TOKEN|PASSWORD)(?:_[A-Z0-9]+)*(?![A-Za-z0-9_])/g;
const RE_PUBLIC_PERMITIDA = /_(?:ANON|PUBLISHABLE)_KEY$/;

function listarArquivos(dir, filtro) {
  const saida = [];
  if (!fs.existsSync(dir)) return saida;
  const andar = (d, rel = '') => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (!filtro.pularDir?.(e.name)) andar(full, r); }
      else if (e.isFile() && (!filtro.aceitarArq || filtro.aceitarArq(r))) saida.push({ rel: r, full });
    }
  };
  andar(dir);
  return saida;
}

/** Confere canários em .next/static, .next/server/app (*.html/*.rsc) e menções em arquivos "use client". */
export function verificarPacoteNavegador({ pastaNext, raiz, variaveisSecretas, env = process.env }) {
  if (!fs.existsSync(pastaNext) || !fs.statSync(pastaNext).isDirectory()) {
    return { codigo: 2, problemas: [`Pasta de build ausente: ${pastaNext}`] };
  }
  if (!Array.isArray(variaveisSecretas) || !variaveisSecretas.length) {
    return { codigo: 2, problemas: ['Lista variaveisSecretas vazia em semaforo.config.json.'] };
  }
  const canarios = [];
  for (const nome of variaveisSecretas) {
    const val = env[nome];
    if (!val || !String(val).startsWith('canario-')) {
      return { codigo: 2, problemas: [`Variável secreta ${nome} ausente ou sem prefixo "canario-" no ambiente de build.`] };
    }
    canarios.push({ nome, val: String(val) });
  }

  const problemas = [];
  const alvosBuild = [
    ...listarArquivos(path.join(pastaNext, 'static'), {}),
    ...listarArquivos(path.join(pastaNext, 'server', 'app'), { aceitarArq: (r) => /\.(?:html|rsc)$/i.test(r) }),
  ];
  if (alvosBuild.length === 0) {
    return { codigo: 2, problemas: [`Não consegui rodar: nenhum arquivo de build encontrado em ${path.join(pastaNext, 'static')} nem em ${path.join(pastaNext, 'server', 'app')} (*.html, *.rsc).`] };
  }
  for (const a of alvosBuild) {
    const texto = fs.readFileSync(a.full, 'utf8');
    for (const c of canarios) {
      if (texto.includes(c.val)) problemas.push(`Canário de ${c.nome} vazou no pacote do navegador: ${a.rel}`);
    }
  }

  const codigo = listarArquivos(raiz, { pularDir: (n) => PASTAS_PULADAS.has(n), aceitarArq: (r) => EXT_CODIGO.has(path.extname(r).toLowerCase()) });
  for (const a of codigo) {
    const texto = fs.readFileSync(a.full, 'utf8');
    if (!RE_USE_CLIENT.test(texto)) continue;
    for (const nome of variaveisSecretas) {
      if (new RegExp(`(?<![A-Za-z0-9_])${nome}(?![A-Za-z0-9_])`).test(texto)) {
        problemas.push(`Arquivo "use client" cita variável secreta (${nome}): ${a.rel}`);
      }
    }
    const proibidas = new Set((texto.match(RE_PUBLIC_SECRETO) ?? []).filter((n) => !RE_PUBLIC_PERMITIDA.test(n)));
    for (const nome of variaveisSecretas) {
      if (new RegExp(`(?<![A-Za-z0-9_])NEXT_PUBLIC_${nome}(?![A-Za-z0-9_])`).test(texto)) proibidas.add(`NEXT_PUBLIC_${nome}`);
    }
    for (const n of proibidas) problemas.push(`Arquivo "use client" cita variável pública proibida (${n}): ${a.rel}`);
  }
  return { codigo: problemas.length ? 1 : 0, problemas };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pega = (flag) => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : undefined; };
  const pastaNext = path.resolve(process.argv[2] ?? '.next');
  const raiz = path.resolve(pega('--raiz') ?? '.');
  const arqConfig = path.resolve(pega('--config') ?? path.join(raiz, 'semaforo.config.json'));
  try {
    const cfg = JSON.parse(fs.readFileSync(arqConfig, 'utf8'));
    const r = verificarPacoteNavegador({ pastaNext, raiz, variaveisSecretas: cfg.variaveisSecretas });
    if (r.problemas.length) for (const p of r.problemas) console.log(p);
    else console.log('Nenhum canário ou segredo encontrado no pacote do navegador.');
    process.exitCode = r.codigo;
  } catch (e) {
    console.error(`Não consegui conferir o pacote do navegador: ${e.message}`);
    process.exitCode = 2;
  }
}
