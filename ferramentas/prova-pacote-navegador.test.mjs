import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./prova-pacote-navegador.mjs', import.meta.url));

function montar(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ppn-'));
  const grava = (rel, txt) => { const p = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
  try {
    grava('semaforo.config.json', JSON.stringify({ variaveisSecretas: ['SUPABASE_SERVICE_ROLE_KEY', 'ASAAS_API_KEY'], provas: [] }));
    grava('.next/static/chunks/app.js', 'console.log("ok");\n');
    grava('.next/server/app/index.html', '<html><body>Ok</body></html>\n');
    grava('src/app/page.tsx', 'export default function Home() { return <div>Ok</div>; }\n');
    return fn({ dir, grava });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const rodar = (dir, envExtra = {}) => spawnSync(
  process.execPath,
  [CLI, path.join(dir, '.next'), '--config', path.join(dir, 'semaforo.config.json'), '--raiz', dir],
  { encoding: 'utf8', env: { ...process.env, SUPABASE_SERVICE_ROLE_KEY: 'canario-supa-01', ASAAS_API_KEY: 'canario-asaas-01', ...envExtra } }, // filtro:permitido
);

test('prova-pacote-navegador: pacote limpo com canários -> 0', () => montar(({ dir }) => {
  const r = rodar(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
}));

test('prova-pacote-navegador: variável ausente, sem canario- ou pasta .next ausente -> 2', () => montar(({ dir }) => {
  assert.equal(rodar(dir, { SUPABASE_SERVICE_ROLE_KEY: 'valor-sem-prefixo' }).status, 2);
  assert.equal(rodar(dir, { ASAAS_API_KEY: '' }).status, 2);
  fs.rmSync(path.join(dir, '.next'), { recursive: true, force: true });
  assert.equal(rodar(dir).status, 2);
}));

test('prova-pacote-navegador: canário vazado em .html, .rsc ou .next/static -> 1', () => montar(({ dir, grava }) => {
  grava('.next/server/app/page.html', '<div>canario-supa-01</div>');
  let r = rodar(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /Canário.*SUPABASE_SERVICE_ROLE_KEY/);
  fs.rmSync(path.join(dir, '.next', 'server', 'app', 'page.html'));
  grava('.next/server/app/page.rsc', '0:["canario-asaas-01"]');
  r = rodar(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /Canário.*ASAAS_API_KEY/);
}));

test('prova-pacote-navegador: "use client" citando variável secreta ou NEXT_PUBLIC_*SECRET* -> 1', () => montar(({ dir, grava }) => {
  grava('app/Cliente.tsx', '"use client";\nconst x = process.env.SUPABASE_SERVICE_ROLE_KEY;\n');
  let r = rodar(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /use client.*SUPABASE_SERVICE_ROLE_KEY/);
  grava('app/Cliente.tsx', "'use client';\nconst x = process.env.NEXT_PUBLIC_APP_SECRET;\n");
  r = rodar(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /NEXT_PUBLIC_APP_SECRET/);
}));
