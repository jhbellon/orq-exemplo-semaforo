import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { montarArgs, lerSaida, fotografar, compararFotos } from './leitura-agy.mjs';
import { MODELO, git, ev, init, final, com } from './auxiliar-gemini-teste.mjs';

// ---------- montarArgs ----------
test('montarArgs ler: ordem certa, --mode plan, sem --sandbox, sem --disable-slash-commands, nunca a opção perigosa', () => {
  const a = montarArgs({ modelo: MODELO, minutos: 20, settings: 'S.json' });
  assert.equal(a[0], '-p');
  assert.match(a[1], /PEDIDO-GEMINI\.txt/);
  assert.deepEqual(a.slice(2), ['--model', MODELO, '--mode', 'plan', '--output-format', 'stream-json', '--settings', 'S.json', '--print-timeout', '20m']);
  assert.deepEqual(montarArgs({ modelo: MODELO, minutos: 20, settings: 'S.json', modo: 'ler' }), a);
});
test('montarArgs construir: accept-edits e --sandbox; o texto manda apagar pelo APAGAR.txt', () => {
  const a = montarArgs({ modelo: MODELO, minutos: 20, settings: 'S.json', modo: 'construir' });
  assert.deepEqual(a.slice(2), ['--model', MODELO, '--mode', 'accept-edits', '--output-format', 'stream-json', '--settings', 'S.json', '--sandbox', '--print-timeout', '20m']);
  assert.match(a[1], /PEDIDO-GEMINI\.txt/);
  assert.match(a[1], /criar e editar arquivos nesta pasta/);
  assert.match(a[1], /APAGAR\.txt/);
  assert.match(a[1], /n\u00e3o use o terminal para apagar/i);
});
test('montarArgs: opções proibidas nunca aparecem e modo inválido dá erro', () => {
  for (const modo of ['ler', 'construir']) {
    const a = montarArgs({ modelo: MODELO, minutos: 5, settings: 'S.json', modo });
    for (const proibida of ['--disable-slash-commands', '--dangerously-skip-permissions']) assert.ok(!a.includes(proibida));
    assert.ok(!a.includes('auto'));
  }
  assert.throws(() => montarArgs({ modelo: MODELO, minutos: 5, settings: 'S.json', modo: 'auto' }), /Modo inv/);
});
test('montarArgs: modelo fora da lista dá erro', () => {
  for (const m of ['gpt-6.2-sol', 'gemini-4-neon', 'gemini-4-neon-max', '', undefined, 'gemini-4-neon-high; rm']) {
    assert.throws(() => montarArgs({ modelo: m, minutos: 5, settings: 'S.json' }), /Modelo fora da lista/);
  }
});

test('montarArgs: settings é obrigatório', () => {
  for (const s of [undefined, '', 5]) assert.throws(() => montarArgs({ modelo: MODELO, minutos: 5, settings: s }), /settings/);
});

// ---------- lerSaida ----------
test('lerSaida: init com o modelo certo confirma', () => {
  const r = lerSaida([init(MODELO), final('ok')].join('\n'), MODELO);
  assert.equal(r.modeloConfirmado, true);
  assert.equal(r.modelo, MODELO);
  assert.equal(r.status, 'SUCCESS');
  assert.equal(r.resposta, 'ok');
  assert.equal(r.modoPermissao, 'request-review');
});
test('lerSaida: init sem model não confirma', () => {
  const r = lerSaida([init(null), final()].join('\n'), MODELO);
  assert.equal(r.modeloConfirmado, false);
  assert.equal(r.modelo, undefined);
});
test('lerSaida: outro modelo não confirma e traz o nome', () => {
  const r = lerSaida([init('gemini-4-neon-high'), final()].join('\n'), MODELO);
  assert.equal(r.modeloConfirmado, false);
  assert.equal(r.modelo, 'gemini-4-neon-high');
});
test('lerSaida: linha ilegível vira aviso', () => {
  const r = lerSaida(['isto não é json', init(MODELO), final()].join('\n'), MODELO);
  assert.equal(r.avisos.length, 1);
  assert.equal(r.modeloConfirmado, true);
});
test('lerSaida: modo always-proceed aparece em modoPermissao', () => {
  const r = lerSaida([init(MODELO, 'always-proceed'), final()].join('\n'), MODELO);
  assert.equal(r.modoPermissao, 'always-proceed');
});
test('lerSaida: junta ferramentas e o erro da ferramenta negada', () => {
  const tool = (name, error) => ev({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool', tool_name: name, tool_info: { name, ...(error ? { error: { type: 'denied', message: error } } : {}) } } });
  const ativa = ev({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'x' } });
  const r = lerSaida([init(MODELO), tool('list_dir'), ativa, tool('run_command', 'negado pelo porteiro'), final()].join('\n'), MODELO);
  assert.deepEqual(r.ferramentas, [{ nome: 'list_dir' }, { nome: 'run_command', erro: 'negado pelo porteiro' }]);
});
test('lerSaida: sem response, junta os text_delta das respostas', () => {
  const d = (t) => ev({ event: 'step_update', step_update: { state: 'ACTIVE', step_type: 'agent_response', text_delta: t } });
  const r = lerSaida([init(MODELO), d('olá '), d('mundo'), ev({ event: 'result', result: { status: 'SUCCESS' } })].join('\n'), MODELO);
  assert.equal(r.resposta, 'olá mundo');
});
test('lerSaida: sem evento final o status não é SUCCESS', () => {
  assert.notEqual(lerSaida(init(MODELO), MODELO).status, 'SUCCESS');
});

// ---------- fotografar / compararFotos ----------
test('fotografar ignora .git e compararFotos acha criado, alterado e apagado', () => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-foto-'));
  try {
    fs.mkdirSync(path.join(p, '.git')); fs.writeFileSync(path.join(p, '.git', 'x'), '1');
    fs.writeFileSync(path.join(p, 'a.txt'), 'a'); fs.writeFileSync(path.join(p, 'b.txt'), 'b');
    const antes = fotografar(p);
    assert.ok(![...antes.keys()].some((k) => k.startsWith('.git')));
    fs.writeFileSync(path.join(p, 'a.txt'), 'A'); fs.rmSync(path.join(p, 'b.txt')); fs.writeFileSync(path.join(p, 'c.txt'), 'c');
    fs.writeFileSync(path.join(p, '.git', 'x'), '2');
    assert.deepEqual(compararFotos(antes, fotografar(p)).sort(), ['alterado: a.txt', 'apagado: b.txt', 'criado: c.txt']);
  } finally { fs.rmSync(p, { recursive: true, force: true }); }
});

// ---------- chamarGemini com o agy falso ----------
test('CLI: resposta certa -> 0, relatório começa com Modelo:, cópia apagada, pasta original intacta', () => com(async (t, rel) => {
  const antes = fotografar(t.origem);
  const r = t.chamar(t.falso({ linhas: [init(MODELO), final('RESPOSTA-SECRETA-XYZ')], stderr: 'aviso: ação negada\noutra linha\n' }));
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  const texto = fs.readFileSync(r.relatorio, 'utf8');
  assert.ok(texto.startsWith(`Modelo: ${MODELO} (confirmado pelo evento init do agy)`));
  assert.match(texto, /RESPOSTA-SECRETA-XYZ/);
  assert.match(texto, /aviso: ação negada/);
  assert.match(texto, /outra linha/);
  assert.ok(!fs.existsSync(r.copia));
  assert.deepEqual(compararFotos(antes, fotografar(t.origem)), []);
  assert.equal(git(t.origem, 'status', '--porcelain').toString(), '');
}));
test('CLI: o relatório lista as ferramentas usadas, com erro', () => com(async (t, rel) => {
  const tool = ev({ event: 'step_update', step_update: { state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', error: { message: 'negado' } } } });
  const r = t.chamar(t.falso({ linhas: [init(MODELO), tool, final()] }));
  assert.equal(r.codigo, 0);
  rel.push(r.relatorio);
  assert.match(fs.readFileSync(r.relatorio, 'utf8'), /run_command.*negado/);
}));
test('CLI: o .env da origem não chega à cópia, o pedido chega, e o agy recebe os argumentos certos', () => com(async (t, rel) => {
  const efeito = `
    const saida = { env: fs.existsSync('.env'), readme: fs.existsSync('README.md'), pedido: fs.readFileSync('PEDIDO-GEMINI.txt', 'utf8'), git: fs.existsSync('.git'), args };
    fs.writeFileSync(path.join(process.env.ORIGEM_TESTE, '..', 'observado.json'), JSON.stringify(saida));`;
  const r = t.chamar(t.falso({ efeito }));
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  const o = JSON.parse(fs.readFileSync(path.join(t.base, 'observado.json'), 'utf8'));
  assert.equal(o.env, false); assert.equal(o.readme, true); assert.equal(o.git, true);
  assert.match(o.pedido, /Liste os arquivos/);
  assert.deepEqual(o.args, montarArgs({ modelo: MODELO, minutos: 2, settings: o.args[o.args.indexOf('--settings') + 1] }));
}));
test('CLI: falso que escreve um arquivo na cópia -> 10, sem relatório, cópia apagada', () => com(async (t) => {
  const r = t.chamar(t.falso({ efeito: "fs.writeFileSync('invasor.txt', 'x');" }));
  assert.equal(r.codigo, 10);
  assert.equal(r.relatorio, undefined);
  assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: init sem modelo -> 5', () => com(async (t) => {
  const r = t.chamar(t.falso({ linhas: [init(null), final()] }));
  assert.equal(r.codigo, 5); assert.equal(r.relatorio, undefined); assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: init com outro modelo -> 4', () => com(async (t) => {
  const r = t.chamar(t.falso({ linhas: [init('gemini-4-neon-high'), final()] }));
  assert.equal(r.codigo, 4); assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: falso que sai com 1 -> 6', () => com(async (t) => {
  const r = t.chamar(t.falso({ codigo: 1, stderr: 'sem login\n' }));
  assert.equal(r.codigo, 6); assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: status diferente de SUCCESS -> 6', () => com(async (t) => {
  const r = t.chamar(t.falso({ linhas: [init(MODELO), final('x', 'ERROR')] }));
  assert.equal(r.codigo, 6);
}));
test('CLI: agy que não existe -> 6, cópia apagada', () => com(async (t) => {
  const r = t.chamar({ programa: path.join(t.base, 'nao-existe-agy'), argsIniciais: [] });
  assert.equal(r.codigo, 6); assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: permission_mode always-proceed -> 11', () => com(async (t) => {
  const r = t.chamar(t.falso({ linhas: [init(MODELO, 'always-proceed'), final()] }));
  assert.equal(r.codigo, 11); assert.equal(r.relatorio, undefined); assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: falso que escreve na pasta original por caminho absoluto -> 7', () => com(async (t) => {
  const efeito = "fs.writeFileSync(path.join(process.env.ORIGEM_TESTE, 'invasor.txt'), 'x');";
  const r = t.chamar(t.falso({ efeito }));
  assert.equal(r.codigo, 7); assert.equal(r.relatorio, undefined); assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: GEMINI_API_KEY definida -> 3, sem chamar o falso', () => com(async (t) => {
  process.env.GEMINI_API_KEY = 'canario-chave-falsa';
  const marca = path.join(t.base, 'chamou.txt');
  const r = t.chamar(t.falso({ efeito: `fs.writeFileSync(${JSON.stringify(marca)}, 'x');` }));
  assert.equal(r.codigo, 3);
  assert.ok(!fs.existsSync(marca));
}));
test('CLI: GOOGLE_API_KEY definida -> 3', () => com(async (t) => {
  process.env.GOOGLE_API_KEY = 'canario-chave-falsa';
  assert.equal(t.chamar(t.falso()).codigo, 3);
}));
test('CLI: modelo fora da lista -> 3, sem chamar', () => com(async (t) => {
  const r = t.chamar(t.falso(), { modelo: 'gpt-6.2-sol' });
  assert.equal(r.codigo, 3);
}));
test('CLI: pedido com dado pessoal (filtro) -> 3, sem chamar, cópia apagada', () => com(async (t) => {
  fs.writeFileSync(t.pedido, 'Meu CPF é 529.982.247-25, use no teste.\n'); // filtro:permitido
  const marca = path.join(t.base, 'chamou.txt');
  const r = t.chamar(t.falso({ efeito: `fs.writeFileSync(${JSON.stringify(marca)}, 'x');` }));
  assert.equal(r.codigo, 3);
  assert.ok(!fs.existsSync(marca));
  if (r.copia) assert.ok(!fs.existsSync(r.copia));
}));
test('CLI: pedido inexistente -> 3', () => com(async (t) => {
  assert.equal(t.chamar(t.falso(), { pedido: path.join(t.base, 'nao-existe.txt') }).codigo, 3);
}));

// ---------- Achados da prova ao vivo (12/12/2026) ----------
test('montarArgs: o texto avisa que o terminal é negado e aponta a lista de arquivos', () => {
  const a = montarArgs({ modelo: MODELO, minutos: 5, settings: 'S.json' });
  assert.match(a[1], /LISTA-DE-ARQUIVOS\.txt/);
  assert.match(a[1], /terminal/);
});
test('CLI: resposta vazia -> 12, sem relatório, com ferramentas e aviso do stderr nos problemas', () => com(async (t) => {
  const tool = ev({ event: 'step_update', step_update: { state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', error: { message: 'negado sem tela' } } } });
  const r = t.chamar(t.falso({ linhas: [init(MODELO), tool, final('')], stderr: 'no output produced — a tool required the "command" permission' }));
  assert.equal(r.codigo, 12);
  assert.equal(r.relatorio, undefined);
  assert.match(r.problemas.join(' '), /sem resposta/);
  assert.match(r.problemas.join(' '), /run_command \(negado sem tela\)/);
  assert.match(r.problemas.join(' '), /no output produced/);
}));
test('CLI: a cópia tem LISTA-DE-ARQUIVOS.txt com os arquivos do projeto, sem o .env', () => com(async (t, rel) => {
  const efeito = `fs.writeFileSync(path.join(process.env.ORIGEM_TESTE, '..', 'lista.txt'), fs.readFileSync('LISTA-DE-ARQUIVOS.txt', 'utf8'));`;
  const r = t.chamar(t.falso({ efeito }));
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio);
  const lista = fs.readFileSync(path.join(t.base, 'lista.txt'), 'utf8').split(/\r?\n/).filter(Boolean);
  assert.ok(lista.includes('README.md'));
  assert.ok(!lista.some((l) => l.includes('.env')));
}));
