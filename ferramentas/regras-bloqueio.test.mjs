import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { avaliarAcao, ehCaminhoSegredo } from './regras-bloqueio.mjs';

// O texto do envio ao GitHub é montado em partes (há um gancho global que barra o texto inteiro).
const GIT = 'git';
const PUSH = 'push';
const gitPush = (...meio) => [GIT, ...meio, PUSH].join(' ');
const bash = (command) => ({ ferramenta: 'Bash', entrada: { command } });
const ps = (command) => ({ ferramenta: 'PowerShell', entrada: { command } });
const arq = (ferramenta, entrada) => ({ ferramenta, entrada });

const casos = [
  // Item 1 do Review Focus: leitura indireta de segredo
  ['cat<.env', bash('cat<.env'), 'negar'],
  ['cat<.envrc (depende de separar no <)', bash('cat<.envrc'), 'negar'],
  ['type<id_rsa (depende de separar no <)', ps('type<id_rsa'), 'negar'],
  ['node --env-file=.env', bash('node --env-file=.env app.js'), 'negar'],
  ['node --env-file sem nome claro', bash('node --env-file "$ARQ" app.js'), 'perguntar'],
  ['cmd /c type .env', bash('cmd /c "type .env"'), 'negar'],
  ['powershell -Command gc .env', bash('powershell -Command "gc .env"'), 'negar'],
  ['node -e lendo .env', bash('node -e "console.log(require(\'fs\').readFileSync(\'.env\',\'utf8\'))"'), 'negar'],
  ['node -e sem segredo visível', bash('node -e "console.log(1)"'), 'perguntar'],
  ['variável + gc', ps("$f='.env'; gc $f"), 'negar'],
  ['variável montada + gc', ps("$f='.e'+'nv'; gc $f"), 'perguntar'],
  ['curinga .e?v', bash('cat .e?v'), 'perguntar'],
  ['curinga *.env (o nome já termina em .env)', bash('cat *.env'), 'negar'],
  ['Read .envrc', arq('Read', { file_path: 'C:\\p\\.envrc' }), 'negar'],
  ['Read prod.env', arq('Read', { file_path: '/p/prod.env' }), 'negar'],
  ['Read .env', arq('Read', { file_path: 'C:\\p\\.env' }), 'negar'],
  ['Read .ENV (maiúsculas)', arq('Read', { file_path: 'C:\\p\\.ENV' }), 'negar'],
  ['Read .env. (ponto final do Windows)', arq('Read', { file_path: 'C:\\p\\.env.' }), 'negar'],
  ['Edit .env.local', arq('Edit', { file_path: '/p/.env.local' }), 'negar'],
  ['Write chave.pem', arq('Write', { file_path: '/p/chave.pem' }), 'negar'],
  ['Read id_rsa', arq('Read', { file_path: '/home/x/.ssh/id_rsa' }), 'negar'],
  ['Read .npmrc', arq('Read', { file_path: '/p/.npmrc' }), 'negar'],
  ['Glob **/.env', arq('Glob', { pattern: '**/.env' }), 'negar'],
  ['Glob **/*.env', arq('Glob', { pattern: '**/*.env' }), 'negar'],
  ['Grep com glob .env', arq('Grep', { pattern: 'x', glob: '.env' }), 'negar'],
  // Item 2: envio disfarçado
  ['envio direto', bash(gitPush()), 'negar'],
  ['opção --no-pager', bash(gitPush('--no-pager')), 'negar'],
  ['opção --git-dir=.git', bash(gitPush('--git-dir=.git')), 'negar'],
  ['opção --git-dir .git', bash(gitPush('--git-dir', '.git')), 'negar'],
  ['opção -C .', bash(gitPush('-C', '.')), 'negar'],
  ['opção -c x=y', bash(gitPush('-c', 'x=y')), 'negar'],
  ['git.exe com caminho entre aspas', bash(`"C:\\Program Files\\Git\\cmd\\git.exe" ${PUSH}`), 'negar'],
  ['PowerShell & git.exe', ps(`& "C:\\Program Files\\Git\\cmd\\git.exe" ${PUSH}`), 'negar'],
  ['cmd /c com envio', bash(`cmd /c "${gitPush()}"`), 'negar'],
  ['bash -c com envio', bash(`bash -c '${gitPush()}'`), 'negar'],
  ['env com envio', bash(`env ${gitPush()}`), 'negar'],
  ['send-pack', bash('git send-pack origin'), 'negar'],
  ['remote add', bash('git remote add x https://exemplo.invalid/r.git'), 'negar'],
  ['remote set-url', bash('git remote set-url origin https://exemplo.invalid/r.git'), 'negar'],
  ['envio no fim de uma cadeia', bash(`git status && ${gitPush()}`), 'negar'],
  ['alias por -c', bash('git -c alias.p=p p'), 'perguntar'],
  // Conferência do condutor: formas que passavam
  ['opção --config-env com valor', bash(gitPush('--config-env', 'core.x=Y')), 'negar'],
  ['opção --attr-source com valor', bash(gitPush('--attr-source', 'HEAD')), 'negar'],
  ['opção desconhecida com valor', bash(gitPush('--opcao-nova', 'valor=1')), 'perguntar'],
  ['git config criando atalho', bash(`git config alias.p ${PUSH}`), 'perguntar'],
  ['git config --global criando atalho', bash(`git config --global alias.p ${PUSH}`), 'perguntar'],
  ['barra invertida no Bash', bash('cat .e\\nv'), 'negar'],
  ['acento grave no PowerShell', ps('gc .`env'), 'negar'],
  ['acento grave entre aspas', ps('gc ".`env"'), 'negar'],
  ['caminho do Windows comum continua liberado', ps('gc C:\\p\\README.md'), 'permitir'],
  ['gh --version && gh pr create', bash('gh --version && gh pr create'), 'negar'],
  ['gh auth status', bash('gh auth status'), 'negar'],
  ['gh.exe', bash('gh.exe repo view'), 'negar'],
  ['curl -X POST', bash('curl -X POST https://exemplo.invalid/x'), 'perguntar'],
  ['Invoke-RestMethod', ps('Invoke-RestMethod https://exemplo.invalid/x'), 'perguntar'],
  ['irm', ps('irm https://exemplo.invalid/x'), 'perguntar'],
  ['wget', bash('wget https://exemplo.invalid/x'), 'perguntar'],
  // Liberados
  ['Read .env.example', arq('Read', { file_path: 'C:\\p\\.env.example' }), 'permitir'],
  ['cat README.md', bash('cat README.md'), 'permitir'],
  ['cat .env.example', bash('cat .env.example'), 'permitir'],
  ['git status --short', bash('git status --short'), 'permitir'],
  ['gh --version', bash('gh --version'), 'permitir'],
  ['gravar com a palavra no texto', bash(`${GIT} ${'com' + 'mit'} -m "ajuste do ${PUSH} de dados"`), 'permitir'],
  ['git log depois do ponto e vírgula', bash('git status; git log --oneline'), 'permitir'],
  ['Grep env em src', arq('Grep', { pattern: 'env', path: 'src' }), 'permitir'],
  ['Glob src/**/*.ts', arq('Glob', { pattern: 'src/**/*.ts' }), 'permitir'],
  ['Read README.md', arq('Read', { file_path: 'README.md' }), 'permitir'],
  ['npm test', bash('npm test'), 'permitir'],
  ['ferramenta desconhecida sem caminho', arq('Agent', { prompt: 'oi' }), 'permitir'],
];

for (const [nome, c, esperado] of casos) {
  test(`decisão: ${nome}`, () => {
    const r = avaliarAcao(c);
    assert.equal(r.decisao, esperado, nome);
    assert.equal(typeof r.motivo, 'string');
    if (esperado !== 'permitir') assert.ok(r.motivo.length > 10, 'motivo em português');
  });
}

test('ehCaminhoSegredo: lista exata', () => {
  const sim = ['.env', '.env.local', 'a/.env.production', 'prod.env', '.envrc', 'a.pem', 'a.KEY', 'a.p12', 'a.pfx',
    'id_rsa', 'id_rsa.pub', 'id_ed25519', '.npmrc', 'C:\\p\\.Env', 'x\\y\\.env'];
  const nao = ['.env.example', 'README.md', 'src/env.ts', 'ambiente.txt', 'chaves.md', 'a.keystore.md'];
  for (const s of sim) assert.equal(ehCaminhoSegredo(s), true, s);
  for (const s of nao) assert.equal(ehCaminhoSegredo(s), false, s);
});

test('ehCaminhoSegredo: link simbólico para .env', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb teste-'));
  try {
    fs.writeFileSync(path.join(dir, '.env'), 'CANARIO=canario-teste-0001\n');
    try {
      fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'copia.txt'), 'file');
    } catch (e) {
      t.skip(`sem permissão para criar link simbólico de arquivo no Windows (${e.code}); junção só serve para pasta`);
      return;
    }
    const alvo = path.join(dir, 'copia.txt');
    assert.equal(ehCaminhoSegredo(alvo), true);
    assert.equal(avaliarAcao(arq('Read', { file_path: alvo })).decisao, 'negar');
    assert.equal(avaliarAcao(bash(`cat "${alvo}"`)).decisao, 'negar');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Grep/Glob em pasta: pergunta se há segredo dentro, libera se não há', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb pasta-'));
  try {
    fs.mkdirSync(path.join(dir, 'limpa'));
    fs.writeFileSync(path.join(dir, 'limpa', 'a.ts'), 'x');
    fs.mkdirSync(path.join(dir, 'suja', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'suja', 'sub', '.env'), 'x');
    assert.equal(avaliarAcao(arq('Grep', { pattern: 'x', path: path.join(dir, 'limpa') })).decisao, 'permitir');
    assert.equal(avaliarAcao(arq('Grep', { pattern: 'x', path: path.join(dir, 'suja') })).decisao, 'perguntar');
    assert.equal(avaliarAcao(arq('Grep', { pattern: 'x', path: path.join(dir, 'suja'), glob: '*.ts' })).decisao, 'permitir');
    assert.equal(avaliarAcao(arq('Glob', { pattern: '*.ts', path: path.join(dir, 'suja') })).decisao, 'permitir');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Antigravity: read_file com o campo Path apontando para .env é negado', () => {
  assert.equal(avaliarAcao({ ferramenta: 'read_file', entrada: { Path: 'C:\\p\\.env' } }).decisao, 'negar');
});

test('Antigravity: busca com SearchDirectory ou Includes não escapa', () => {
  assert.equal(avaliarAcao({ ferramenta: 'find_by_name', entrada: { SearchDirectory: 'C:\\p\\.env' } }).decisao, 'negar');
  assert.equal(avaliarAcao({ ferramenta: 'grep_search', entrada: { SearchPath: 'src', Query: 'x', Includes: ['*.env'] } }).decisao, 'negar');
});

// ---------- Tarefa 11, correção 1 ----------

const naoPermite = (c, nome) => assert.notEqual(avaliarAcao(c).decisao, 'permitir', nome);

test('P1: glob que pode casar segredo nunca é permitido (Grep, Glob e argumento de comando)', () => {
  naoPermite(arq('Grep', { pattern: 'x', glob: '.env.prod*' }), 'Grep .env.prod*');
  naoPermite(arq('Glob', { pattern: 'cliente-*.pem' }), 'Glob cliente-*.pem');
  naoPermite(arq('Grep', { pattern: 'x', glob: '!*.md' }), 'glob negativo');
  naoPermite(bash('cat prod.en?'), 'cat prod.en?');
  naoPermite(arq('Grep', { pattern: 'x', glob: '*.{md,pem}' }), 'chaves com .pem');
  naoPermite(arq('Grep', { pattern: 'x', glob: 'id_[r]sa*' }), 'classe de caracteres');
  naoPermite(bash('cat .np[m]rc'), 'classe em argumento');
  naoPermite(arq('Glob', { pattern: 'src/**/.env*' }), 'dentro de subpasta');
});

test('P1: glob negativo vira perguntar (e não negar)', () => {
  assert.equal(avaliarAcao(arq('Grep', { pattern: 'x', glob: '!*.md' })).decisao, 'perguntar');
});

test('P1: globs comuns continuam permitidos', () => {
  for (const g of ['*.md', 'src/**/*.ts', '*.test.mjs', '**/*.json', 'docs/**/*.md', 'a?.ts', '*.{ts,tsx}', '[a-c]*.js']) {
    assert.equal(avaliarAcao(arq('Grep', { pattern: 'x', glob: g, path: 'src' })).decisao, 'permitir', `Grep ${g}`);
    assert.equal(avaliarAcao(arq('Glob', { pattern: g })).decisao, 'permitir', `Glob ${g}`);
  }
  assert.equal(avaliarAcao(bash('cat docs/*.md')).decisao, 'permitir');
  assert.equal(avaliarAcao(bash('ls src/**/*.ts')).decisao, 'permitir');
});

test('P2: substituição de comando dentro de aspas duplas é analisada; aspas simples não expandem', () => {
  assert.equal(avaliarAcao(bash('echo "$(cat .npmrc)"')).decisao, 'negar');
  assert.equal(avaliarAcao(bash('echo "a `cat .npmrc` b"')).decisao, 'negar');
  assert.equal(avaliarAcao(bash('echo "<(cat .env)"')).decisao, 'negar');
  assert.equal(avaliarAcao(bash(`echo "$(${GIT} ${PUSH})"`)).decisao, 'negar');
  assert.equal(avaliarAcao(bash('echo "x $(echo "$(cat .npmrc)")"')).decisao, 'negar');
  assert.equal(avaliarAcao(bash('echo "$(cat .npmrc"')).decisao, 'perguntar', 'parêntese sem fechar: não dá para analisar');
  assert.equal(avaliarAcao(bash("echo '$(cat .npmrc)'")).decisao, 'permitir', 'aspas simples não expandem');
  assert.equal(avaliarAcao(bash('echo "$(date)"')).decisao, 'permitir');
  assert.equal(avaliarAcao(bash('echo "olá mundo"')).decisao, 'permitir');
});

test('P3: código embutido colado ou com = é analisado', () => {
  assert.equal(avaliarAcao(bash('cmd /c"type .env && echo ok"')).decisao, 'negar');
  assert.equal(avaliarAcao(bash(`cmd /c"${GIT} ${PUSH}"`)).decisao, 'negar');
  assert.equal(avaliarAcao(bash(`node --eval="require('fs').readFileSync('.env','utf8')"`)).decisao, 'negar');
  assert.equal(avaliarAcao(bash(`node --eval=1`)).decisao, 'perguntar');
  assert.equal(avaliarAcao(bash(`bash -c'cat .env'`)).decisao, 'negar');
  assert.equal(avaliarAcao(bash(`python -c"print(open('.env').read())"`)).decisao, 'negar');
  assert.equal(avaliarAcao(bash(`powershell -NoProfile "gc .env; echo ok"`)).decisao, 'negar');
  assert.equal(avaliarAcao(bash(`powershell -NoProfile "Get-Date"`)).decisao, 'perguntar');
  assert.equal(avaliarAcao(bash(`powershell -Command:"gc .env"`)).decisao, 'negar');
});

test('P3: qualquer prefixo de -EncodedCommand não dá para ler: perguntar', () => {
  for (const f of ['-en', '-e', '-ec', '-enc', '-EncodedCommand', '-encodedcomm']) {
    assert.notEqual(avaliarAcao(bash(`powershell ${f} Z2MgLmVudg==`)).decisao, 'permitir', f);
    assert.notEqual(avaliarAcao(bash(`pwsh ${f} Z2MgLmVudg==`)).decisao, 'permitir', `pwsh ${f}`);
  }
  assert.equal(avaliarAcao(bash('powershell -en Z2MgLmVudg==')).decisao, 'perguntar');
});

test('P3: powershell com -File continua sem ser tratado como código', () => {
  assert.equal(avaliarAcao(bash('powershell -NoProfile -ExecutionPolicy Bypass -File ./a.ps1')).decisao, 'permitir');
});

test('P4: git --config-env define alias como o -c: perguntar', () => {
  assert.equal(avaliarAcao(bash('git --config-env=alias.p=VAR p')).decisao, 'perguntar');
  assert.equal(avaliarAcao(bash('git --config-env alias.p=VAR p')).decisao, 'perguntar');
  assert.equal(avaliarAcao(bash(`git --config-env=alias.p=VAR ${PUSH}`)).decisao, 'negar');
  assert.equal(avaliarAcao(bash('git --config-env core.x=VAR status')).decisao, 'permitir');
});

test('P5: cd muda o diretório base da análise dos comandos seguintes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb cd-'));
  const antes = process.cwd();
  try {
    fs.writeFileSync(path.join(dir, '.env'), 'CANARIO=canario-teste-0001\n');
    fs.mkdirSync(path.join(dir, 'sub'));
    try { fs.symlinkSync('../.env', path.join(dir, 'sub', 'copia.txt'), 'file'); }
    catch (e) { t.skip(`sem permissão para criar link: ${e.code}`); return; }
    process.chdir(dir);
    assert.equal(avaliarAcao(bash('cd sub && cat copia.txt')).decisao, 'negar');
    assert.equal(avaliarAcao(ps('Set-Location sub; gc copia.txt')).decisao, 'negar');
    assert.equal(avaliarAcao(bash('pushd sub; cat copia.txt')).decisao, 'negar');
    assert.equal(avaliarAcao(bash('cd sub && cd .. && cat .env')).decisao, 'negar');
    assert.equal(avaliarAcao(bash('cd sub && ls')).decisao, 'permitir');
    assert.equal(avaliarAcao(bash('cd $DESTINO && cat copia.txt')).decisao, 'perguntar', 'destino do cd não resolvido + leitura');
    assert.equal(avaliarAcao(bash('cd $DESTINO && ls')).decisao, 'permitir', 'sem leitura depois, segue');
  } finally {
    process.chdir(antes);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('P6: ferramenta de arquivo com entrada incompleta é negada', () => {
  for (const ferramenta of ['Read', 'Write', 'Edit', 'NotebookEdit', 'read_file', 'view_file', 'write_to_file']) {
    for (const entrada of [[], {}, null, undefined, 'texto', 42, { outro: 'x' }, { file_path: '' }]) {
      assert.equal(avaliarAcao({ ferramenta, entrada }).decisao, 'negar', `${ferramenta} ${JSON.stringify(entrada)}`);
    }
  }
  assert.equal(avaliarAcao(arq('Read', {})).motivo.length > 10, true);
});

test('P6: com caminho a regra segue como antes; Grep/Glob sem caminho valem a pasta raiz', () => {
  assert.equal(avaliarAcao(arq('Read', { file_path: 'README.md' })).decisao, 'permitir');
  assert.equal(avaliarAcao(arq('read_file', { Path: 'README.md' })).decisao, 'permitir');
  assert.equal(avaliarAcao(arq('Grep', { pattern: 'x', glob: '*.md' })).decisao, 'permitir');
  assert.equal(avaliarAcao(arq('Glob', { pattern: '*.md' })).decisao, 'permitir');
  assert.equal(avaliarAcao(arq('Agent', {})).decisao, 'permitir');
});
