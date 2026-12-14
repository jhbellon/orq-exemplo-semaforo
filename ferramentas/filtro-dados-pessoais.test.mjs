import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validarCpf, validarCnpj, encontrarDadosPessoais } from './filtro-dados-pessoais.mjs';

test('cpf válido e inválido', () => {
  assert.equal(validarCpf('52998224725'), true); // filtro:permitido
  assert.equal(validarCpf('12345678909'), true); // filtro:permitido
  assert.equal(validarCpf('12345678900'), false); // filtro:permitido
  assert.equal(validarCpf('11111111111'), false); // filtro:permitido
});
test('cnpj válido', () => assert.equal(validarCnpj('11222333000181'), true)); // filtro:permitido
test('cpf formatado, cru, grudado e com espaços', () => {
  for (const t of ['529.982.247-25', '52998224725', 'cpf:52998224725', '{"cpf":"529 982 247 25"}']) // filtro:permitido
    assert.deepEqual(encontrarDadosPessoais(t).map(a => a.tipo), ['cpf'], t);
});
test('sequência de 11 dígitos que não é cpf não é achado', () =>
  assert.equal(encontrarDadosPessoais('pedido 12345678900').length, 0)); // filtro:permitido
test('e-mail real é achado; domínio reservado não', () => {
  assert.equal(encontrarDadosPessoais('fulano@empresa.com.br')[0].tipo, 'email'); // filtro:permitido
  assert.equal(encontrarDadosPessoais('teste@example.com').length, 0);
});
test('telefone com DDD é achado; número sem DDD não', () => {
  assert.equal(encontrarDadosPessoais('(27) 99876-5432')[0].tipo, 'telefone'); // filtro:permitido
  assert.equal(encontrarDadosPessoais('pedido 12345-6789').length, 0); // filtro:permitido
});
test('chaves', () => {
  for (const k of ['sk-' + 'a'.repeat(24), 'sb_secret_' + 'b'.repeat(24), '$aact_' + 'c'.repeat(24), // filtro:permitido
                   'AKIA' + 'D'.repeat(16), 'ghp_' + 'e'.repeat(36), '-----BEGIN RSA PRIVATE KEY-----', // filtro:permitido
                   'github_pat_' + 'f'.repeat(30), 'AIza' + 'g'.repeat(35), // filtro:permitido
                   'eyJ' + 'h'.repeat(20) + '.' + 'i'.repeat(20) + '.' + 'j'.repeat(20)]) // filtro:permitido
    assert.equal(encontrarDadosPessoais(k)[0]?.tipo, 'chave', k);
});
test('número da linha e trecho mascarado', () => {
  const [a] = encontrarDadosPessoais('ok\nok\nfulano@empresa.com.br'); // filtro:permitido
  assert.equal(a.linha, 3);
  assert.equal(a.trecho, 'ful***');
});

const CLI = path.join(import.meta.dirname, 'filtro-dados-pessoais.mjs');
const rodar = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'filtro-'));

test('CLI: arquivo UTF-16LE com BOM contendo cpf dá código 1', () => {
  const dir = tmp();
  try {
    const f = path.join(dir, 'a.txt');
    fs.writeFileSync(f, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('529.982.247-25\n', 'utf16le')])); // filtro:permitido
    const r = rodar(f);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /cpf/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('CLI: arquivo binário com byte 0 é pulado, código 0', () => {
  const dir = tmp();
  try {
    const f = path.join(dir, 'b.bin');
    fs.writeFileSync(f, Buffer.concat([Buffer.from([0x00, 0x01]), Buffer.from('529.982.247-25')])); // filtro:permitido
    const r = rodar(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Nenhum dado pessoal ou chave encontrado\./);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('CLI: caminho inexistente dá código 2 e "Não consegui ler:"', () => {
  const dir = tmp();
  try {
    const r = rodar(path.join(dir, 'nao-existe.txt'));
    assert.equal(r.status, 2);
    assert.match(r.stdout + r.stderr, /Não consegui ler:/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const tipos = (t, o) => encontrarDadosPessoais(t, o).map(a => a.tipo);

test('X1-1 separadores: tabulação, espaço inseparável, meia-risca e travessão', () => {
  for (const t of ['529\t982\t247\t25', '529.982.247–25', '529.982.247—25', '529 982 247-25']) // filtro:permitido
    assert.deepEqual(tipos(t), ['cpf'], JSON.stringify(t));
  assert.equal(tipos('529\t982\t247\t26').length, 0); // filtro:permitido
});

test('X1-2 telefone brasileiro em vários formatos', () => {
  const certos = ['27 99876-5432', '27-99876-5432', '(27) 9 9876-5432', '+55 27 9 9876-5432', // filtro:permitido
    '55 27 99876-5432', '5527998765432', '(027) 99876-5432', '+55-27-99876-5432', '(27) 3456-7890']; // filtro:permitido
  for (const t of certos) assert.deepEqual(tipos('tel ' + t), ['telefone'], t);
  assert.equal(tipos('pedido 12345-6789').length, 0); // filtro:permitido
  assert.equal(tipos('id 12345678').length, 0); // filtro:permitido
});

// CNPJ alfanumérico (IN RFB 2.229/2024): valor do caractere = código ASCII - 48 (A = 17 ... Z = 42),
// mesmos pesos e módulo 11 do CNPJ numérico; os 2 últimos caracteres são dígitos verificadores.
function gerarCnpjAlfa(base12) {
  let s = base12;
  for (const n of [12, 13]) {
    let soma = 0, peso = n - 7;
    for (let i = 0; i < n; i++) { soma += (s.charCodeAt(i) - 48) * peso; peso = peso === 2 ? 9 : peso - 1; }
    const r = soma % 11;
    s += r < 2 ? 0 : 11 - r;
  }
  return s;
}
test('X1-3 CNPJ alfanumérico válido é achado, com e sem máscara; inválido não', () => {
  const v = gerarCnpjAlfa('12ABC34501DE'); // filtro:permitido
  const m = `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5, 8)}/${v.slice(8, 12)}-${v.slice(12)}`;
  assert.equal(validarCnpj(v), true);
  assert.deepEqual(tipos('cnpj ' + m), ['cnpj'], m);
  assert.deepEqual(tipos('cnpj:' + v), ['cnpj'], v);
  const errado = v.slice(0, 13) + ((Number(v[13]) + 1) % 10);
  assert.equal(validarCnpj(errado), false);
  assert.equal(tipos('cnpj ' + errado).length, 0);
  assert.equal(tipos('ABCDEFGHIJKLMN').length, 0);
});

test('X1-4 segredos com prefixos novos e URLs de conexão', () => {
  const x = (n, c = 'a1B2') => c.repeat(n);
  const chaves = ['sk_live_' + x(8), 'sk_test_' + x(8), 'rk_live_' + x(8), 'rk_test_' + x(8), 'whsec_' + x(8), // filtro:permitido
    'sbp_' + x(8), 'gho_' + x(10), 'ghu_' + x(10), 'ghs_' + x(10), 'ghr_' + x(10), 'sntrys_' + x(10), // filtro:permitido
    're_' + x(4, 'Ab1_') + 'Zz9Yy8Xx7', '-----BEGIN PRIVATE KEY-----', '-----BEGIN OPENSSH PRIVATE KEY-----', // filtro:permitido
    'postgres://app:Zq8x7Lm@db.interno:5432/x', 'postgresql://app:Zq8x7Lm@db.interno/x', // filtro:permitido
    'mysql://app:Zq8x7Lm@h/x', 'mongodb://app:Zq8x7Lm@h/x', 'mongodb+srv://app:Zq8x7Lm@h/x', 'redis://app:Zq8x7Lm@h:6379']; // filtro:permitido
  for (const k of chaves) assert.equal(tipos(k)[0], 'chave', k);
  assert.equal(tipos('resumo_de_pedido_pendente_hoje').length, 0);
  assert.equal(tipos('postgres://localhost:5432/banco').length, 0);
});

test('X1-4 segredo por nome de campo (JSON, YAML, .env, código)', () => {
  const certos = ['{"asaas-access-token":"b7L9xQ2nV8maE5zYcN6jR3vG4sT8wK2p"}', 'access_token=Ab12Cd34Ef56Gh78Ij', // filtro:permitido
    'authToken: "Ab12Cd34Ef56Gh78Ij"', 'const apiKey = "Ab12Cd34Ef56Gh78Ij"', 'client_secret: Ab12Cd34Ef56Gh78Ij', // filtro:permitido
    'SENHA=Ab12Cd34Ef56Gh78Ij', 'password: "Ab12Cd34Ef56Gh78Ij"', 'secret = Ab12Cd34Ef56Gh78Ij', "token: 'Ab12Cd34Ef56Gh78Ij'"]; // filtro:permitido
  for (const t of certos) assert.equal(tipos(t)[0], 'chave', t);
  for (const t of ['token: ""', 'password: "senha1"', 'password: <sua-senha-aqui>', 'token: process.env.TOKEN_DO_SERVICO_1', 'secret: z.string()'])
    assert.equal(tipos(t).length, 0, t);
});

test('X1-5 marcador só vale com permitirMarcador e no fim da linha, em comentário', () => {
  const linha = '529.982.247-25 // filtro:permitido'; // filtro:permitido
  assert.equal(encontrarDadosPessoais(linha).length, 1);
  assert.equal(encontrarDadosPessoais(linha, { permitirMarcador: true }).length, 0);
  assert.equal(encontrarDadosPessoais('x = 1 # filtro:permitido  ', { permitirMarcador: true }).length, 0);
  assert.equal(encontrarDadosPessoais('529.982.247-25 # filtro:permitido  ', { permitirMarcador: true }).length, 0); // filtro:permitido
  for (const t of ['{"nota":"filtro:permitido","cpf":"529.982.247-25"}', '529.982.247-25 filtro:permitido sk-' + 'a'.repeat(24), // filtro:permitido
    '529.982.247-25 // filtro:permitido e mais texto']) // filtro:permitido
    assert.ok(encontrarDadosPessoais(t, { permitirMarcador: true }).length >= 1, t);
});

const comArquivo = (nome, conteudo, fn) => {
  const dir = tmp();
  try { const f = path.join(dir, nome); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, conteudo); fn(f, dir); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const CPF = '529.982.247-25\n'; // filtro:permitido

test('X1-5 CLI: marcador vale só em *.test.*', () => {
  comArquivo('a.mjs', 'x = "529.982.247-25"; // filtro:permitido\n', f => assert.equal(rodar(f).status, 1)); // filtro:permitido
  comArquivo('a.test.mjs', 'x = "529.982.247-25"; // filtro:permitido\n', f => assert.equal(rodar(f).status, 0)); // filtro:permitido
});
test('X1-6 CLI: UTF-16LE e UTF-16BE sem BOM com cpf dá código 1', () => {
  comArquivo('a.txt', Buffer.from(CPF, 'utf16le'), f => assert.equal(rodar(f).status, 1));
  comArquivo('b.txt', Buffer.from(CPF, 'utf16le').swap16(), f => assert.equal(rodar(f).status, 1));
});
test('X1-6 CLI: BOM UTF-32 dá código 2', () =>
  comArquivo('a.txt', Buffer.from([0xff, 0xfe, 0, 0, 0x35, 0, 0, 0]), f => assert.equal(rodar(f).status, 2)));
test('X1-6 CLI: .log com byte nulo solto nunca dá 0; .png com nulos dá 0', () => {
  comArquivo('a.log', '\0cpf: 529.982.247-25', f => assert.ok([1, 2].includes(rodar(f).status))); // filtro:permitido
  comArquivo('b.png', Buffer.from([0x89, 0x50, 0, 0, 0, 0x0d]), f => assert.equal(rodar(f).status, 0));
});
test('X1-6 CLI: pastas puladas e arquivo grande', () => {
  for (const p of ['.next', '.vercel', 'dist', 'coverage'])
    comArquivo(path.join(p, 'a.txt'), CPF, f => assert.equal(rodar(path.dirname(path.dirname(f))).status, 0, p));
  comArquivo('g.txt', Buffer.alloc(2 * 1024 * 1024 + 1, 0x61), f => {
    const r = rodar(f);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /Pulado \(maior que 2 MB, confira à mão\)/);
  });
});

// ---- Micro-correção final ----
test('URL de conexão com senha codificada (%) é chave; placeholder não', () => {
  for (const t of ['postgresql://postgres:%21SenhaSegura@localhost:5432/db', // filtro:permitido
    'postgresql://postgres:%21SenhaSegura@db.proj.supabase.co:5432/postgres']) // filtro:permitido
    assert.equal(tipos(t)[0], 'chave', t);
  for (const s of ['<senha>', '{senha}', '$SENHA', '***'])
    assert.equal(tipos(`postgresql://postgres:${s}@localhost:5432/db`).length, 0, s);
});
test('telefone com meia-risca ou travessão', () => {
  assert.equal(tipos('(27) 99876–5432')[0], 'telefone'); // filtro:permitido
  assert.equal(tipos('(27) 99876—5432')[0], 'telefone'); // filtro:permitido
});
test('CNPJ alfanumérico em minúsculas só com a máscara oficial', () => {
  const v = gerarCnpjAlfa('12ABC34501DE'); // filtro:permitido
  const m = `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5, 8)}/${v.slice(8, 12)}-${v.slice(12)}`;
  assert.deepEqual(tipos('cnpj ' + m.toLowerCase()), ['cnpj']);
});
test('palavras comuns com números no fim não viram CNPJ alfanumérico', () => {
  // dígito verificador válido por acaso; eram falso alarme em referencias/
  assert.deepEqual(tipos('Ferramenta: Better Stack Uptime209.'), []);
  assert.deepEqual(tipos('Plano gratuito limitado + planos escalonados160.'), []);
});
test('CLI: chave.pem em UTF-16LE sem BOM e arquivo sem extensão nunca dão 0', () => {
  const chave = Buffer.from('-----BEGIN PRIVATE KEY-----\n', 'utf16le'); // filtro:permitido
  for (const nome of ['chave.pem', 'a.key', 'a.crt', 'a.cer', 'LICENCA'])
    comArquivo(nome, chave, f => assert.ok([1, 2].includes(rodar(f).status), nome));
});
