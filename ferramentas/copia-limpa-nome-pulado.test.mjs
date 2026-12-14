import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { copiarLimpo } from './copia-limpa.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });

// M7 do lote 4: um ARQUIVO com nome de pasta pulada (dist, coverage) também fica de fora, porque o filtro o ignoraria pelo nome.
function repo(arquivos) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-nome-'));
  const origem = path.join(base, 'origem');
  fs.mkdirSync(origem);
  git(origem, 'init', '-q');
  git(origem, 'config', 'user.name', 'Teste');
  git(origem, 'config', 'user.email', 'teste@example.com');
  for (const [nome, texto] of Object.entries(arquivos)) {
    const alvo = path.join(origem, nome);
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    fs.writeFileSync(alvo, texto);
  }
  git(origem, 'add', '-A');
  git(origem, 'commit', '-q', '-m', 'inicio');
  return { base, origem, destino: path.join(base, 'copia') };
}

test('arquivo chamado dist ou coverage (mesmo grande) não é copiado e entra em pulados', () => {
  const grande = 'x'.repeat(3 * 1024 * 1024);
  const r = repo({ dist: grande, 'pasta/coverage': 'dados\n', 'ok.txt': 'oi\n' });
  try {
    const res = copiarLimpo(r.origem, r.destino);
    assert.ok(!fs.existsSync(path.join(r.destino, 'dist')));
    assert.ok(!fs.existsSync(path.join(r.destino, 'pasta', 'coverage')));
    assert.ok(fs.existsSync(path.join(r.destino, 'ok.txt')));
    assert.ok(res.pulados.includes('dist'), res.pulados.join(','));
    assert.ok(res.pulados.includes('pasta/coverage'), res.pulados.join(','));
    assert.equal(res.copiados, 1);
  } finally { fs.rmSync(r.base, { recursive: true, force: true }); }
});

test('arquivos com nome parecido (dist.txt, mydist) continuam sendo copiados', () => {
  const r = repo({ 'dist.txt': 'a\n', mydist: 'b\n' });
  try {
    const res = copiarLimpo(r.origem, r.destino);
    assert.equal(res.copiados, 2);
    assert.deepEqual(res.pulados, []);
  } finally { fs.rmSync(r.base, { recursive: true, force: true }); }
});
