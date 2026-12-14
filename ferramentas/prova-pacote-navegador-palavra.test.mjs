import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verificarPacoteNavegador } from './prova-pacote-navegador.mjs';

// M2 do lote 4: KEY, TOKEN, PASSWORD, SECRET (e SERVICE) só valem como palavra inteira do nome (separada por "_").
function projeto(nomes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppn-m2-'));
  const grava = (rel, txt) => { const p = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
  grava('.next/static/chunks/app.js', 'console.log("ok");\n');
  grava('app/Cliente.tsx', `'use client';\n${nomes.map((n, i) => `const v${i} = process.env.${n};`).join('\n')}\n`);
  return { dir, grava };
}
const conferir = (nomes) => {
  const { dir } = projeto(nomes);
  try {
    return verificarPacoteNavegador({
      pastaNext: path.join(dir, '.next'), raiz: dir, variaveisSecretas: ['SUPABASE_SERVICE_ROLE_KEY'],
      env: { SUPABASE_SERVICE_ROLE_KEY: 'canario-supa-01' },
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

for (const nome of ['NEXT_PUBLIC_KEYBOARD_LAYOUT', 'NEXT_PUBLIC_MONKEYS', 'NEXT_PUBLIC_TOKENIZER_MODE', 'NEXT_PUBLIC_SECRETARIA_URL', 'NEXT_PUBLIC_PASSWORDLESS']) {
  test(`M2: ${nome} (palavra parecida, não é segredo) passa`, () => {
    const r = conferir([nome]);
    assert.equal(r.codigo, 0, r.problemas.join('\n'));
  });
}

for (const nome of ['NEXT_PUBLIC_API_KEY', 'NEXT_PUBLIC_ASAAS_API_KEY', 'NEXT_PUBLIC_WEBHOOK_TOKEN', 'NEXT_PUBLIC_DB_PASSWORD',
  'NEXT_PUBLIC_APP_SECRET', 'NEXT_PUBLIC_KEY', 'NEXT_PUBLIC_SECRET_VALUE', 'NEXT_PUBLIC_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY']) {
  test(`M2: ${nome} (palavra inteira de segredo) reprova`, () => {
    const r = conferir([nome]);
    assert.equal(r.codigo, 1, nome);
    assert.ok(r.problemas.some((p) => p.includes(nome)), r.problemas.join('\n'));
  });
}

test('M2: chaves feitas para ser públicas seguem liberadas e NEXT_PUBLIC_<variável secreta> segue reprovando', () => {
  assert.equal(conferir(['NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']).codigo, 0);
  const r = conferir(['NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY']);
  assert.equal(r.codigo, 1);
});
