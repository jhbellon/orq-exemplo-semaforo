import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { aplicarApagar, coletarMudancas, conferirMudancas, fotografarGit } from './mudancas-gemini.mjs';

const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe', encoding: 'utf8' });
const grava = (base, rel, txt) => { const p = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };

function copia(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-'));
  try {
    git(base, 'init', '-q');
    grava(base, 'README.md', '# t\n'); grava(base, 'src/app.js', 'a\n'); grava(base, 'tests/app.test.js', 't\n'); grava(base, 'orquestrador.json', '{}');
    git(base, 'add', '-A');
    git(base, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'i');
    return fn(base);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}

test('aplicarApagar: sem APAGAR.txt nada acontece', () => copia((c) => {
  assert.deepEqual(aplicarApagar(c), { apagados: [], problemas: [] });
}));
test('aplicarApagar: apaga os caminhos listados, ignora linha vazia e arquivo que não existe', () => copia((c) => {
  grava(c, 'APAGAR.txt', 'README.md\n\n  \nsrc/nao-existe.js\r\n');
  const r = aplicarApagar(c);
  assert.deepEqual(r.problemas, []);
  assert.deepEqual(r.apagados, ['README.md']);
  assert.ok(!fs.existsSync(path.join(c, 'README.md')));
}));
test('aplicarApagar: absoluto, .., segredo e .git viram problema e nada é apagado', () => copia((c) => {
  for (const linha of ['../x', 'src/../../x', path.resolve(c, 'README.md'), '/etc/x', 'C:\\x', '.env', 'src/.env.local', '.git/config', 'a/.git/b']) {
    grava(c, 'APAGAR.txt', `README.md\n${linha}\n`);
    const r = aplicarApagar(c);
    assert.equal(r.problemas.length, 1, linha);
    assert.ok(fs.existsSync(path.join(c, 'README.md')), linha);
  }
}));
test('coletarMudancas: criado, alterado e apagado, com patch; arquivos do pedido ficam de fora', () => copia((c) => {
  grava(c, 'src/novo.js', 'novo\n'); grava(c, 'src/app.js', 'b\n'); fs.rmSync(path.join(c, 'README.md'));
  grava(c, 'PEDIDO-GEMINI.txt', 'x'); grava(c, 'LISTA-DE-ARQUIVOS.txt', 'x'); grava(c, 'APAGAR.txt', 'x'); grava(c, 'node_modules/p/i.js', 'x');
  const r = coletarMudancas(c);
  const ord = [...r.arquivos].sort((a, b) => a.caminho.localeCompare(b.caminho));
  assert.deepEqual(ord, [{ caminho: 'README.md', tipo: 'apagado' }, { caminho: 'src/app.js', tipo: 'alterado' }, { caminho: 'src/novo.js', tipo: 'criado' }]);
  assert.match(r.patch, /src\/novo\.js/);
  assert.match(r.patch, /\+novo/);
  assert.ok(!/PEDIDO-GEMINI|APAGAR\.txt|node_modules/.test(r.patch));
}));
test('coletarMudancas: o patch aplica num clone do commit inicial', () => copia((c) => {
  grava(c, 'src/novo.js', 'novo\n'); grava(c, 'src/app.js', 'b\n');
  const r = coletarMudancas(c);
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-clone-'));
  try {
    git(clone, 'init', '-q'); git(clone, 'fetch', '-q', c, 'HEAD'); git(clone, 'checkout', '-q', 'FETCH_HEAD');
    const p = path.join(clone, 'x.patch'); fs.writeFileSync(p, r.patchBytes);
    git(clone, 'apply', '--check', p);
  } finally { fs.rmSync(clone, { recursive: true, force: true }); }
}));
test('coletarMudancas: com base, o que foi salvo (commit) dentro da cópia continua no pacote', () => copia((c) => {
  const base = git(c, 'rev-parse', 'HEAD').trim();
  grava(c, 'tests/app.test.js', 'afrouxado\n');
  git(c, 'add', '-A'); git(c, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'escondido');
  grava(c, 'src/novo.js', 'novo\n');
  const r = coletarMudancas(c, { base });
  const ord = r.arquivos.map((a) => `${a.tipo}:${a.caminho}`).sort();
  assert.deepEqual(ord, ['alterado:tests/app.test.js', 'criado:src/novo.js']);
  assert.match(r.patch, /afrouxado/);
}));
test('fotografarGit: muda quando config, hooks ou attributes mudam, e só então', () => copia((c) => {
  const a = fotografarGit(c);
  // P9 (Tarefa 11): .git/info/exclude agora faz parte da foto (a premissa antiga, de que ele ficava de fora, caiu); o caso novo está no teste P9.
  fs.appendFileSync(path.join(c, '.git', 'config'), '[core]\n\tfsmonitor = x\n');
  assert.notDeepEqual(fotografarGit(c), a);
  const b = fotografarGit(c);
  grava(c, '.git/hooks/pre-commit', 'x');
  assert.notDeepEqual(fotografarGit(c), b);
  const d = fotografarGit(c);
  grava(c, '.git/info/attributes', '* filter=x');
  assert.notDeepEqual(fotografarGit(c), d);
}));
test('coletarMudancas: não roda o fsmonitor nem ganchos configurados no .git', () => copia((c) => {
  const marca = path.join(os.tmpdir(), `marca-fsm-${process.pid}.txt`);
  fs.rmSync(marca, { force: true });
  const script = path.join(os.tmpdir(), `marca-fsm-${process.pid}.mjs`);
  fs.writeFileSync(script, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marca)}, 'x');`);
  const sh = (p) => p.replace(/\\/g, '/');
  fs.appendFileSync(path.join(c, '.git', 'config'), `[core]\n\tfsmonitor = "${sh(process.execPath)}" "${sh(script)}"\n`);
  grava(c, '.git/hooks/pre-commit', '#!/bin/sh\n');
  grava(c, 'src/novo.js', 'n\n');
  try {
    coletarMudancas(c, { base: git(c, 'rev-parse', 'HEAD').trim() });
    assert.ok(!fs.existsSync(marca));
  } finally { fs.rmSync(marca, { force: true }); fs.rmSync(script, { force: true }); }
}));
test('coletarMudancas: sem mudança, patch vazio', () => copia((c) => {
  const r = coletarMudancas(c);
  assert.equal(r.patch, ''); assert.deepEqual(r.arquivos, []);
}));
test('conferirMudancas: tudo limpo', () => copia((c) => {
  grava(c, 'src/novo.js', 'novo\n');
  assert.deepEqual(conferirMudancas(c, [{ caminho: 'src/novo.js', tipo: 'criado' }], { protegidos: ['tests/app.test.js'] }), { problemas: [], avisos: [] });
}));
test('conferirMudancas: segredo, dado pessoal, teste protegido (qualquer tipo) e prefixo protegido', () => copia((c) => {
  grava(c, '.env', 'A=1'); grava(c, 'src/cpf.js', 'const c = "529.982.247-25";\n'); // filtro:permitido
  const prot = { protegidos: ['tests/app.test.js', 'orquestrador.json', 'dir-protegido/'] };
  const quant = (arq) => conferirMudancas(c, [arq], prot).problemas.length;
  assert.equal(quant({ caminho: '.env', tipo: 'criado' }), 1);
  assert.equal(quant({ caminho: 'src/cpf.js', tipo: 'criado' }), 1);
  assert.equal(quant({ caminho: 'tests/app.test.js', tipo: 'alterado' }), 1);
  assert.equal(quant({ caminho: 'tests/app.test.js', tipo: 'apagado' }), 1);
  assert.equal(quant({ caminho: 'orquestrador.json', tipo: 'alterado' }), 1);
  assert.equal(quant({ caminho: 'dir-protegido/a.js', tipo: 'criado' }), 1);
}));
test('conferirMudancas: link vira problema', () => copia((c) => {
  try { fs.symlinkSync('README.md', path.join(c, 'lnk.txt')); } catch { return; } // sem permissão de link: pula
  assert.equal(conferirMudancas(c, [{ caminho: 'lnk.txt', tipo: 'criado' }], { protegidos: [] }).problemas.length, 1);
}));
test('conferirMudancas: texto protegido no conteúdo', () => copia((c) => {
  grava(c, 'src/n.js', 'tem Texto Fixo aqui');
  const r = conferirMudancas(c, [{ caminho: 'src/n.js', tipo: 'criado' }], { protegidos: [], textosProtegidos: ['texto fixo'] });
  assert.equal(r.problemas.length, 1);
}));
test('conferirMudancas: fora do escopo só avisa', () => copia((c) => {
  grava(c, 'src/novo.js', 'n'); grava(c, 'docs/x.md', 'n');
  const r = conferirMudancas(c, [{ caminho: 'src/novo.js', tipo: 'criado' }, { caminho: 'docs/x.md', tipo: 'criado' }], { protegidos: [], escopo: ['src/'] });
  assert.deepEqual(r.problemas, []);
  assert.equal(r.avisos.length, 1);
  assert.match(r.avisos[0], /docs\/x\.md/);
}));
test('achado 5: conferirMudancas normaliza / e ./ em protegidos e ignora maiúsculas no Windows', () => copia((c) => {
  const arq = [{ caminho: 'tests/app.test.js', tipo: 'alterado' }];
  assert.equal(conferirMudancas(c, arq, { protegidos: ['/tests/app.test.js'] }).problemas.length, 1, 'barra inicial');
  assert.equal(conferirMudancas(c, arq, { protegidos: ['./tests/app.test.js'] }).problemas.length, 1, './ inicial');
  if (process.platform === 'win32') {
    assert.equal(conferirMudancas(c, arq, { protegidos: ['tests/App.test.js'] }).problemas.length, 1, 'maiúsculas no Windows');
  }
}));
test('achado 6: arquivo binário novo ou alterado (.svg/.bin com byte nulo) vira problema', () => copia((c) => {
  const p = path.join(c, 'src', 'a.svg');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.from('<svg>\0 529.982.247-25</svg>')); // filtro:permitido
  const r = conferirMudancas(c, [{ caminho: 'src/a.svg', tipo: 'criado' }], { protegidos: [] });
  assert.equal(r.problemas.length, 1);
  assert.match(r.problemas[0], /binário/i);
}));
test('achado 13: APAGAR.txt recusa .GIT sem diferenciar maiúsculas', () => copia((c) => {
  for (const linha of ['.GIT/hooks', '.Git/config', 'a/.GIT/b']) {
    grava(c, 'APAGAR.txt', `README.md\n${linha}\n`);
    const r = aplicarApagar(c);
    assert.equal(r.problemas.length, 1, linha);
    assert.ok(fs.existsSync(path.join(c, '.git', 'hooks')), linha);
    assert.ok(fs.existsSync(path.join(c, 'README.md')), linha);
  }
}));
test('N7: APAGAR.txt recusa trecho com : (NTFS stream) ou terminado em ponto ou espaço', () => copia((c) => {
  for (const linha of ['.git::$INDEX_ALLOCATION/hooks', '.git./hooks', '.git /hooks', 'src/x:stream']) {
    grava(c, 'APAGAR.txt', `README.md\n${linha}\n`);
    const r = aplicarApagar(c);
    assert.equal(r.problemas.length, 1, linha);
    assert.ok(fs.existsSync(path.join(c, '.git', 'hooks')), linha);
    assert.ok(fs.existsSync(path.join(c, 'README.md')), linha);
  }
}));

test('P9: fotografarGit inclui .git/info/exclude e qualquer outro arquivo de .git/info', () => copia((c) => {
  const a = fotografarGit(c);
  grava(c, '.git/info/exclude', 'dist/\n');
  const b = fotografarGit(c);
  assert.notDeepEqual(b, a, 'mudar o exclude muda a foto');
  assert.deepEqual(fotografarGit(c), b, 'sem mudança, a foto é a mesma');
  grava(c, '.git/info/outro', 'x');
  assert.notDeepEqual(fotografarGit(c), b, 'outro arquivo em info também conta');
}));
test('P9: coletarMudancas recusa .git/info que seja junção, antes de escrever fora da cópia', () => {
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-fora-'));
  try {
    copia((c) => {
      fs.rmSync(path.join(c, '.git', 'info'), { recursive: true, force: true });
      fs.symlinkSync(fora, path.join(c, '.git', 'info'), 'junction');
      assert.throws(() => coletarMudancas(c), /link|junç/i);
      assert.deepEqual(fs.readdirSync(fora), [], 'nada foi escrito fora da cópia');
    });
  } finally { fs.rmSync(fora, { recursive: true, force: true }); }
});
test('P9: coletarMudancas recusa .git/info/exclude que seja link de arquivo, sem mexer no alvo', (t) => {
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-fora-'));
  try {
    const alvo = path.join(fora, 'alvo.txt');
    fs.writeFileSync(alvo, 'intocado\n');
    copia((c) => {
      fs.mkdirSync(path.join(c, '.git', 'info'), { recursive: true });
      fs.rmSync(path.join(c, '.git', 'info', 'exclude'), { force: true });
      try { fs.symlinkSync(alvo, path.join(c, '.git', 'info', 'exclude'), 'file'); } catch (e) { t.skip(`sem permissão para criar link de arquivo (${e.code})`); return; }
      assert.throws(() => coletarMudancas(c), /link|junç/i);
      assert.equal(fs.readFileSync(alvo, 'utf8'), 'intocado\n');
    });
  } finally { fs.rmSync(fora, { recursive: true, force: true }); }
});
