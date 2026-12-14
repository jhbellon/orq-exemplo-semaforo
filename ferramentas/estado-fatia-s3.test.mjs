import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cab = (campos = {}) => {
  const v = { id: '01', estado: 'ORDEM', critica: 'nao', temas: '', correcoesAntes: '0', emergenciaUsada: 'nao',
    correcoesDepois: '0', amarelos: '0', degradadaAutorizada: 'nao', ...campos };
  return `---\n${Object.entries(v).map(([k, x]) => `${k}: ${x}`).join('\n')}\n---\n\n## Histórico\n`;
};

test('S3: fatia não crítica exige todas as provas locais da config em resultados (verde, ou amarelo só com seFalhar amarelo)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatia-s3-'));
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' }).trim();
    git('init', '-q'); git('config', 'user.name', 't'); git('config', 'user.email', 't@example.com');
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), JSON.stringify({
      provas: [
        { id: 'segredos', titulo: 'Segredos', comando: ['echo'], seFalhar: 'vermelho', perfil: 'local' },
        { id: 'duplicacao', titulo: 'Duplicação', comando: ['echo'], seFalhar: 'amarelo', perfil: 'local' },
        { id: 'isolamento', titulo: 'Isolamento', comando: ['echo'], seFalhar: 'vermelho', perfil: 'ci-banco' },
      ],
    }));
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    const head = git('rev-parse', 'HEAD');
    const arq = path.join(dir, 'F.md');
    const painel = path.join(dir, 'PAINEL.json');
    const rodar = () => spawnSync(process.execPath, [fileURLToPath(new URL('./estado-fatia.mjs', import.meta.url)), arq, 'verde', painel], { encoding: 'utf8', cwd: dir });
    const tentar = (obj) => {
      fs.writeFileSync(arq, cab({ estado: 'SEMAFORO', critica: 'nao' }));
      fs.writeFileSync(painel, JSON.stringify({ commit: head, ...obj }));
      return rodar();
    };
    // painel vazio -> recusado, com a lista do que falta
    const r = tentar({ geral: 'verde-parcial', resultados: [] });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /segredos/);
    assert.match(r.stderr, /duplicacao/);
    assert.doesNotMatch(r.stderr, /isolamento/);
    // sem o campo resultados -> recusado
    assert.equal(tentar({ geral: 'verde-parcial' }).status, 1);
    // falta uma
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }] }).status, 1);
    // prova vermelha dentro de painel que diz verde-parcial
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'vermelho' }, { id: 'duplicacao', cor: 'verde' }] }).status, 1);
    // amarelo em prova que NÃO tem seFalhar amarelo -> recusado
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'amarelo' }, { id: 'duplicacao', cor: 'verde' }] }).status, 1);
    // pendente local -> recusado
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'duplicacao', cor: 'pendente' }] }).status, 1);
    // locais verdes, ci-banco ausente -> aceito
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'duplicacao', cor: 'verde' }] }).status, 0);
    // amarelo em prova com seFalhar amarelo -> aceito
    assert.equal(tentar({ geral: 'verde-parcial', resultados: [{ id: 'segredos', cor: 'verde' }, { id: 'duplicacao', cor: 'amarelo' }] }).status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
