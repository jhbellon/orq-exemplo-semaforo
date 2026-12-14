import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TEMAS_CRITICOS } from './cabecalho-fatia.mjs';
import { classificarRisco, lerColunasSensiveisRopa, lerTermosPessoaisGlossario } from './classificar-risco.mjs';

const CLI = fileURLToPath(new URL('./classificar-risco.mjs', import.meta.url));
const mud = (p) => ({ caminho: 'src/x.ts', status: 'M', linhasNovas: [], linhasApagadas: [], conteudoAtual: '', ...p });
const tem = (r, tema) => r.critica === true && r.temas.includes(tema);

test('classificarRisco só devolve temas que existem em TEMAS_CRITICOS', () => {
  const r = classificarRisco([
    mud({ caminho: 'supabase/migrations/001.sql', linhasNovas: ['create table x (id int);', 'create policy p on x;'] }),
    mud({ caminho: '.github/workflows/semaforo.yml' }),
    mud({ caminho: 'src/middleware.ts', linhasNovas: ['const k = process.env.ASAAS_API_KEY;'] }),
    mud({ caminho: 'src/app/api/asaas/nfse/route.ts', conteudoAtual: "import { x } from '@/domains/a/dal';" }),
  ]);
  for (const t of r.temas) assert.ok(TEMAS_CRITICOS.includes(t), t);
});

// ---- Tabela da Tarefa 4 (uma prova por linha) ----
test('linha 1: caminho de login (middleware, proxy, next.config, auth/login/session)', () => {
  for (const caminho of ['src/middleware.ts', 'proxy.ts', 'next.config.mjs', 'src/auth/guard.ts', 'src/app/login/page.tsx', 'src/lib/session.ts']) {
    const r = classificarRisco([mud({ caminho })]);
    assert.ok(tem(r, 'login'), caminho);
  }
  // palavra inteira: author.ts não dispara login
  assert.equal(classificarRisco([mud({ caminho: 'src/author.ts' })]).critica, false);
});

test('linha 2: linhas de código de login (novas e apagadas — checagem de sessão apagada conta)', () => {
  for (const linha of ['const s = await getSession();', 'const { data } = await supabase.auth.getUser();', 'if (!session) redirect("/login");', 'supabase.auth.signOut();']) {
    assert.ok(tem(classificarRisco([mud({ linhasNovas: [linha] })]), 'login'), `nova: ${linha}`);
    assert.ok(tem(classificarRisco([mud({ linhasApagadas: [linha] })]), 'login'), `apagada: ${linha}`);
  }
});

test('linha 3: caminhos do próprio semáforo e travas -> semaforo', () => {
  const caminhos = [
    '.github/workflows/semaforo.yml',
    'ferramentas/semaforo.mjs',
    'semaforo.config.json',
    'tests/isolamento/isolamento.test.ts',
    'tests/e2e/tela.spec.ts',
    '.claude/settings.json',
    '.agents/hooks.json',
  ];
  for (const caminho of caminhos) {
    assert.ok(tem(classificarRisco([mud({ caminho })]), 'semaforo'), caminho);
  }
});

test('linha 4: supabase/migrations/** -> rls e banco', () => {
  const r = classificarRisco([mud({ caminho: 'supabase/migrations/20261212_pedidos.sql', status: 'A' })]);
  assert.ok(tem(r, 'rls'));
  assert.ok(tem(r, 'banco'));
});

test('linha 5: linhas de SQL de RLS (inclusive drop policy numa linha apagada)', () => {
  const comandos = [
    'CREATE POLICY p_sel ON pedidos FOR SELECT USING (true);',
    'alter policy p_sel on pedidos;',
    'drop policy p_sel on pedidos;',
    'alter table pedidos enable row level security;',
    'alter table pedidos disable row level security;',
    'grant select on pedidos to anon;',
    'revoke all on pedidos from anon;',
    'create function f() returns void language sql security definer as $$ $$;',
  ];
  for (const sql of comandos) {
    assert.ok(tem(classificarRisco([mud({ caminho: 'db/init.sql', linhasNovas: [sql] })]), 'rls'), `nova: ${sql}`);
    assert.ok(tem(classificarRisco([mud({ caminho: 'db/init.sql', linhasApagadas: [sql] })]), 'rls'), `apagada: ${sql}`);
  }
});

test('linha 6: DAL, actions, "use server" no conteudoAtual e route.ts com DAL/Supabase -> banco', () => {
  assert.ok(tem(classificarRisco([mud({ caminho: 'src/domains/pedidos/dal.ts' })]), 'banco'));
  assert.ok(tem(classificarRisco([mud({ caminho: 'src/app/pedidos/actions.ts' })]), 'banco'));
  // Review Focus #3: função nova num arquivo que tem "use server" na linha 1 (fora do diff)
  const rUseServer = classificarRisco([mud({
    caminho: 'src/domains/pedidos/mutacoes.ts',
    linhasNovas: ['export async function criarPedido() { return 1; }'],
    conteudoAtual: '"use server";\n\nexport async function criarPedido() { return 1; }\n',
  })]);
  assert.ok(tem(rUseServer, 'banco'));
  // route.ts importando DAL ou cliente do Supabase
  const rRotaDal = classificarRisco([mud({
    caminho: 'src/app/api/pedidos/route.ts',
    conteudoAtual: "import { listarPedidos } from '@/domains/pedidos/dal';\nexport async function GET() {}\n",
  })]);
  assert.ok(tem(rRotaDal, 'banco'));
  const rRotaSupa = classificarRisco([mud({
    caminho: 'app/api/itens/route.ts',
    conteudoAtual: "import { createClient } from '@/lib/supabase/server';\nexport async function GET() {}\n",
  })]);
  assert.ok(tem(rRotaSupa, 'banco'));
});

test('linha 7: service_role e process.env secreto -> segredo (NODE_ENV e NEXT_PUBLIC_* não)', () => {
  for (const linha of [
    "const k = process.env['SUPABASE_SERVICE_ROLE_KEY'];",
    'const k = process.env["ASAAS_API_KEY"];',
    'const k = process.env.DATABASE_URL;',
    'const role = "service_role";',
  ]) {
    assert.ok(tem(classificarRisco([mud({ linhasNovas: [linha] })]), 'segredo'), linha);
    assert.ok(tem(classificarRisco([mud({ linhasApagadas: [linha] })]), 'segredo'), `apagada: ${linha}`);
  }
  for (const segura of [
    'const dev = process.env.NODE_ENV === "development";',
    'const url = process.env.NEXT_PUBLIC_SITE_URL;',
    'const ci = process.env.CI;',
    'const env = process.env.VERCEL_ENV;',
    'const rt = process.env.NEXT_RUNTIME;',
  ]) {
    assert.equal(classificarRisco([mud({ caminho: 'src/components/Info.tsx', linhasNovas: [segura] })]).critica, false, segura);
  }
});

test('linha 8: dinheiro no caminho ou em código (fora de texto de tela)', () => {
  for (const caminho of ['src/lib/asaas.ts', 'src/app/api/pix/route.ts', 'src/lib/webhook.ts', 'src/domains/cobranca/x.ts', 'src/domains/pagamento/x.ts']) {
    assert.ok(tem(classificarRisco([mud({ caminho })]), 'dinheiro'), caminho);
  }
  assert.ok(tem(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ['await processarPagamento(pedido);'] })]), 'dinheiro'));
  assert.ok(tem(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ['const cobranca = gerarCobranca();'] })]), 'dinheiro'));
  // texto de tela em componente não deve dar falso alarme
  const rTela = classificarRisco([mud({
    caminho: 'src/components/Resumo.tsx',
    linhasNovas: ['export function Resumo() { return <button title="Ir para pagamento">Pagar com Pix</button>; }'],
  })]);
  assert.equal(rTela.critica, false);
});

test('linha 9: fiscal no caminho ou em linhas de código', () => {
  for (const caminho of ['src/lib/nfse.ts', 'src/domains/nota-fiscal/x.ts', 'src/lib/fiscal.ts']) {
    assert.ok(tem(classificarRisco([mud({ caminho })]), 'fiscal'), caminho);
  }
  assert.ok(tem(classificarRisco([mud({ caminho: 'src/lib/x.ts', linhasNovas: ['emitirNfse(pedido);'] })]), 'fiscal'));
});

test('linha 10: dado-pessoal em .sql, DAL, rota e ação (add column, create table, ROPA, glossário)', () => {
  assert.ok(tem(classificarRisco([mud({ caminho: 'db/01.sql', linhasNovas: ['ALTER TABLE t ADD COLUMN obs text;'] })]), 'dado-pessoal'));
  assert.ok(tem(classificarRisco([mud({ caminho: 'db/01.sql', linhasNovas: ['CREATE TABLE clientes (id uuid);'] })]), 'dado-pessoal'));
  const rCol = classificarRisco(
    [mud({ caminho: 'src/domains/clientes/dal.ts', linhasNovas: ['select customer_document from fiscal_invoices'] })],
    { colunasSensiveis: ['email', 'customer_document'] },
  );
  assert.ok(tem(rCol, 'dado-pessoal'));
  const rTermo = classificarRisco(
    [mud({ caminho: 'src/app/clientes/actions.ts', linhasNovas: ['const cpf = dados.cpf;'] })],
    { termosPessoais: ['CPF'] },
  );
  assert.ok(tem(rTermo, 'dado-pessoal'));
});

// ---- Controles negativos (sem falso alarme) e casos de borda ----
test('controles não críticos: Botao.tsx com "Digite seu email", NODE_ENV e app/sobre/route.ts sem DAL', () => {
  const r = classificarRisco([
    mud({ caminho: 'src/components/Botao.tsx', linhasNovas: ['<input placeholder="Digite seu email" />', 'const m = "Digite seu email";'] }),
    mud({ caminho: 'src/components/Banner.tsx', linhasNovas: ['if (process.env.NODE_ENV === "production") return null;'] }),
    mud({ caminho: 'app/sobre/route.ts', linhasNovas: ['export async function GET() { return Response.json({ ok: true }); }'], conteudoAtual: 'export async function GET() { return Response.json({ ok: true }); }\n' }),
  ], { colunasSensiveis: ['email', 'full_name'], termosPessoais: ['email', 'CPF'] });
  assert.equal(r.critica, false, `motivos inesperados: ${r.motivos.join(' | ')}`);
  assert.deepEqual(r.temas, []);
});

test('arquivo acima de 2 MB marca segredo com motivo claro; caminhoAntigo também vale', () => {
  const rGrande = classificarRisco([mud({ caminho: 'src/blob.ts', grandeDemais: true })]);
  assert.ok(tem(rGrande, 'segredo'));
  assert.match(rGrande.motivos.join(' '), /arquivo grande demais para ler/);

  const rRen = classificarRisco([mud({ caminho: 'src/util.ts', caminhoAntigo: 'src/auth/antigo.ts', status: 'R' })]);
  assert.ok(tem(rRen, 'login'));
});

// ---- Leitores de ROPA e Glossário ----
test('lerColunasSensiveisRopa lê formato de 2 espaços do kit e ignora public', () => {
  const yaml = [
    'tabelas:',
    '  users:',
    '    descricao: "Contas"',
    '    colunas:',
    '      id:',
    '        classificacao: "public"',
    '      email:',
    '        classificacao: "pii" # dado pessoal',
    '      saude:',
    '        classificacao: sensitive_pii',
    '  pagamentos:',
    '    colunas:',
    '      chave_pix:',
    '        classificacao: "financial"',
    '      documento:',
    '        classificacao: "legal_retention"',
  ].join('\n');
  assert.deepEqual(lerColunasSensiveisRopa(yaml).sort(), ['chave_pix', 'documento', 'email', 'saude']);
});

test('lerTermosPessoaisGlossario pega linhas com sim e ignora não e placeholder', () => {
  const md = [
    '# Glossário',
    '| Palavra | Significado | Guarda dado pessoal? |',
    '|---|---|---|',
    '| <termo do negócio> | exemplo | sim |',
    '| tenant (cliente) | Empresa | não |',
    '| CPF | Documento | sim |',
    '| telefone (celular) | Contato | Sim |',
  ].join('\n');
  assert.deepEqual(lerTermosPessoaisGlossario(md).sort(), ['CPF', 'telefone']);
});

// ---- CLI em repositório Git temporário ----
function repoTeste(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
  const grava = (rel, txt) => { const p = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
  try {
    git('init', '-q');
    git('config', 'user.name', 'Teste');
    git('config', 'user.email', 'teste@example.com');
    grava('docs/projeto/ROPA.yaml', 'tabelas:\n  users:\n    colunas:\n      email:\n        classificacao: "pii"\n');
    grava('docs/projeto/GLOSSARIO.md', '| Palavra | Significado | Guarda dado pessoal? |\n|---|---|---|\n| CPF | Doc | sim |\n');
    grava('src/components/Botao.tsx', 'export const Botao = () => <button>Ok</button>;\n');
    grava('src/domains/x/mut.ts', '"use server";\n\nexport async function a() { return 1; }\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    return fn({ dir, git, grava });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('CLI: migração nova não rastreada e edição em arquivo "use server" dão crítico; texto comum dá não crítico', () => repoTeste(({ dir, grava }) => {
  const rodar = () => spawnSync(process.execPath, [CLI, 'HEAD'], { cwd: dir, encoding: 'utf8' });
  // 1. mudança comum
  grava('src/components/Botao.tsx', 'export const Botao = () => <button>Digite seu email</button>;\n');
  let r = rodar();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).critica, false);

  // 2. nova função no arquivo que já tinha "use server" na linha 1
  grava('src/domains/x/mut.ts', '"use server";\n\nexport async function a() { return 1; }\nexport async function b() { return 2; }\n');
  r = rodar();
  assert.equal(r.status, 0, r.stderr);
  let out = JSON.parse(r.stdout);
  assert.equal(out.critica, true);
  assert.ok(out.temas.includes('banco'));

  // 3. migração nova ainda não adicionada ao Git (Review Focus #3)
  grava('supabase/migrations/002_nova.sql', 'CREATE TABLE t (id uuid);\n');
  r = rodar();
  assert.equal(r.status, 0, r.stderr);
  out = JSON.parse(r.stdout);
  assert.ok(out.temas.includes('rls'));
  assert.ok(out.temas.includes('banco'));
  assert.ok(out.temas.includes('dado-pessoal'));
}));

test('CLI: sem ROPA/glossário marca dado-pessoal com motivo claro', () => repoTeste(({ dir }) => {
  fs.rmSync(path.join(dir, 'docs', 'projeto', 'ROPA.yaml'));
  const r = spawnSync(process.execPath, [CLI, 'HEAD'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.critica, true);
  assert.ok(out.temas.includes('dado-pessoal'));
  assert.match(out.motivos.join(' '), /não consegui ler o ROPA\/glossário/);
}));
