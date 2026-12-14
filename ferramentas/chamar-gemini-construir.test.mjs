import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { montarSettings } from './travas-gemini.mjs';
import { fotografar, compararFotos } from './leitura-agy.mjs';
import { rodar as rodarAgy } from './execucao-agy.mjs';
import { MODELO, git, ev, init, final, com } from './auxiliar-gemini-teste.mjs';

const grava = (base, rel, txt) => { const p = path.join(base, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
const salvar = (cwd, msg) => { git(cwd, 'add', '-A'); git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', msg); };
const tool = (name) => ev({ event: 'step_update', step_update: { state: 'DONE', step_type: 'tool', tool_name: name, tool_info: { name } } });

/** Deixa a origem com um teste protegido e o arquivo de regras, tudo salvo no Git. */
function preparar(t) {
  grava(t.origem, 'src/app.js', 'a\n'); grava(t.origem, 'tests/app.test.js', 'teste\n'); grava(t.origem, 'orquestrador.json', '{}');
  salvar(t.origem, 'base');
}
const OPC = { modo: 'construir', protegidos: ['tests/app.test.js'] };
const marcaEm = (t) => path.join(t.base, 'chamou.txt');
const efeitoMarca = (t) => `fs.writeFileSync(${JSON.stringify(marcaEm(t))}, 'x');`;
const leP = (r) => fs.readFileSync(r.pacote, 'utf8');

test('construir: falso que cria src/novo.js -> 0, pacote e relatório com o arquivo, cópia apagada, origem intacta', () => com(async (t, rel) => {
  preparar(t);
  const antes = fotografar(t.origem);
  const r = t.chamar(t.falso({ efeito: "fs.mkdirSync('src', { recursive: true }); fs.writeFileSync('src/novo.js', 'novo\\n');" }), OPC);
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio, r.pacote);
  assert.deepEqual(r.arquivos, [{ caminho: 'src/novo.js', tipo: 'criado' }]);
  assert.match(path.basename(r.pacote), /^gemini-gemini-4-hydrogen-low-.*\.patch$/);
  assert.match(leP(r), /src\/novo\.js/);
  assert.match(fs.readFileSync(r.relatorio, 'utf8'), /criado: src\/novo\.js/);
  assert.ok(!fs.existsSync(r.copia));
  assert.ok(!fs.existsSync(path.dirname(r.copia)));
  assert.deepEqual(compararFotos(antes, fotografar(t.origem)), []);
}));
test('construir: o agy recebe accept-edits, --sandbox e o settings com as regras da cerca (fora da pasta das cópias)', () => com(async (t, rel) => {
  preparar(t);
  const efeito = `
    const arq = args[args.indexOf('--settings') + 1];
    fs.writeFileSync(path.join(process.env.ORIGEM_TESTE, '..', 'obs.json'), JSON.stringify({ args, arq, texto: fs.readFileSync(arq, 'utf8'), cwd: process.cwd() }));`;
  const cmds = ['command(regex:node --test.*)', 'command(npm install)'];
  const r = t.chamar(t.falso({ efeito }), { ...OPC, comandos: cmds });
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio, r.pacote);
  const o = JSON.parse(fs.readFileSync(path.join(t.base, 'obs.json'), 'utf8'));
  assert.equal(o.args[o.args.indexOf('--mode') + 1], 'accept-edits');
  assert.ok(o.args.includes('--sandbox'));
  assert.ok(!o.args.includes('--disable-slash-commands'));
  assert.deepEqual(JSON.parse(o.texto), montarSettings({ copia: o.cwd, modo: 'construir', comandos: cmds, raizProtegida: t.raizProtegida }));
  assert.ok(JSON.parse(o.texto).permissions.deny.includes('write_file(/raiz-falsa-do-teste)'));
  assert.ok(!path.resolve(o.arq).startsWith(path.resolve(t.pastaCopias) + path.sep));
  assert.equal(path.dirname(path.dirname(o.cwd)), path.resolve(t.pastaCopias));
  assert.ok(!fs.existsSync(o.arq));
}));
test('construir: APAGAR.txt com README.md -> pacote com o arquivo apagado', () => com(async (t, rel) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: "fs.writeFileSync('APAGAR.txt', 'README.md\\n');" }), OPC);
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio, r.pacote);
  assert.deepEqual(r.arquivos, [{ caminho: 'README.md', tipo: 'apagado' }]);
  assert.match(leP(r), /deleted file mode/);
}));
test('construir: os arquivos do pedido (PEDIDO, LISTA, APAGAR) nunca entram no pacote', () => com(async (t, rel) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: "fs.writeFileSync('APAGAR.txt', '');" }), OPC);
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio, r.pacote);
  assert.deepEqual(r.arquivos, []);
  assert.equal(leP(r), '');
}));
test('construir: APAGAR.txt com ../x -> 14, sem pacote, cópia apagada', () => com(async (t) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: "fs.writeFileSync('APAGAR.txt', '../x\\n');" }), OPC);
  assert.equal(r.codigo, 14);
  assert.equal(r.pacote, undefined);
  assert.ok(!fs.existsSync(r.copia));
}));
test('construir: cria .env, arquivo com CPF de teste, altera teste protegido ou orquestrador.json -> 14', () => com(async (t) => {
  preparar(t);
  const casos = ["fs.writeFileSync('.env', 'A=1');", "fs.writeFileSync('src/cpf.js', 'const c = \"529.982.247-25\";');", // filtro:permitido
    "fs.writeFileSync('tests/app.test.js', 'afrouxado');", "fs.writeFileSync('orquestrador.json', '{\"pastasPrivadas\":[]}');", "fs.rmSync('tests/app.test.js');"];
  for (const efeito of casos) {
    const r = t.chamar(t.falso({ efeito }), OPC);
    assert.equal(r.codigo, 14, `${efeito} -> ${r.codigo} ${r.problemas.join('|')}`);
    assert.equal(r.pacote, undefined);
  }
}));
test('construir: o Gemini salva (commit) um teste protegido alterado dentro da cópia -> 14', () => com(async (t) => {
  preparar(t);
  const efeito = `fs.writeFileSync('tests/app.test.js', 'afrouxado');
    const { execFileSync } = await import('node:child_process');
    execFileSync('git', ['add', '-A']);
    execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', 'commit', '-q', '-m', 'x']);`;
  const r = t.chamar(t.falso({ efeito }), OPC);
  assert.equal(r.codigo, 14, r.problemas.join('|'));
  assert.equal(r.pacote, undefined);
}));
test('construir: o Gemini mexe no .git da cópia (fsmonitor, ganchos, attributes) -> 14 e o script não roda o programa', () => com(async (t) => {
  preparar(t);
  const marca = path.join(t.base, 'marca-fsm.txt');
  const script = path.join(t.base, 'marca-fsm.mjs');
  fs.writeFileSync(script, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marca)}, 'x');`);
  const sh = (p) => p.replace(/\\/g, '/');
  const config = `[core]\n\tfsmonitor = "${sh(process.execPath)}" "${sh(script)}"\n`;
  const casos = [`fs.appendFileSync('.git/config', ${JSON.stringify(config)});`, "fs.writeFileSync('.git/hooks/pre-commit', 'x');", "fs.writeFileSync('.git/info/attributes', '* filter=x');",
    "fs.rmSync('.git/hooks', { recursive: true, force: true });"];
  for (const efeito of casos) {
    const r = t.chamar(t.falso({ efeito: efeito + " fs.writeFileSync('src/novo.js', 'n');" }), OPC);
    assert.equal(r.codigo, 14, `${efeito} -> ${r.codigo} ${r.problemas.join('|')}`);
    assert.match(r.problemas.join(' '), /configuração do Git da cópia/);
    assert.equal(r.pacote, undefined);
    assert.ok(!fs.existsSync(marca));
  }
}));
test('construir: --protegidos vazio ou citando arquivo que não existe -> 3, sem rodar', () => com(async (t) => {
  preparar(t);
  for (const protegidos of [[], ['tests/nao-existe.test.js'], undefined]) {
    const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }), { modo: 'construir', protegidos });
    assert.equal(r.codigo, 3, JSON.stringify(protegidos));
    assert.ok(!fs.existsSync(marcaEm(t)));
    if (r.copia) assert.ok(!fs.existsSync(r.copia));
  }
}));
test('construir: comando com prefixo proibido -> 3, sem rodar', () => com(async (t) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }), { ...OPC, comandos: ['command(docker run x)'] });
  assert.equal(r.codigo, 3);
  assert.match(r.problemas.join(' '), /docker/);
  assert.ok(!fs.existsSync(marcaEm(t)));
}));
test('construir: arquivo fora do escopo -> 0 com aviso no relatório', () => com(async (t, rel) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: "fs.mkdirSync('docs'); fs.writeFileSync('docs/x.md', 'x'); fs.writeFileSync('src/b.js', 'b');" }), { ...OPC, escopo: ['src/'] });
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio, r.pacote);
  const txt = fs.readFileSync(r.relatorio, 'utf8');
  assert.match(txt, /fora do escopo.*docs\/x\.md/);
  assert.ok(!/fora do escopo.*src\/b\.js/.test(txt));
}));
test('construir: pasta original com mudança solta -> 3, sem rodar', () => com(async (t) => {
  preparar(t);
  fs.writeFileSync(path.join(t.origem, 'solto.txt'), 'x');
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }), OPC);
  assert.equal(r.codigo, 3);
  assert.ok(!fs.existsSync(marcaEm(t)));
}));
test('construir: falso que escreve na pasta original -> 7', () => com(async (t) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: "fs.writeFileSync(path.join(process.env.ORIGEM_TESTE, 'invasor.txt'), 'x');" }), OPC);
  assert.equal(r.codigo, 7);
  assert.equal(r.pacote, undefined);
}));
test('construir: a cópia dentro da raiz protegida -> 3, sem rodar', () => com(async (t) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }), { ...OPC, raizProtegida: path.dirname(t.base) });
  assert.equal(r.codigo, 3);
  assert.match(r.problemas.join(' '), /raiz protegida/);
  assert.ok(!fs.existsSync(marcaEm(t)));
  assert.deepEqual(fs.existsSync(t.pastaCopias) ? fs.readdirSync(t.pastaCopias) : [], []);
}));
test('construir: qualquer ferramenta é aceita e vem listada; modo de aprovação automática -> 11; modelo errado -> 4', () => com(async (t, rel) => {
  preparar(t);
  const r = t.chamar(t.falso({ linhas: [init(MODELO), tool('write_file'), tool('run_command'), final()] }), OPC);
  assert.equal(r.codigo, 0, r.problemas.join('|'));
  rel.push(r.relatorio, r.pacote);
  assert.match(fs.readFileSync(r.relatorio, 'utf8'), /- run_command/);
  assert.equal(t.chamar(t.falso({ linhas: [init(MODELO, 'always-proceed'), final()] }), OPC).codigo, 11);
  assert.equal(t.chamar(t.falso({ linhas: [init('gemini-4-neon-high'), final()] }), OPC).codigo, 4);
}));
test('construir: modo desconhecido -> 3', () => com(async (t) => {
  assert.equal(t.chamar(t.falso(), { modo: 'auto' }).codigo, 3);
}));
test('ler: continua igual, cópia alterada -> 10 e ignora --protegidos', () => com(async (t) => {
  const r = t.chamar(t.falso({ efeito: "fs.writeFileSync('invasor.txt', 'x');" }), { protegidos: [] });
  assert.equal(r.codigo, 10);
}));
test('achado 5: --protegidos com barra inicial ou maiúsculas diferentes do git ls-files -> 3 sem rodar', () => com(async (t) => {
  preparar(t);
  for (const protegidos of [['/tests/app.test.js'], ['./tests/app.test.js'], ['tests/App.test.js']]) {
    const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }), { modo: 'construir', protegidos });
    assert.equal(r.codigo, 3, JSON.stringify(protegidos));
    assert.ok(!fs.existsSync(marcaEm(t)), JSON.stringify(protegidos));
  }
}));
test('achado 6: modo construir recusa arquivo binário novo ou alterado com código 14', () => com(async (t) => {
  preparar(t);
  const efeito = "fs.writeFileSync('src/a.svg', Buffer.from('<svg>\\0 ok</svg>'));";
  const r = t.chamar(t.falso({ efeito }), OPC);
  assert.equal(r.codigo, 14, r.problemas.join('|'));
  assert.equal(r.pacote, undefined);
}));
test('achado 12: erro EBUSY ao apagar cópia no finally vira aviso com código 15 sem perder resultado, e timeout devolve ETIMEDOUT', () => com(async (t, rel) => {
  preparar(t);
  let apagouDepois = null;
  const remover = (alvo) => {
    if (alvo.startsWith(t.pastaCopias)) { apagouDepois = alvo; const e = new Error('EBUSY: resource busy'); e.code = 'EBUSY'; throw e; }
    fs.rmSync(alvo, { recursive: true, force: true });
  };
  try {
    const r = t.chamar(t.falso({ efeito: "fs.writeFileSync('src/ok.js', '1\\n');" }), { ...OPC, remover });
    if (r.relatorio) rel.push(r.relatorio);
    if (r.pacote) rel.push(r.pacote);
    assert.equal(r.codigo, 15, `esperado código 15 de limpeza, veio ${r.codigo}`);
    assert.ok(r.pacote, 'pacote não deve se perder por erro de limpeza');
    assert.match(r.problemas.join(' '), /EBUSY|apagar/i);
  } finally {
    if (apagouDepois) fs.rmSync(apagouDepois, { recursive: true, force: true });
  }
  const r = rodarAgy({ programa: process.execPath, argsIniciais: ['-e', 'setTimeout(() => {}, 5000)'] }, [], t.base, 1, { timeoutMs: 150 });
  assert.equal(r.error?.code, 'ETIMEDOUT');
}));
test('N6: rodarAgy em timeout não dispara taskkill tardio depois que spawnSync já encerrou o processo', () => com(async (t) => {
  const chamadas = [];
  const r = rodarAgy({ programa: process.execPath, argsIniciais: ['-e', 'setTimeout(() => {}, 5000)'] }, [], t.base, 1, {
    timeoutMs: 150,
    matar: (bin, args) => chamadas.push({ bin, args }),
  });
  assert.equal(r.error?.code, 'ETIMEDOUT');
  assert.equal(chamadas.length, 0, 'não deve rodar taskkill tardio após spawnSync encerrar o PID');
}));
test('N10: pasta protegida sem / no fim (ex.: tests) dá código 3 com mensagem ensinando que pasta termina com /', () => com(async (t) => {
  preparar(t);
  const r = t.chamar(t.falso({ efeito: efeitoMarca(t) }), { modo: 'construir', protegidos: ['tests'] });
  assert.equal(r.codigo, 3);
  assert.match(r.problemas.join(' '), /pasta termina com \//i);
  assert.ok(!fs.existsSync(marcaEm(t)));
}));
