import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { FERRAMENTAS_DE_LEITURA, normalizar, PADRAO_SINTESE, conferirConfigGlobal, conferirSintese, montarSettings, validarComandos } from './travas-gemini.mjs';

const SIN = 'S\u00edntese ' + 'Educacional'; // montado aqui para este arquivo não casar com a própria regra
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe' });

function tmp(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-'));
  try { return fn(base); } finally { fs.rmSync(base, { recursive: true, force: true }); }
}
const grava = (base, rel, txt = '') => { const p = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
const cfg = (base, rel, o) => grava(base, rel, typeof o === 'string' ? o : JSON.stringify(o));

test('constantes e normalizar', () => {
  assert.deepEqual(FERRAMENTAS_DE_LEITURA, ['read_file', 'view_file', 'list_dir', 'grep_search', 'find_by_name', 'search_web', 'finish']);
  assert.equal(normalizar('S\u00edNTESE'), 'sintese');
  assert.ok(PADRAO_SINTESE.test(normalizar(SIN)));
  assert.ok(PADRAO_SINTESE.test('a hellen b'));
  assert.ok(!PADRAO_SINTESE.test('hellenic'));
});

// ---------- conferirConfigGlobal ----------
test('config global: nada existe -> sem recusas nem avisos', () => tmp((c) => {
  assert.deepEqual(conferirConfigGlobal(c), { recusas: [], avisos: [] });
}));
test('config global: allow salvo em config.json vira aviso (a proibição da chamada vence)', () => tmp((c) => {
  cfg(c, '.gemini/config/config.json', { userSettings: { globalPermissionGrants: { allow: ['execute_url(localhost)'] } } });
  assert.deepEqual(conferirConfigGlobal(c), { recusas: [], avisos: [] });
  cfg(c, '.gemini/config/config.json', { userSettings: { globalPermissionGrants: { allow: ['execute_url(localhost)', 'command(*)'] } } });
  const r = conferirConfigGlobal(c);
  assert.equal(r.recusas.length, 0);
  assert.equal(r.avisos.length, 1);
  assert.match(r.avisos[0], /command\(\*\)/);
}));
test('config global: JSON ilegível recusa com mensagem', () => tmp((c) => {
  cfg(c, '.gemini/config/config.json', '{ quebrado');
  const r = conferirConfigGlobal(c);
  assert.equal(r.recusas.length, 1);
  assert.match(r.recusas[0], /config\.json/);
}));
test('config global: permissions.allow do antigravity-cli não vazio vira aviso', () => tmp((c) => {
  cfg(c, '.gemini/antigravity-cli/settings.json', { permissions: { allow: [] } });
  assert.deepEqual(conferirConfigGlobal(c), { recusas: [], avisos: [] });
  cfg(c, '.gemini/antigravity-cli/settings.json', { permissions: { allow: ['x'] } });
  const r = conferirConfigGlobal(c);
  assert.equal(r.recusas.length, 0); assert.equal(r.avisos.length, 1);
}));
test('config global: "allow" em projects/ vira aviso (recursivo)', () => tmp((c) => {
  cfg(c, '.gemini/config/projects/a/b/p.json', '{"allow": []}');
  assert.deepEqual(conferirConfigGlobal(c), { recusas: [], avisos: [] });
  cfg(c, '.gemini/config/projects/a/b/q.json', '{ "allow" : [ "read_file(*)" ] }');
  const r = conferirConfigGlobal(c);
  assert.equal(r.recusas.length, 0); assert.equal(r.avisos.length, 1);
}));
test('config global: hooks.json', () => tmp((c) => {
  cfg(c, '.gemini/config/hooks.json', '  {}  ');
  assert.equal(conferirConfigGlobal(c).recusas.length, 0);
  cfg(c, '.gemini/config/hooks.json', '   ');
  assert.equal(conferirConfigGlobal(c).recusas.length, 0);
  cfg(c, '.gemini/config/hooks.json', { PreToolUse: [] });
  assert.equal(conferirConfigGlobal(c).recusas.length, 1);
  cfg(c, '.gemini/config/hooks.json', '[]');
  assert.equal(conferirConfigGlobal(c).recusas.length, 1);
  cfg(c, '.gemini/config/hooks.json', 'lixo');
  assert.equal(conferirConfigGlobal(c).recusas.length, 1);
}));
test('config global: GEMINI.md, AGENTS.md, rules e agents', () => tmp((c) => {
  cfg(c, '.gemini/GEMINI.md', '  \n');
  cfg(c, '.gemini/config/AGENTS.md', '');
  fs.mkdirSync(path.join(c, '.gemini/config/rules'), { recursive: true });
  fs.mkdirSync(path.join(c, '.gemini/config/agents'), { recursive: true });
  assert.equal(conferirConfigGlobal(c).recusas.length, 0);
  cfg(c, '.gemini/GEMINI.md', 'regra');
  assert.equal(conferirConfigGlobal(c).recusas.length, 1);
  cfg(c, '.gemini/config/AGENTS.md', 'texto');
  assert.equal(conferirConfigGlobal(c).recusas.length, 2);
  cfg(c, '.gemini/config/rules/r.md', 'x');
  assert.equal(conferirConfigGlobal(c).recusas.length, 3);
  cfg(c, '.gemini/config/agents/a.md', 'x');
  assert.equal(conferirConfigGlobal(c).recusas.length, 4);
}));
test('config global: skills, plugins e json de skills só avisam, com os nomes', () => tmp((c) => {
  cfg(c, '.agents/skills/auditar/SKILL.md', 'x');
  cfg(c, '.agents/skills/conduzir/SKILL.md', 'x');
  cfg(c, '.gemini/config/skills/s1/x', 'x');
  cfg(c, '.gemini/config/plugins/p1/x', 'x');
  cfg(c, '.gemini/config/skills.json', '{"a":1}');
  cfg(c, '.gemini/config/plugins.json', '   ');
  const r = conferirConfigGlobal(c);
  assert.equal(r.recusas.length, 0);
  assert.equal(r.avisos.length, 4);
  assert.ok(r.avisos.includes('Skills globais visíveis ao agy (só aviso): auditar, conduzir'));
  assert.ok(r.avisos.some((a) => a.includes('s1')));
  assert.ok(r.avisos.some((a) => a.includes('p1')));
  assert.ok(r.avisos.some((a) => a.includes('skills.json')));
}));

// ---------- conferirSintese ----------
function projeto(base, nome = 'proj') {
  const o = path.join(base, nome);
  fs.mkdirSync(o, { recursive: true });
  git(o, 'init', '-q');
  grava(o, 'README.md', 'ok');
  return o;
}

test('síntese: projeto comum devolve null', () => tmp((b) => {
  assert.equal(conferirSintese({ origem: projeto(b) }), null);
}));
test('síntese: o pedido e o conteúdo já não contam (os textos protegidos do projeto tomam o lugar)', () => tmp((b) => {
  const o = projeto(b);
  grava(o, 'nota.md', 'ver ' + SIN);
  assert.equal(conferirSintese({ origem: o, textoPedido: 'Veja ' + SIN, copia: o }), null);
}));
test('síntese: caminho com sintese sem orquestrador.json recusa; com o arquivo segue', () => tmp((b) => {
  const o = projeto(b, 'minha-S\u00edntese-x');
  assert.match(conferirSintese({ origem: o }), /orquestrador\.json/);
  grava(o, 'orquestrador.json', '{}');
  assert.equal(conferirSintese({ origem: o }), null);
}));
test('síntese: config Git da origem casando o padrão recusa sem o arquivo e segue com ele', () => tmp((b) => {
  const o = projeto(b);
  git(o, 'config', 'remote.origin.url', 'https://exemplo.com/sintese-' + 'plataforma.git');
  assert.match(conferirSintese({ origem: o }), /orquestrador\.json/);
  grava(o, 'orquestrador.json', '{}');
  assert.equal(conferirSintese({ origem: o }), null);
}));
test('síntese: origem dentro de pasta privada continua recusada', () => tmp((b) => {
  assert.ok(conferirSintese({ origem: projeto(path.join(b, 'privado'), 'p') }));
}));

// ---------- montarSettings ----------
const COPIA = 'C:\\Temp\\gemini-x\\copia';
test('montarSettings ler: só leitura da cópia, sem escrita, terminal, rede nem mcp', () => {
  const s = montarSettings({ copia: COPIA, modo: 'ler' });
  assert.equal(s.allowNonWorkspaceAccess, false);
  assert.equal(s.toolPermission, 'request-review');
  assert.deepEqual(s.permissions.allow, ['read_file(/Temp/gemini-x/copia)']);
  assert.deepEqual(s.permissions.deny, ['write_file(*)', 'command(*)', 'mcp(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)']);
});
test('montarSettings construir: escreve só na cópia, nega a raiz protegida e o mcp, comandos só os da ordem', () => {
  const s = montarSettings({ copia: COPIA, modo: 'construir', comandos: ['command(regex:npm (test|run lint))', 'command(npm install)'], raizProtegida: 'C:\\Users' });
  assert.equal(s.allowNonWorkspaceAccess, false);
  assert.equal(s.toolPermission, 'request-review');
  assert.equal(s.enableTerminalSandbox, true);
  assert.deepEqual(s.permissions.allow, ['read_file(/Temp/gemini-x/copia)', 'write_file(/Temp/gemini-x/copia)', 'command(regex:npm (test|run lint))', 'command(npm install)']);
  assert.deepEqual(s.permissions.deny, ['write_file(/Users)', 'write_file(/Temp/gemini-x/copia/.git)', 'mcp(*)',
    'command(git ' + 'push)', 'command(npm publish)', 'command(rm)', 'command(del)', 'command(rd)', 'command(Remove-Item)', 'command(format)', 'command(docker)',
    // P10 (Tarefa 11): a mesma lista na forma regex, que casa o comando com argumentos
    'command(regex:^git push(\\s.*)?$)', 'command(regex:^npm publish(\\s.*)?$)', 'command(regex:^rm(\\s.*)?$)', 'command(regex:^del(\\s.*)?$)',
    'command(regex:^rd(\\s.*)?$)', 'command(regex:^Remove-Item(\\s.*)?$)', 'command(regex:^format(\\s.*)?$)', 'command(regex:^docker(\\s.*)?$)']);
  assert.ok(!JSON.stringify(s).includes('command(*)'));
});
test('montarSettings construir: sem comandos, nenhum comando é liberado', () => {
  const s = montarSettings({ copia: COPIA, modo: 'construir', raizProtegida: 'C:\\Users' });
  assert.ok(!s.permissions.allow.some((x) => x.startsWith('command(')));
});
test('montarSettings: modo inválido dá erro; ler ignora comandos; construir com comando proibido dá erro', () => {
  assert.throws(() => montarSettings({ copia: COPIA, modo: 'x' }), /Modo inv/);
  assert.ok(!montarSettings({ copia: COPIA, modo: 'ler', comandos: ['command(npm test)'] }).permissions.allow.some((x) => x.startsWith('command(')));
  assert.throws(() => montarSettings({ copia: COPIA, modo: 'construir', comandos: ['command(docker run x)'], raizProtegida: 'C:\\Users' }), /docker/);
});
test('validarComandos: prefixos proibidos, curinga e formato errado dão erro; os da ordem passam', () => {
  const ruins = ['command(*)', 'command(git ' + 'push)', 'command(Git ' + 'Push origin)', 'command(npm publish)', 'command(rm -rf x)', 'command(del x)', 'command(rd x)',
    'command(Remove-Item x)', 'command(format c:)', 'command(docker run x)', 'command(regex:docker.*)', 'command(regex:rm .*)', 'npm test', 'command(npm test',
    'command(regex:.*)', 'command(regex:(rm|ls))', 'command()', 'read_file(*)'];
  for (const c of ruins) assert.throws(() => validarComandos([c]), /comando|command/i, c);
  assert.deepEqual(validarComandos(['command(regex:node --test.*)', 'command(npm install)', '', '  ']), ['command(regex:node --test.*)', 'command(npm install)']);
});

test('P10: as proibições do modo construir também saem na forma regex, que casa o comando com argumentos', () => {
  const s = montarSettings({ copia: COPIA, modo: 'construir', raizProtegida: 'C:\\Users' });
  const deny = s.permissions.deny;
  const regras = deny.filter((x) => x.startsWith('command(regex:')).map((x) => new RegExp(x.slice('command(regex:'.length, -1)));
  const nega = (cmd) => regras.some((re) => re.test(cmd));
  assert.ok(deny.includes('command(regex:^git push(\\s.*)?$)'), 'forma regex do envio ao remoto');
  assert.ok(deny.includes('command(git ' + 'push)'), 'a forma simples continua');
  for (const c of ['git ' + 'push', 'git ' + 'push origin main', 'npm publish --tag x', 'rm -rf x', 'rm', 'del x', 'rd /s x', 'Remove-Item x -Recurse',
    'format c:', 'docker run x']) assert.ok(nega(c), c);
  for (const c of ['git status', 'rmdir x', 'node --test', 'npm install', 'echo format']) assert.ok(!nega(c), c);
});
test('P10: validarComandos recusa regex que libera comando proibido, tem | aberto na raiz ou operadores de shell sem âncora', () => {
  const ruins = ['command(regex:git .*)', 'command(regex:node|git ' + 'push)', 'command(regex:npm .*)', 'command(regex:node --test|rm x)',
    'command(regex:node --test; rm x)', 'command(regex:npm test && npm publish)', 'command(regex:npm test || rm x)', 'command(regex:npm test `x`)',
    'command(regex:npm test $(x))', 'command(regex:npm test \\| rm x)', 'command(regex:npm test()', 'command(regex:r\\w+ x)'];
  for (const c of ruins) assert.throws(() => validarComandos([c]), /comando|command|recusad/i, c);
});
test('P10: validarComandos continua aceitando o uso normal', () => {
  const bons = ['command(node --test)', 'command(regex:npm install.*)', 'command(regex:npm (test|run lint))', 'command(regex:^node --test.*$)',
    'command(regex:node --test.*)', 'command(npm install)', 'command(regex:^npm test && npm run lint$)'];
  assert.deepEqual(validarComandos(bons), bons);
});
