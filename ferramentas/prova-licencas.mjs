// Prova do semáforo: licenças proibidas (GPL/AGPL/LGPL/SSPL), licença ausente ou registro fora do npmjs. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REGISTRO_OFICIAL = 'https://registry.npmjs.org/';
const LICENCA_PROIBIDA = /\b(?:A?GPL|LGPL|SSPL)(?:\s*v?\d|[-.\d+]|$)/i;

// Exceção do dono (14/12/2026): os binários opcionais `@img/sharp-*` que o Next puxa sozinho vêm com a
// libvips em LGPL-3.0. Só o LGPL-3.0 deles é aceito, e só no primeiro nível de `node_modules`; o resto segue proibido.
const PACOTE_SHARP = /^node_modules\/@img\/sharp-[a-z0-9-]+$/;
const LGPL3 = /\bLGPL-3\.0(?:-or-later|-only)?\b/gi;
function semExcecaoSharp(nome, lic) {
  return PACOTE_SHARP.test(nome) ? lic.replace(LGPL3, 'permitida') : lic;
}

/** Confere todos os pacotes de um package-lock.json (v2/v3). */
export function verificarLicencas(lockObj) {
  if (!lockObj || typeof lockObj !== 'object' || !lockObj.packages || typeof lockObj.packages !== 'object') {
    throw new Error('package-lock.json sem o campo "packages".');
  }
  const problemas = [];
  for (const [nome, pkg] of Object.entries(lockObj.packages)) {
    if (nome === '' || !pkg || typeof pkg !== 'object' || pkg.link) continue;
    const lic = typeof pkg.license === 'string' ? pkg.license.trim() : '';
    if (!lic) problemas.push(`${nome}: licença ausente — confira à mão.`);
    else if (LICENCA_PROIBIDA.test(semExcecaoSharp(nome, lic))) problemas.push(`${nome}: licença proibida (${lic}).`);
    if (typeof pkg.resolved === 'string' && !pkg.resolved.startsWith(REGISTRO_OFICIAL)) {
      problemas.push(`${nome}: pacote resolvido fora do registro oficial (${pkg.resolved}).`);
    }
  }
  return problemas;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arq = process.argv[2] ?? 'package-lock.json';
  try {
    const obj = JSON.parse(fs.readFileSync(path.resolve(arq), 'utf8'));
    const problemas = verificarLicencas(obj);
    if (problemas.length) {
      for (const p of problemas) console.log(p);
      process.exitCode = 1;
    } else {
      console.log('Licenças e registro oficial conferidos.');
      process.exitCode = 0;
    }
  } catch (e) {
    console.error(`Não consegui ler ${arq}: ${e.message}`);
    process.exitCode = 2;
  }
}
