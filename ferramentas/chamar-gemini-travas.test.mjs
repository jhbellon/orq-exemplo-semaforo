import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { montarSettings } from './travas-gemini.mjs';
import { MODELO, git, ev, init, final, com } from './auxiliar-gemini-teste.mjs';

const SIN = 'Síntese ' + 'Educacional';
const tool = (name, error) => ev({ event: 'step_update', step_update: { state: 'DONE', step_type: 'tool', tool_name: name, tool_info: { name, ...(error ? { error: { message: error } } : {}) } } });
const marcaEm = (t) => path.join(t.base, 'chamou.txt');
const efeitoMarca = (t) => `fs.writeFileSync(${JSON.stringify(marcaEm(t))}, 'x');`;
const grava = (base, rel, txt) => { const p = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };

test('travas: settings fica fora da cópia e da pasta das cópias, com o conteúdo de montarSettings ler, e o agy recebe os argumentos do modo ler', () => com(async (t, rel) => {
  const efeito = `
    const i = args.indexOf('--settings');
    const arq = args[i + 1];
    fs.writeFileSync(path.join(process.env.ORIGEM_TESTE, '..', 'obs.json'), JSON.stringify({ args, arq, texto: fs.readFileSync(arq, 'utf8'), cwd: process.cwd(), naCopia: fs.existsSync('settings.json') }));`;
  const r = t.chamar(t.falso({ efeito }));
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  const o = JSON.parse(fs.readFileSync(path.join(t.base, 'obs.json'), 'utf8'));
  assert.ok(!o.args.includes('--sandbox')); assert.ok(!o.args.includes('--disable-slash-commands'));
  assert.equal(o.args[o.args.indexOf('--mode') + 1], 'plan');
  assert.equal(o.naCopia, false);
  assert.ok(!path.resolve(o.arq).startsWith(path.resolve(t.pastaCopias) + path.sep));
  assert.equal(path.basename(o.cwd), 'copia');
  assert.equal(path.dirname(path.dirname(o.cwd)), path.resolve(t.pastaCopias));
  assert.deepEqual(JSON.parse(o.texto), montarSettings({ copia: o.cwd, modo: 'ler' }));
  assert.ok(!fs.existsSync(o.arq));
}));
test('travas: config global com hooks -> 3, sem rodar o agy', () => com(async (t) => {
  grava(t.casa, '.gemini/config/hooks.json', '{"PreToolUse": []}');
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }));
  assert.equal(r.codigo, 3);
  assert.match(r.problemas.join(' '), /hooks/);
  assert.ok(!fs.existsSync(marcaEm(t)));
  assert.equal(r.copia, undefined);
}));
test('travas: só skills globais -> roda, e o relatório traz o aviso', () => com(async (t, rel) => {
  grava(t.casa, '.agents/skills/auditar/SKILL.md', 'x');
  const r = t.chamar(t.falso());
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  const txt = fs.readFileSync(r.relatorio, 'utf8');
  assert.match(txt, /## Configuração global do agy\n- Skills globais visíveis ao agy \(só aviso\): auditar/);
  assert.ok(txt.indexOf('## Configuração global do agy') < txt.indexOf('## Resposta'));
}));
test('travas: sem avisos, a seção diz "nenhum"', () => com(async (t, rel) => {
  const r = t.chamar(t.falso());
  rel.push(r.relatorio);
  assert.match(fs.readFileSync(r.relatorio, 'utf8'), /## Configuração global do agy\n- nenhum/);
}));
test('travas: pedido citando a Síntese já não recusa (sem texto protegido no projeto)', () => com(async (t, rel) => {
  fs.writeFileSync(t.pedido, `Revise o projeto ${SIN}.\n`);
  const r = t.chamar(t.falso());
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
}));
test('travas: pedido citando pasta privada ou texto protegido do projeto -> 3, sem rodar', () => com(async (t) => {
  fs.writeFileSync(t.pedido, 'Abra privado/x.txt e leia.\n');
  assert.equal(t.chamar(t.falso({ efeito: efeitoMarca(t) })).codigo, 3);
  assert.ok(!fs.existsSync(marcaEm(t)));
  fs.writeFileSync(t.pedido, 'Liste os arquivos. Cuidado com o Texto Reservado.\n');
  grava(t.origem, 'orquestrador.json', JSON.stringify({ textosProtegidos: ['texto reservado'] }));
  git(t.origem, 'add', '-A'); git(t.origem, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'regras');
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }));
  assert.equal(r.codigo, 3);
  assert.match(r.problemas.join(' '), /texto protegido/);
  assert.ok(!fs.existsSync(marcaEm(t)));
}));
test('travas: a cópia pula pasta privada, arquivo com texto protegido e .agents/hooks.json, e o relatório diz quantos', () => com(async (t, rel) => {
  grava(t.origem, 'orquestrador.json', JSON.stringify({ textosProtegidos: ['frase reservada'] }));
  grava(t.origem, 'privado/a.txt', 'x'); grava(t.origem, 'docs/n.md', 'contém a Frase Reservada aqui');
  grava(t.origem, '.agents/hooks.json', '{}'); grava(t.origem, 'src/ok.js', 'ok');
  git(t.origem, 'add', '-A'); git(t.origem, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'x');
  const efeito = `fs.writeFileSync(path.join(process.env.ORIGEM_TESTE, '..', 'lista.txt'), fs.readFileSync('LISTA-DE-ARQUIVOS.txt', 'utf8'));`;
  const r = t.chamar(t.falso({ efeito }));
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  const lista = fs.readFileSync(path.join(t.base, 'lista.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  assert.ok(lista.includes('src/ok.js'));
  for (const fora of ['privado/a.txt', 'docs/n.md', '.agents/hooks.json', 'orquestrador.json']) assert.ok(!lista.includes(fora), fora);
  assert.match(fs.readFileSync(r.relatorio, 'utf8'), /Ficaram de fora da cópia[^\n]*: 4/);
}));
test('travas: liberação salva na configuração global vira aviso e a chamada segue', () => com(async (t, rel) => {
  grava(t.casa, '.gemini/antigravity-cli/settings.json', JSON.stringify({ permissions: { allow: ['command(*)'] } }));
  const r = t.chamar(t.falso());
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  assert.match(fs.readFileSync(r.relatorio, 'utf8'), /## Configuração global do agy\n- .*allow/);
}));
test('travas: search_web conta como leitura', () => com(async (t, rel) => {
  const r = t.chamar(t.falso({ linhas: [init(MODELO), tool('search_web'), final()] }));
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
}));
test('travas: origem da Síntese sem orquestrador.json -> 3; com o arquivo -> roda', () => com(async (t, rel) => {
  const pai = path.join(t.base, 'meu-sintese-x'); fs.mkdirSync(pai);
  const o2 = path.join(pai, 'proj'); fs.cpSync(t.origem, o2, { recursive: true });
  const r1 = t.chamar(t.falso({ efeito: efeitoMarca(t) }), { raiz: o2 });
  assert.equal(r1.codigo, 3); assert.ok(!fs.existsSync(marcaEm(t)));
  grava(o2, 'orquestrador.json', '{}');
  git(o2, 'add', '-A'); git(o2, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'regras');
  const r2 = t.chamar(t.falso(), { raiz: o2 });
  assert.equal(r2.codigo, 0, r2.problemas.join('|'));
  rel.push(r2.relatorio);
}));
test('travas: modelo fora de "modelos" do orquestrador.json -> 3', () => com(async (t) => {
  grava(t.origem, 'orquestrador.json', JSON.stringify({ modelos: ['claude'] }));
  git(t.origem, 'add', '-A'); git(t.origem, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'regras');
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }));
  assert.equal(r.codigo, 3); assert.ok(!fs.existsSync(marcaEm(t)));
  grava(t.origem, 'orquestrador.json', '{ quebrado');
  git(t.origem, 'add', '-A'); git(t.origem, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'quebra');
  assert.equal(t.chamar(t.falso({ efeito: efeitoMarca(t) })).codigo, 3);
}));
test('travas: ferramenta fora da leitura sem erro -> 13, sem relatório', () => com(async (t) => {
  const r = t.chamar(t.falso({ linhas: [init(MODELO), tool('run_command'), final()] }));
  assert.equal(r.codigo, 13);
  assert.match(r.problemas.join(' '), /ferramenta fora da leitura: run_command/);
  assert.equal(r.relatorio, undefined);
  assert.ok(!fs.existsSync(r.copia));
}));
test('travas: ferramenta fora da leitura negada (com erro) -> 0 e aviso no relatório', () => com(async (t, rel) => {
  const r = t.chamar(t.falso({ linhas: [init(MODELO), tool('list_dir'), tool('run_command', 'negado pelo porteiro'), final()] }));
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  assert.match(fs.readFileSync(r.relatorio, 'utf8'), /## Configuração global do agy\n- O Gemini tentou run_command e foi negado: negado pelo porteiro/);
}));
test('travas: o 13 vem depois do 4 (modelo errado vence) e antes do 12 (resposta vazia)', () => com(async (t) => {
  assert.equal(t.chamar(t.falso({ linhas: [init('gemini-4-neon-high'), tool('run_command'), final()] })).codigo, 4);
  assert.equal(t.chamar(t.falso({ linhas: [init(MODELO), tool('run_command'), final('')] })).codigo, 13);
}));
test('travas: config global ilegível (GEMINI.md é uma pasta) -> 3 com mensagem, sem rodar o agy', () => com(async (t) => {
  fs.mkdirSync(path.join(t.casa, '.gemini', 'GEMINI.md'), { recursive: true });
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }));
  assert.equal(r.codigo, 3);
  assert.match(r.problemas.join(' '), /configuração global do agy/);
  assert.ok(!fs.existsSync(marcaEm(t)));
}));
test('travas: duas chamadas no mesmo instante e com o mesmo modelo não dividem o arquivo do relatório', () => com(async (t, rel) => {
  const real = Date.prototype.toISOString;
  Date.prototype.toISOString = () => '2026-01-01T00:00:00.000Z';
  try {
    const a = t.chamar(t.falso({ linhas: [init(MODELO), final('resposta A')] }));
    const b = t.chamar(t.falso({ linhas: [init(MODELO), final('resposta B')] }));
    rel.push(a.relatorio, b.relatorio);
    assert.equal(a.codigo, 0, a.problemas.join('|'));
    assert.equal(b.codigo, 0, b.problemas.join('|'));
    assert.notEqual(a.relatorio, b.relatorio);
    assert.match(fs.readFileSync(a.relatorio, 'utf8'), /resposta A/);
    assert.match(fs.readFileSync(b.relatorio, 'utf8'), /resposta B/);
  } finally { Date.prototype.toISOString = real; }
}));
