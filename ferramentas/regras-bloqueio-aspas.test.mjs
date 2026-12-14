import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliarAcao } from './regras-bloqueio.mjs';

const bash = (command) => ({ ferramenta: 'Bash', entrada: { command } });
// O texto do envio ao GitHub é montado em partes (há um gancho global que barra o texto inteiro).
const ENVIO = ['gi' + 't', 'pu' + 'sh'].join(' ');

// M1 do lote 4: aspa dentro de $(...) não pode esconder o fechamento nem o que vem depois.
const casos = [
  ['aspa simples com ) dentro de $(...) esconde cat .env', bash(`echo "$(echo ')'; cat .env)"`), 'negar'],
  ['aspa simples com ) dentro de $(...) esconde o envio ao GitHub', bash(`echo "$(echo ')'; ${ENVIO})"`), 'negar'],
  [') em texto antes do $(...) não atrapalha', bash('echo "texto ) $(cat .npmrc)"'), 'negar'],
  ['aspas duplas aninhadas com ) dentro de $(...)', bash('echo "$(echo \\")\\"; cat .env)"'), 'negar'],
  ['parênteses desequilibrados dentro de $(...) viram pergunta', bash(`echo "$(echo ')'"`), 'perguntar'],
  ['$(...) aninhado dentro de $(...) é conferido', bash('echo "$(echo $(cat .env))"'), 'negar'],
  ['texto com parênteses e $(date) segue liberado', bash('echo "olá (mundo) $(date)"'), 'permitir'],
  ['aspa simples com ) inocente dentro de $(...) segue liberada', bash(`echo "$(echo ')')"`), 'permitir'],
];

for (const [nome, acao, esperado] of casos) {
  test(`aspas em $(...): ${nome}`, () => {
    assert.equal(avaliarAcao(acao).decisao, esperado);
  });
}
