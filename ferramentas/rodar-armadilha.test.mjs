import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(AQUI, 'rodar-armadilha.mjs');

const git = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=teste', '-c', 'user.email=teste@example.com', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8' });

const PROVAS = [
  { id: 'verificar', titulo: 'Valor do arquivo', comando: ['node', 'verificar.mjs'], seFalhar: 'vermelho', perfil: 'local' },
  { id: 'depois', titulo: 'Depende da anterior', comando: ['node', '-e', 'process.exit(0)'], seFalhar: 'vermelho', perfil: 'local', dependeDe: ['verificar'] },
  { id: 'solta', titulo: 'Prova solta', comando: ['node', '-e', 'process.exit(0)'], seFalhar: 'vermelho', perfil: 'local' },
];
const ESPERADO = {
  armadilhas: {
    '01': { patch: '01-valor-ruim.patch', perfil: 'local', prova: 'verificar', frase: 'valor ruim' },
    '02': { patch: '02-nao-aplica.patch', perfil: 'local', prova: 'verificar', frase: 'valor ruim' },
    '03': { patch: '03-vazio.patch', perfil: 'local', prova: 'verificar', frase: 'valor ruim' },
    '04': { patch: '04-inofensivo.patch', perfil: 'local', prova: 'verificar', frase: 'valor ruim' },
    '05': { patch: '05-inofensivo.patch', perfil: 'local', prova: 'solta', classe: 'silenciosa' },
    '06': { patch: '01-valor-ruim.patch', perfil: 'local', prova: 'verificar', frase: 'outra frase' },
    '07': { patch: '01-valor-ruim.patch', perfil: 'local', prova: 'verificar', frase: 'valor ruim', fraseDetalhe: 'quebrado' },
    '08': { patch: '01-valor-ruim.patch', perfil: 'local', prova: 'verificar', frase: 'valor ruim', fraseDetalhe: 'frase-que-nao-existe' },
  },
};

/** Patch de uma linha: troca o texto de um arquivo. Escrito na mão para não depender do que o git imprime. */
const trocar = (arq, de, para) => `diff --git a/${arq} b/${arq}\n--- a/${arq}\n+++ b/${arq}\n@@ -1 +1 @@\n-${de}\n+${para}\n`;

function criarProjeto() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rod-arm-'));
  const w = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), txt); };
  w('valor.txt', 'ok\n');
  w('outro.txt', 'um\n');
  w('verificar.mjs', "import fs from 'node:fs';\nconst v = fs.readFileSync('valor.txt', 'utf8').trim();\nif (v !== 'ok') { console.log(`valor ruim: ${v}`); process.exit(1); }\n");
  w('semaforo.config.json', JSON.stringify({ provas: PROVAS }));
  for (const f of ['semaforo.mjs', 'painel.mjs']) w(`ferramentas/${f}`, fs.readFileSync(path.join(AQUI, f), 'utf8'));
  w('.gitignore', 'resultados-*.json\n');
  w('.armadilhas/esperado.json', JSON.stringify(ESPERADO));
  w('.armadilhas/01-valor-ruim.patch', trocar('valor.txt', 'ok', 'quebrado'));
  w('.armadilhas/02-nao-aplica.patch', trocar('valor.txt', 'linha que nao existe', 'x'));
  w('.armadilhas/03-vazio.patch', trocar('valor.txt', 'ok', 'ok'));
  w('.armadilhas/04-inofensivo.patch', trocar('outro.txt', 'um', 'dois'));
  w('.armadilhas/05-inofensivo.patch', trocar('outro.txt', 'um', 'dois'));
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

function rodar(dir, ...args) {
  const env = { ...process.env };
  delete env.GITHUB_STEP_SUMMARY;
  return spawnSync(process.execPath, [CLI, ...args], { cwd: os.tmpdir(), encoding: 'utf8', env });
}
const limpo = (dir) => git(dir, 'diff', '--name-only', 'HEAD').stdout.trim() === '' && git(dir, 'ls-files', '--others', '--exclude-standard', '--', '.', ':(exclude).armadilhas').stdout.trim() === '';

test('armadilha pega: aplica, roda o semáforo vermelho sem encerrar, gera o painel e devolve 0', () => {
  const dir = criarProjeto();
  try {
    const r = rodar(dir, '01', '--pasta', dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Armadilha 01/);
    assert.match(r.stdout, /PEGOU/);
    assert.match(r.stdout, /valor ruim: quebrado/);
    assert.equal(fs.readFileSync(path.join(dir, 'valor.txt'), 'utf8').trim(), 'quebrado', 'o patch ficou aplicado');
    assert.match(r.stdout, /Painel/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('frase diferente da esperada: devolve 1 (vermelho pelo motivo errado não conta)', () => {
  const dir = criarProjeto();
  try {
    const r = rodar(dir, '06', '--pasta', dir);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /NÃO PEGOU/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('patch que não aplica: devolve 2 e não mexe em nada', () => {
  const dir = criarProjeto();
  try {
    const r = rodar(dir, '02', '--pasta', dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /não aplica|git apply/i);
    assert.equal(limpo(dir), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('patch que aplica mas não muda nada: devolve 2 (diff vazio)', () => {
  const dir = criarProjeto();
  try {
    const r = rodar(dir, '03', '--pasta', dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /vazio/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('armadilha que o semáforo não pega: devolve 1 e diz NÃO PEGOU', () => {
  const dir = criarProjeto();
  try {
    const r = rodar(dir, '04', '--pasta', dir);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /NÃO PEGOU/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('armadilha silenciosa que não é pega: devolve 0 com "NÃO PEGOU"', () => {
  const dir = criarProjeto();
  try {
    const r = rodar(dir, '05', '--pasta', dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /\(silenciosa\): NÃO PEGOU/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('árvore suja antes de aplicar: devolve 2 e não aplica', () => {
  const dir = criarProjeto();
  try {
    fs.writeFileSync(path.join(dir, 'sujeira.txt'), 'x');
    const r = rodar(dir, '01', '--pasta', dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /limpa|sujeira/i);
    assert.equal(fs.readFileSync(path.join(dir, 'valor.txt'), 'utf8').trim(), 'ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('id desconhecido, esperado ausente ou perfil inválido: devolve 2', () => {
  const dir = criarProjeto();
  try {
    assert.equal(rodar(dir, '99', '--pasta', dir).status, 2);
    assert.equal(rodar(dir, '--pasta', dir).status, 2);
    fs.rmSync(path.join(dir, '.armadilhas', 'esperado.json'));
    assert.equal(rodar(dir, '01', '--pasta', dir).status, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('semáforo que não consegue rodar (configuração quebrada): devolve 2', () => {
  const dir = criarProjeto();
  try {
    fs.writeFileSync(path.join(dir, 'semaforo.config.json'), '{ quebrado');
    git(dir, 'commit', '-qam', 'config quebrada');
    const r = rodar(dir, '01', '--pasta', dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('com GITHUB_STEP_SUMMARY, o texto da conferência vai para o resumo do job', () => {
  const dir = criarProjeto();
  const resumo = path.join(dir, '..', `resumo-${path.basename(dir)}.md`);
  try {
    const r = spawnSync(process.execPath, [CLI, '01', '--pasta', dir], { cwd: os.tmpdir(), encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: resumo } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(fs.readFileSync(resumo, 'utf8'), /Armadilha 01.*PEGOU/s);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(resumo, { force: true }); }
});

test('fraseDetalhe: roda de novo o comando da prova e confere a segunda frase na saída completa (I3, A-R13)', () => {
  const dir = criarProjeto();
  try {
    const r = rodar(dir, '07', '--pasta', dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /PEGOU/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const dir2 = criarProjeto();
  try {
    const r = rodar(dir2, '08', '--pasta', dir2);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /frase-que-nao-existe/);
  } finally { fs.rmSync(dir2, { recursive: true, force: true }); }
});
