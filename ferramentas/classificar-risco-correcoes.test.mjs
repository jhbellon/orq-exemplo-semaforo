import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classificarRisco } from './classificar-risco.mjs';

const CLI = fileURLToPath(new URL('./classificar-risco.mjs', import.meta.url));
const mud = (p) => ({ caminho: 'src/x.ts', status: 'M', linhasNovas: [], linhasApagadas: [], conteudoAtual: '', ...p });
const tem = (r, tema) => r.critica === true && r.temas.includes(tema);

function repoTeste(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-corr-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
  const grava = (rel, txt) => { const p = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
  try {
    git('init', '-q'); git('config', 'user.name', 'Teste'); git('config', 'user.email', 'teste@example.com');
    grava('docs/projeto/ROPA.yaml', 'tabelas:\n  users:\n    colunas:\n      email:\n        classificacao: "pii"\n');
    grava('docs/projeto/GLOSSARIO.md', '| Palavra | Significado | Guarda dado pessoal? |\n|---|---|---|\n| CPF | Doc | sim |\n');
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    return fn({ dir, git, grava });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('achado 2: diff binário em arquivo de código (byte nulo ou .gitattributes -diff) vira crítico e .gitattributes entra em semaforo', () => repoTeste(({ dir, git, grava }) => {
  const rodar = () => JSON.parse(spawnSync(process.execPath, [CLI, 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout);
  assert.ok(tem(classificarRisco([mud({ caminho: '.gitattributes', linhasNovas: ['*.ts -diff'] })]), 'semaforo'), '.gitattributes -> semaforo');

  grava('src/bin.ts', 'export const a = 1;\n');
  git('add', '-A'); git('commit', '-q', '-m', 'add bin.ts');
  fs.writeFileSync(path.join(dir, 'src', 'bin.ts'), Buffer.from('const x = process.env.SECRET;\0\n'));
  assert.equal(rodar().critica, true, 'arquivo .ts com byte nulo deve ser crítico');

  git('checkout', '--', 'src/bin.ts');
  grava('.gitattributes', '*.ts -diff\n');
  git('add', '-A'); git('commit', '-q', '-m', 'add gitattributes');
  grava('src/bin.ts', 'export const a = 2;\n');
  assert.equal(rodar().critica, true, 'arquivo .ts com -diff no .gitattributes deve ser crítico');
}));

test('achado 3: login em camelCase, SERVICE_ROLE com underscore e desestruturação de process.env', () => {
  for (const linha of ['await verifySession();', 'const s = await getServerSession(opts);', 'const u = await requireUser();']) {
    assert.ok(tem(classificarRisco([mud({ linhasApagadas: [linha] })]), 'login'), `apagada login: ${linha}`);
    assert.ok(tem(classificarRisco([mud({ linhasNovas: [linha] })]), 'login'), `nova login: ${linha}`);
  }
  for (const linha of [
    'const { SUPABASE_SERVICE_ROLE_KEY } = process.env;',
    'const { ASAAS_API_KEY } = process.env;',
    'const k = env.SUPABASE_SERVICE_ROLE_KEY;',
    'const env = process.env;',
  ]) {
    assert.ok(tem(classificarRisco([mud({ linhasNovas: [linha] })]), 'segredo'), `segredo: ${linha}`);
  }
  assert.equal(classificarRisco([mud({ caminho: 'src/components/Info.tsx', linhasNovas: ['const { NODE_ENV } = process.env;'] })]).critica, false);
});

test('achado 7: dinheiro preserva URLs com // em string e aceita plurais (pagamentos, webhooks, cobrancas)', () => {
  const rUrl = classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ["await fetch('https://api.asaas.com/v3/payments');"] })]);
  assert.ok(tem(rUrl, 'dinheiro'), 'URL com https://api.asaas.com deve marcar dinheiro');
  for (const caminho of ['src/app/api/pagamentos/route.ts', 'src/app/api/webhooks/route.ts', 'src/domains/cobrancas/lista.ts']) {
    assert.ok(tem(classificarRisco([mud({ caminho })]), 'dinheiro'), `plural no caminho: ${caminho}`);
  }
  assert.ok(tem(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ['listarPagamentos();'] })]), 'dinheiro'), 'plural no código');
  assert.equal(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ['const a = 1; // pagamento depois'] })]).critica, false);
});

test('achado 8: arquivos de configuração do semáforo e testes-modelo entram no tema semaforo', () => {
  const caminhos = [
    'eslint.config.mjs', 'vitest.config.ts', 'playwright.config.ts',
    '.gitleaks.toml', 'package.json', 'lighthouserc.json', 'testes-modelo/isolamento/isolamento.test.ts',
  ];
  for (const caminho of caminhos) {
    assert.ok(tem(classificarRisco([mud({ caminho })]), 'semaforo'), caminho);
  }
});

test('N1: auth(), requireAuth, currentUser, authorize, isAuthenticated, ensureLoggedIn e redirect("/login") apagado viram login', () => {
  for (const linha of [
    'if (!(await auth())) redirect("/login");',
    'await requireAuth();',
    'const user = await currentUser();',
    'await authorize(req);',
    'if (!isAuthenticated()) return null;',
    'await ensureLoggedIn();',
  ]) {
    assert.ok(tem(classificarRisco([mud({ linhasApagadas: [linha] })]), 'login'), `apagada: ${linha}`);
    assert.ok(tem(classificarRisco([mud({ linhasNovas: [linha] })]), 'login'), `nova: ${linha}`);
  }
  assert.ok(tem(classificarRisco([mud({ linhasApagadas: ["redirect('/login');"] })]), 'login'), "apagada: redirect('/login')");
  // Controle: não disparar falso alarme em author() ou redirect('/sobre')
  assert.equal(classificarRisco([mud({ linhasApagadas: ["const a = author(); redirect('/sobre');"] })]).critica, false);
});

test('N2: variaveisSecretas com qualquer prefixo, process["env"], SUPABASE_SECRET_KEY e serviceRoleKey viram segredo', () => repoTeste(({ dir, grava }) => {
  const opcoes = { variaveisSecretas: ['SUPABASE_SERVICE_ROLE_KEY', 'ASAAS_API_KEY', 'ASAAS_WEBHOOK_TOKEN'] };
  for (const linha of [
    'const k = env.ASAAS_API_KEY;',
    'const k = env.SUPABASE_SECRET_KEY;',
    "const k = process['env'].ASAAS_API_KEY;",
    'const k = process["env"]["DATABASE_URL"];',
    'const k = config.serviceRoleKey;',
  ]) {
    assert.ok(tem(classificarRisco([mud({ linhasNovas: [linha] })], opcoes), 'segredo'), `nova: ${linha}`);
    assert.ok(tem(classificarRisco([mud({ linhasApagadas: [linha] })], opcoes), 'segredo'), `apagada: ${linha}`);
  }
  // CLI / classificarProjeto lê variaveisSecretas do semaforo.config.json quando existe
  grava('semaforo.config.json', JSON.stringify({ variaveisSecretas: ['MINHA_CHAVE_PRIVADA'] }));
  grava('src/uso.ts', 'export const k = env.MINHA_CHAVE_PRIVADA;\n');
  const r = spawnSync(process.execPath, [CLI, 'HEAD'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(tem(out, 'segredo'), 'CLI deve ler variaveisSecretas do semaforo.config.json');
}));

test('N3: caminhos e código com payment(s), boleto(s), fatura(s), assinatura(s), checkout, billing, stripe e invoice viram dinheiro', () => {
  for (const caminho of [
    'src/app/api/payments/route.ts',
    'src/domains/boletos/gerar.ts',
    'src/app/checkout/page.tsx',
    'src/lib/stripe.ts',
    'src/lib/billing.ts',
    'src/domains/faturas/lista.ts',
    'src/domains/assinaturas/plano.ts',
    'src/lib/invoice.ts',
  ]) {
    assert.ok(tem(classificarRisco([mud({ caminho })]), 'dinheiro'), `caminho: ${caminho}`);
  }
  for (const linha of ['await createPayment();', 'gerarBoleto();', 'emitirFatura();', 'cancelarAssinatura();', 'criarCheckout();', 'syncBilling();', 'stripe.charges.create();', 'sendInvoice();']) {
    assert.ok(tem(classificarRisco([mud({ linhasNovas: [linha] })]), 'dinheiro'), `código: ${linha}`);
  }
});

test('N5: tsconfig.json, .jscpd.json, .gitleaksignore, orquestrador.json, .npmrc, .eslintrc.* e vitest.setup.ts viram semaforo', () => {
  for (const caminho of [
    'tsconfig.json',
    '.jscpd.json',
    '.gitleaksignore',
    'orquestrador.json',
    '.npmrc',
    '.eslintrc.json',
    '.eslintrc.cjs',
    'vitest.setup.ts',
  ]) {
    assert.ok(tem(classificarRisco([mud({ caminho })]), 'semaforo'), caminho);
  }
});

test('7 (resto): URL em linha de continuação de template literal não é apagada como comentário', () => {
  for (const linha of [
    'https://api.asaas.com/v3/payments`;',
    '  https://api.asaas.com/v3/payments',
    '  //api.asaas.com/v3/payments`;',
  ]) {
    assert.ok(tem(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: [linha] })]), 'dinheiro'), `template: ${linha}`);
  }
  // Comentário comum continua ignorado
  assert.equal(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ['const a = 1; // pagamento depois'] })]).critica, false);
  assert.equal(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ['const a = `ok`; // pagamento depois'] })]).critica, false);
});
