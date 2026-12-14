import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { copiarLimpo } from './copia-limpa.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });

/** Cria um repositório temporário com os arquivos dados (rastreados). */
function repo(rastreados = {}, soltos = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-limpa-'));
  const origem = path.join(base, 'origem');
  fs.mkdirSync(origem);
  git(origem, 'init', '-q');
  git(origem, 'config', 'user.name', 'Teste');
  git(origem, 'config', 'user.email', 'teste@example.com');
  const gravar = (mapa) => {
    for (const [nome, texto] of Object.entries(mapa)) {
      const alvo = path.join(origem, nome);
      fs.mkdirSync(path.dirname(alvo), { recursive: true });
      fs.writeFileSync(alvo, texto);
    }
  };
  gravar(rastreados);
  if (Object.keys(rastreados).length) {
    git(origem, 'add', '-A');
    git(origem, 'commit', '-q', '-m', 'inicio');
  }
  gravar(soltos);
  return { base, origem, destino: path.join(base, 'copia'), limpar: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('segredos rastreados ficam de fora e aparecem em pulados', () => {
  const r = repo({ '.env': 'A=1\n', 'a/.env.local': 'B=2\n', 'chave.pem': 'x\n', 'ok.txt': 'oi\n' });
  try {
    const res = copiarLimpo(r.origem, r.destino);
    assert.ok(!fs.existsSync(path.join(r.destino, '.env')));
    assert.ok(!fs.existsSync(path.join(r.destino, 'a', '.env.local')));
    assert.ok(!fs.existsSync(path.join(r.destino, 'chave.pem')));
    assert.ok(fs.existsSync(path.join(r.destino, 'ok.txt')));
    for (const p of ['.env', 'a/.env.local', 'chave.pem']) assert.ok(res.pulados.includes(p), p);
    assert.equal(res.copiados, 1);
    assert.equal(res.achadosFiltro, 0);
    // o histórico da origem não vai junto: a cópia tem um repositório próprio, com outro commit
    const head = (cwd) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
    assert.notEqual(head(r.destino), head(r.origem));
  } finally { r.limpar(); }
});

test('arquivo novo não rastreado é copiado', () => {
  const r = repo({ 'ok.txt': 'oi\n' }, { 'src/novo.ts': 'export const a = 1;\n' });
  try {
    copiarLimpo(r.origem, r.destino);
    assert.ok(fs.existsSync(path.join(r.destino, 'src', 'novo.ts')));
  } finally { r.limpar(); }
});

test('.env.example é copiado', () => {
  const r = repo({ '.env.example': 'CHAVE=\n' });
  try {
    copiarLimpo(r.origem, r.destino);
    assert.ok(fs.existsSync(path.join(r.destino, '.env.example')));
  } finally { r.limpar(); }
});

test('node_modules não ignorado não é copiado', () => {
  const r = repo({ 'ok.txt': 'oi\n' }, { 'node_modules/x/index.js': 'module.exports = 1;\n' });
  try {
    const res = copiarLimpo(r.origem, r.destino);
    assert.ok(!fs.existsSync(path.join(r.destino, 'node_modules')));
    assert.ok(res.pulados.includes('node_modules/x/index.js'));
  } finally { r.limpar(); }
});

test('arquivo rastreado apagado do disco é pulado', () => {
  const r = repo({ 'ok.txt': 'oi\n', 'sumiu.txt': 'x\n' });
  try {
    fs.rmSync(path.join(r.origem, 'sumiu.txt'));
    const res = copiarLimpo(r.origem, r.destino);
    assert.ok(res.pulados.includes('sumiu.txt'));
    assert.equal(res.copiados, 1);
  } finally { r.limpar(); }
});

test('link para fora dá erro e não deixa cópia', (t) => {
  const r = repo({ 'ok.txt': 'oi\n' });
  try {
    const fora = path.join(r.base, 'fora');
    fs.mkdirSync(fora);
    fs.writeFileSync(path.join(fora, 'segredo.txt'), 'x\n');
    let criou = false;
    try { fs.symlinkSync(path.join(fora, 'segredo.txt'), path.join(r.origem, 'link.txt'), 'file'); criou = true; } catch { /* sem permissão */ }
    if (!criou) {
      try { fs.symlinkSync(fora, path.join(r.origem, 'pasta-link'), 'junction'); criou = true; } catch { /* sem junção */ }
    }
    if (!criou) { t.skip('o Windows não deixou criar link simbólico nem junção'); return; }
    assert.throws(() => copiarLimpo(r.origem, r.destino), /link|junção/i);
    assert.ok(!fs.existsSync(r.destino));
  } finally { r.limpar(); }
});

test('junção de pasta dentro do caminho dá erro', (t) => {
  const r = repo({ 'ok.txt': 'oi\n' });
  try {
    const fora = path.join(r.base, 'fora');
    fs.mkdirSync(fora);
    fs.writeFileSync(path.join(fora, 'a.txt'), 'x\n');
    try { fs.symlinkSync(fora, path.join(r.origem, 'pasta-link'), 'junction'); } catch { t.skip('não deu para criar junção'); return; }
    assert.throws(() => copiarLimpo(r.origem, r.destino), /link|junção/i);
    assert.ok(!fs.existsSync(r.destino));
  } finally { r.limpar(); }
});

test('chave reconhecida pelo filtro dá erro e apaga a cópia', () => {
  const chave = 'sk_' + 'test_' + 'abcdefghij' + '1234567890';
  const r = repo({ 'src/a.ts': `export const k = '${chave}';\n`, 'ok.txt': 'oi\n' });
  try {
    assert.throws(() => copiarLimpo(r.origem, r.destino), (e) => {
      assert.match(e.message, /src[\\/]a\.ts/);
      assert.ok(!e.message.includes(chave), 'a chave inteira não pode aparecer');
      return true;
    });
    assert.ok(!fs.existsSync(r.destino));
  } finally { r.limpar(); }
});

test('destino existente dá erro e não é mexido', () => {
  const r = repo({ 'ok.txt': 'oi\n' });
  try {
    fs.mkdirSync(r.destino);
    fs.writeFileSync(path.join(r.destino, 'meu.txt'), 'meu\n');
    assert.throws(() => copiarLimpo(r.origem, r.destino), /já existe/i);
    assert.ok(fs.existsSync(path.join(r.destino, 'meu.txt')));
  } finally { r.limpar(); }
});

test('arquivo que o filtro não consegue ler (código 2) também recusa e apaga a cópia', () => {
  const utf32 = Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]);
  const r = repo({ 'src/estranho.txt': utf32, 'README.md': 'ok' });
  try {
    assert.throws(() => copiarLimpo(r.origem, r.destino), /não conseguiu ler/);
    assert.equal(fs.existsSync(r.destino), false);
  } finally { r.limpar(); }
});

test('a cópia vira um repositório Git novo, com um commit e sem o .env (o Codex exige repositório)', () => {
  const r = repo({ '.env': 'CANARIO=canario-teste-0001\n', 'README.md': 'ok' });
  try {
    copiarLimpo(r.origem, r.destino);
    const arquivos = execFileSync('git', ['ls-files'], { cwd: r.destino, encoding: 'utf8' }).split('\n').filter(Boolean);
    assert.deepEqual(arquivos, ['README.md']);
    const commits = execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: r.destino, encoding: 'utf8' }).trim();
    assert.equal(commits, '1');
  } finally { r.limpar(); }
});

test('pular: o que a função manda pular fica fora e entra em pulados; sem a opção nada muda', () => {
  const r = repo({ 'privado/a.txt': 'x\n', 'src/b.txt': 'tem TEXTO-X\n', '.agents/hooks.json': '{}\n', 'ok.txt': 'oi\n' });
  try {
    const vistos = [];
    const pular = (rel, conteudo) => { vistos.push(Buffer.isBuffer(conteudo)); return rel.startsWith('privado/') || rel === '.agents/hooks.json' || conteudo.toString().includes('TEXTO-X'); };
    const res = copiarLimpo(r.origem, r.destino, { pular });
    assert.ok(!fs.existsSync(path.join(r.destino, 'privado')));
    assert.ok(!fs.existsSync(path.join(r.destino, 'src', 'b.txt')));
    assert.ok(!fs.existsSync(path.join(r.destino, '.agents', 'hooks.json')));
    assert.ok(fs.existsSync(path.join(r.destino, 'ok.txt')));
    assert.deepEqual(res.pulados.sort(), ['.agents/hooks.json', 'privado/a.txt', 'src/b.txt']);
    assert.ok(vistos.length > 0 && vistos.every(Boolean));
    const r2 = repo({ 'privado/a.txt': 'x\n' });
    try {
      copiarLimpo(r2.origem, r2.destino);
      assert.ok(fs.existsSync(path.join(r2.destino, 'privado', 'a.txt')));
    } finally { r2.limpar(); }
  } finally { r.limpar(); }
});

test('P7: dist, coverage, .next, .vercel e _backup_skills_originais rastreados não são copiados (o filtro não varre essas pastas)', () => {
  const cpf = '529.982' + '.247-25'; // CPF de teste válido, inventado
  const email = 'maria.souza' + '@gmail.com';
  const r = repo({
    'ok.txt': 'oi\n',
    'dist/c.txt': `CPF ${cpf} e-mail ${email}\n`,
    'coverage/lcov.txt': `CPF ${cpf}\n`,
    'sub/dist/d.txt': `CPF ${cpf}\n`,
    '.next/n.txt': `CPF ${cpf}\n`,
    '.vercel/v.txt': `CPF ${cpf}\n`,
    '_backup_skills_originais/b.txt': `CPF ${cpf}\n`,
  });
  try {
    const res = copiarLimpo(r.origem, r.destino);
    for (const rel of ['dist/c.txt', 'coverage/lcov.txt', 'sub/dist/d.txt', '.next/n.txt', '.vercel/v.txt', '_backup_skills_originais/b.txt']) {
      assert.ok(!fs.existsSync(path.join(r.destino, ...rel.split('/'))), `${rel} não pode ir para a cópia`);
      assert.ok(res.pulados.includes(rel), `${rel} em pulados`);
    }
    assert.equal(res.copiados, 1);
  } finally { r.limpar(); }
});
