import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliarAcao } from './regras-bloqueio.mjs';

const arq = (ferramenta, entrada) => ({ ferramenta, entrada });

// M6 do lote 4: ferramenta de arquivo exige campo de caminho de ARQUIVO; campo de pasta não vale.
for (const ferramenta of ['Read', 'Edit', 'Write', 'read_file', 'write_file', 'view_file', 'delete_file']) {
  test(`${ferramenta} só com campo de pasta (Directory) é negada`, () => {
    assert.equal(avaliarAcao(arq(ferramenta, { Directory: 'x' })).decisao, 'negar');
    assert.equal(avaliarAcao(arq(ferramenta, { DirectoryPath: 'x', SearchPath: 'y' })).decisao, 'negar');
  });
}

test('Read com file_path continua liberada para arquivo comum', () => {
  assert.equal(avaliarAcao(arq('Read', { file_path: 'README.md' })).decisao, 'permitir');
  assert.equal(avaliarAcao(arq('view_file', { AbsolutePath: 'README.md' })).decisao, 'permitir');
});

test('Grep e Glob sem caminho continuam valendo a raiz; com pasta também', () => {
  assert.notEqual(avaliarAcao(arq('Grep', { pattern: 'x', glob: '*.md' })).decisao, 'negar');
  assert.equal(avaliarAcao(arq('Glob', { pattern: '*.md' })).decisao, 'permitir');
  assert.equal(avaliarAcao(arq('Glob', { pattern: '*.md', Directory: 'x' })).decisao, 'permitir');
});
