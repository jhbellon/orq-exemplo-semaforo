import test from 'node:test';
import assert from 'node:assert/strict';
import { lerStatusZ, lerPendentes, verificarPassagem } from './verificar-passagem.mjs';

test('status -z com espaço, acento e renomeação', () =>
  assert.deepEqual(lerStatusZ(' M docs/decisões.md\0R  novo nome.md\0antigo.md\0?? Orquestrador IA/x.md\0'),
    ['docs/decisões.md', 'novo nome.md', 'antigo.md', 'Orquestrador IA/x.md']));
test('pendente declarado torna a passagem válida', () =>
  assert.deepEqual(verificarPassagem(['a.md'], ['a.md']), { valida: true, naoDeclarados: [] }));
test('arquivo solto invalida', () =>
  assert.deepEqual(verificarPassagem(['a.md', 'b.md'], ['a.md']), { valida: false, naoDeclarados: ['b.md'] }));
test('lerPendentes pega só a seção certa', () =>
  assert.deepEqual(lerPendentes('## Aprovações\n- x.md\n## Pendentes não gravados\n- a.md\n- b c.md\n## Outra\n- z'), ['a.md', 'b c.md']));

test('renomeação com o antigo solto e só o novo declarado invalida', () =>
  assert.deepEqual(verificarPassagem(lerStatusZ('R  novo.md\0antigo.md\0'), ['novo.md']),
    { valida: false, naoDeclarados: ['antigo.md'] }));
test('comparação é exata: caminho parecido não vale', () =>
  assert.equal(verificarPassagem(['docs/decisões.md'], ['docs/decisoes.md']).valida, false));
test('lerPendentes aceita CRLF e crases, e devolve vazio sem a seção', () => {
  assert.deepEqual(lerPendentes('## Pendentes não gravados\r\n- `a b.md`\r\n\r\n## Fim\r\n'), ['a b.md']);
  assert.deepEqual(lerPendentes('## Outra\n- a.md\n'), []);
});
test('status vazio não tem caminhos e a passagem é válida', () => {
  assert.deepEqual(lerStatusZ(''), []);
  assert.equal(verificarPassagem([], []).valida, true);
});

// ---- Rodada X2 ----
test('lerStatusZ lê cada arquivo novo de pasta nova (saída de -uall)', () =>
  assert.deepEqual(lerStatusZ('?? src/novo/a.ts\0?? src/novo/b.ts\0'), ['src/novo/a.ts', 'src/novo/b.ts']));
test('pasta declarada não vale como declaração do arquivo dentro dela', () =>
  assert.deepEqual(verificarPassagem(['src/novo/a.ts'], ['src/novo/']), { valida: false, naoDeclarados: ['src/novo/a.ts'] }));
test('lerPendentes fecha em qualquer título Markdown', () => {
  for (const t of ['#', '###', '####', '######']) {
    assert.deepEqual(lerPendentes(`## Pendentes não gravados\n- a.md\n${t} Outro\n- z.md\n`), ['a.md'], t);
  }
});
test('lerPendentes ignora blocos de código (``` e ~~~)', () => {
  const t = '## Pendentes não gravados\n- a.md\n```\n- exemplo.md\n# nao e titulo\n```\n- b.md\n~~~\n- c.md\n~~~\n## Fim\n- d.md\n';
  assert.deepEqual(lerPendentes(t), ['a.md', 'b.md']);
});
test('verificarPassagem aceita ignorar o próprio arquivo de estado', () => {
  assert.deepEqual(verificarPassagem(['docs/projeto/ESTADO.md', 'x.md'], ['x.md'], 'docs\\projeto\\ESTADO.md'), { valida: true, naoDeclarados: [] });
  assert.equal(verificarPassagem(['docs/projeto/ESTADO.md'], []).valida, false);
});

// ---- Micro-correção final ----
test('lerPendentes: fechamento do bloco exige só espaços depois da cerca', () =>
  assert.deepEqual(lerPendentes('## Pendentes não gravados\n```js\n``` texto\n- solto.txt\n```\n- valido.md\n'), ['valido.md']));
test('verificarPassagem aceita arquivo de estado com caminho absoluto e a raiz', () => {
  assert.deepEqual(verificarPassagem(['docs/projeto/ESTADO.md'], [], 'C:\\proj\\docs\\projeto\\ESTADO.md', 'C:\\proj'), { valida: true, naoDeclarados: [] });
  assert.equal(verificarPassagem(['outro/ESTADO.md'], [], 'C:\\proj\\docs\\projeto\\ESTADO.md', 'C:\\proj').valida, false);
});
