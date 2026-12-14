# Teste de isolamento entre clientes

Prova que um cliente (organização) não enxerga nem mexe nos dados de outro. A lista do que conferir **vem do catálogo do Postgres**, não de uma lista escrita à mão. O que o teste não conhece (tabela nova, função nova, bucket público) reprova até alguém declarar no manifesto.

## O que cada arquivo faz

- `isolamento.test.ts`: o teste do Vitest (só roda com banco). Falha com "não consegui rodar: motivo" quando não dá para rodar. Nunca pula, nunca passa vazio.
- `ambiente.ts`, `semear.ts`, `controle.ts`, `ataques.ts`, `operacoes.ts`: a parte que fala com o banco e com a API.
- A lógica pura, testada no PC sem banco e sem instalar nada (`*.prova.mjs`): `catalogo.ts` (consultas do catálogo e regras), `manifesto.ts` (formato do `tabelas.json`), `leitura.ts` (colunas que cada papel lê), `releitura.ts` (compara o catálogo lido antes e depois do controle), `ropa.ts` (leitura do ROPA) e `utilitarios.ts` (marcadores, `config.toml`, `supabase status`, julgamento das respostas). O `catalogo-modelo.mjs` guarda os dados inventados das provas do catálogo (não é prova) e o `es2017.prova.mjs` confere que nenhum `.ts` usa expressão regular acima do ES2017.
- `tabelas.json`: o manifesto (abaixo).

Arquivos que não falam com o banco não importam outro `.ts` (para o Node rodar cada um sozinho). Os `*.prova.mjs` são do kit. No projeto podem ser apagados (usam `node:test`, e o Vitest do projeto não os pega). Escritos só com TypeScript que o Node apaga sozinho; sem `enum`, `namespace` nem decorators.

## Como roda

Precisa de `supabase start` de pé. O teste lê `supabase status -o env` (`DB_URL`, `API_URL`, `ANON_KEY`); se faltar algo, falha. Pacotes do projeto, com versão exata: `vitest`, `@supabase/supabase-js`, `pg` (e `@types/pg` para o `tsc`).

Duas conexões, nunca misturadas:

- **Catálogo** (`pg`, URL do banco): só lê o catálogo, semeia dados inventados e tira as somas de conferência. Ignora RLS, por isso **nunca ataca**.
- **Ataques**: sempre pelo `@supabase/supabase-js`, com a chave `anon` ou com a sessão de um usuário de teste (cadastro por e-mail aleatório em `example.com`). Nunca pela conexão `pg` nem pela chave `service_role`.

Passos: usuários de teste (dono de A, membro de A, dono de B e um quarto, `:extra`, sem vínculo), clientes A e B, vínculos e semeadura; **depois** a descoberta pelo catálogo (assim um SQL do manifesto que mude algo que a descoberta consulta, como uma função ou uma política de Storage ou Realtime, aparece nela; políticas das tabelas do app não são consultadas e ficam com os ataques); controle positivo das tabelas (é aí que roda o `descartavel`); as linhas `descartavel` que sobraram são apagadas pela chave **logo depois do controle das tabelas e antes** do controle de visões, funções e Storage (assim tudo o que o controle provar existir continua existindo nos ataques); o resto do controle; **releitura do catálogo** (qualquer diferença nos campos coletados é problema: "o catálogo mudou durante o teste"); soma de conferência; ataques; soma de novo; ROPA. Os dados de teste ficam no banco local; o CI usa banco novo a cada rodada.

## Formato do `tabelas.json`

```json
{
  "cliente": {
    "criar": "insert into public.organizacoes (nome) values (:nome) returning id",
    "vincular": "insert into public.membros (tenant_id, usuario_id, papel) values (:tenant, :usuario, :papel)"
  },
  "tabelas": {
    "public.pedidos": {
      "semear": "insert into public.pedidos (tenant_id, valor_centavos, descricao) values (:tenant, 1000, 'Pedido de teste')",
      "colunaTenant": "tenant_id",
      "alvo": { "usuario_id": ":membro" },
      "inserir": { "tenant_id": ":tenant", "valor_centavos": 500, "descricao": "ataque" },
      "alterar": { "descricao": "atacado" },
      "papeis": { "dono": ["select", "insert", "update", "delete"], "membro": ["select", "insert"] }
    },
    "public.membros": {
      "descartavel": "insert into public.membros (tenant_id, usuario_id, papel) values (:tenant, :extra, 'membro') returning id",
      "inserir": { "tenant_id": ":tenant", "usuario_id": ":usuario", "papel": "dono" },
      "alterar": { "papel": "dono" },
      "papeis": { "dono": ["select", "update", "delete"], "membro": ["select"] }
    }
  },
  "funcoes": {
    "public.exemplo": {
      "papeis": ["authenticated"],
      "args": { "p_tenant": ":tenant" },
      "codigosRecusa": ["P0001"]
    },
    "public.sobrecarga(p_tenant uuid, p_dia date)": { "papeis": ["authenticated"], "args": { "p_tenant": ":tenant", "p_dia": "2026-01-01" } }
  },
  "bucketsPublicos": [ { "id": "logos", "motivo": "imagens da marca" } ],
  "visoes": { "public.resumo": { "colunaTenant": "tenant_id" } },
  "storage": [ { "bucket": "anexos", "pasta": ":tenant/" } ]
}
```

- **Marcadores** (viram parâmetros `$1`, `$2`, nunca texto colado no SQL): `:tenant` (o cliente alvo; no `vincular`, no `semear` e no `descartavel`, o cliente da vez), `:usuario` (quem age), `:membro` (o membro de A), `:extra` (o quarto usuário de teste, sem vínculo com nenhum cliente), `:uuid` (um uuid novo), `:nome` (só no `criar`), `:papel` (só no `vincular`). Não são trocados `::tipo`, texto entre aspas simples, nem identificador entre aspas duplas. Em `inserir`, `alterar`, `alvo` e `args`, só vale valor que seja **exatamente** um marcador, mas ele é achado também dentro de objetos e listas aninhados.
- `:usuario` nos ataques: o dono de B é ele mesmo; anon, membro de A e dono de A usam o `:extra` (um usuário real, sem vínculo, para não esbarrar em chave duplicada). Nas funções, `:usuario` é o dono de A e `:tenant` é A: os `args` são resolvidos **uma só vez** e servem ao controle e aos ataques (anon e dono de B).
- `semear` (opcional): cria uma linha de cada cliente para os ataques terem alvo. `cliente.vincular` também semeia (a tabela de membros).
- `descartavel` (opcional, por tabela): SQL rodado pela conexão de catálogo antes do controle positivo, que cria a linha em que o papel vai mexer. **Precisa devolver a chave primária (`returning`).** É o que permite `update` ou `delete` sem `insert` (ex.: o dono apaga o vínculo de `:extra` em `membros`, o membro não pode). Sem `descartavel`, `update` ou `delete` sem `insert` é recusado pelo validador.
- `semControleProprio` (opcional, só em **partição** exposta, com `motivo` de ao menos 10 caracteres): para partições exclusivas por cliente (A numa, B noutra), onde o dono de A não tem linha própria na partição de B. Nessa entrada o teste não exige a linha de A nem faz o controle positivo, mas mantém todos os ataques e a semeadura (o `semear` dela pode ser recusado para um dos clientes; ao menos um precisa ter linha).
- `colunaTenant` (padrão `tenant_id`): a coluna que liga a linha ao cliente. Na tabela das organizações é `id`.
- `alvo` (opcional): qual linha de A os ataques miram. Sem ele, a primeira linha de A. Em `membros`, `{ "usuario_id": ":membro" }` faz o membro de A tentar mudar a **própria linha** para `dono`.
- `inserir` e `alterar`: o que o ataque tenta criar e trocar. O valor de `alterar` precisa ser **diferente** do que está no banco, senão a soma de conferência não percebe.
- `papeis.dono` e `papeis.membro`: o que o papel pode fazer na própria organização. O controle positivo faz tudo isso e tem de dar certo, para o dono de A, o membro de A e o dono de B. Cada item da lista é **texto**, uma das quatro operações (senão o validador reprova); cada participante precisa ter ao menos uma operação válida (senão é "não consegui rodar: o manifesto não deixa provar que a sessão de X funciona") e **ao menos um sucesso real** no controle (zero sucessos também é "não consegui rodar"). O que **não** está na lista vira ataque. `[]` = nada permitido.
- `funcoes`: toda função que `anon` ou `authenticated` pode executar e que não esteja aqui reprova. A chave é `esquema.nome`; **se houver mais de uma função com o mesmo nome, a chave traz a assinatura**, `esquema.nome(args)`, no formato de `pg_get_function_identity_arguments` (espaços não importam). `args` (obrigatório, `{}` se a função não tem parâmetros): os argumentos do cliente A, **um só conjunto**: com ele um papel permitido chama a função e recebe resposta **não vazia** (controle) e, com os mesmos valores, anon e o dono de B tentam (ataque). As chaves de `args` precisam ser **exatamente os nomes dos parâmetros** da assinatura lida de `pg_get_function_identity_arguments`; parâmetro sem nome é problema, e outra função com o mesmo nome que aceite o mesmo conjunto de nomes também ("chamada ambígua"). `codigosRecusa` (no nível da função): só `P0001`, o código de `raise exception`; qualquer outro é recusado pelo validador. `controle` e `ataque` antigos também são recusados.
- `bucketsPublicos`: cada item com `motivo`. Bucket público fora da lista reprova.
- `visoes` (opcional): coluna do cliente de cada visão, quando não for `tenant_id`. `anon` lê a visão **sem filtro de cliente**, só com as colunas legíveis para ele (a coluna do cliente não é exigida; sem nenhuma coluna legível, a leitura é recusa válida); o dono de B filtra pelo cliente A.
- `storage`: **lista** de `{ bucket, pasta }`, um item por bucket **privado**. Todo bucket do catálogo precisa estar em `bucketsPublicos` (se for público) ou em `storage` (se for privado); bucket fora dos dois reprova, e item de `storage` que não existe no catálogo também. Controle e ataques rodam para cada item.

## O que reprova na descoberta

Esquemas lidos de `[api] schemas` no `supabase/config.toml` (se não achar, falha): tabela sem RLS ou fora do manifesto (partições precisam de RLS, mas não de entrada no manifesto); tabela estrangeira num esquema exposto (sempre, porque não tem RLS); manifesto com tabela que não existe; bucket no Storage sem `storage` no manifesto; coluna de dinheiro (`valor*`, `preco*`, `total*`, `*_centavos`) que não seja inteira (`int2`, `int4`, `int8`); visão sem `security_invoker = true`; visão materializada; função executável por `anon`/`authenticated` fora do manifesto, ou com `args` que não batem com os parâmetros da assinatura; função `SECURITY DEFINER` executável por esses papéis em qualquer esquema fora do manifesto; bucket público fora de `bucketsPublicos` e bucket privado fora de `storage`; política em `storage.objects` ou `realtime.messages` com `true` para `anon`, `authenticated` ou `public`.

As funções são lidas de todos os esquemas (menos `pg_catalog` e `information_schema`); só entram funções comuns (`prokind = 'f'`) e "executável" exige também `USAGE` no esquema. A regra ignora uma função **só quando o esquema está na lista do Supabase e o dono está na lista explícita de papéis do Supabase** (`DONOS_DO_SUPABASE`: `supabase_admin`, `supabase_auth_admin`, `supabase_storage_admin`, `supabase_realtime_admin`, `supabase_functions_admin`, `pgbouncer`); qualquer outro dono, inclusive `postgres`, é analisado. Esquemas da lista: `auth`, `storage`, `realtime`, `extensions`, `graphql`, `graphql_public`, `vault`, `pgbouncer`, `pgsodium`, `supabase_functions`, `supabase_migrations`, `net`, `cron`, `pg_catalog`, `information_schema` (em `ESQUEMAS_DO_SUPABASE`, no `catalogo.ts`). **As duas listas e as consultas do catálogo só serão conferidas contra um Supabase de verdade no primeiro CI (Tarefa 8).** Funções de gatilho e de extensão (`pg_depend`) não entram. Função fora dos esquemas expostos fica só na descoberta, sem ataque por RPC.

## Como um ataque é julgado

O código do erro vale mais que o texto.

- **Recusado** (tabela e função): zero linhas; erro `42501`; código listado em `codigosRecusa`; ou erro **sem código** cuja mensagem é de recusa. Erro com outro código (`23505`, `23503`, `22P02`, `PGRST*`...) é "não consegui rodar", qualquer que seja a mensagem. `data: null` sem erro, numa tabela, também.
- **Recusado** (Storage), em **ordem fixa**: primeiro viram "não consegui rodar" o status 401 (`Invalid JWT`), o status 5xx e "Bucket not found", seja qual for a mensagem; só depois valem as recusas: status 403, mensagem de política (`row-level security`) ou "Object not found" / `not_found` do objeto.
- **Gravações** (insert, update, delete) são feitas **sem `.select()`**, com `count: 'exact'`: `INSERT ... RETURNING` aplica também as políticas de leitura e pareceria recusa quando só a leitura é proibida. `count > 0` = passou; `count = 0` = recusado; o count só vale se for inteiro seguro e não negativo (`Number.isSafeInteger(n) && n >= 0`); sem count, ou count inválido, é "não consegui rodar". O controle positivo usa `.select()`, porque precisa da chave da linha criada.
- **Leituras**: `anon` lê cada tabela e cada visão também **sem filtro de cliente**, com `limit 1` (qualquer linha é vazamento). O ataque pede só as colunas que o papel pode ler (`has_column_privilege`); se a coluna do cliente não é legível, filtra pela chave da linha-alvo; se nem isso, "não consegui rodar" com o motivo. O teste **nunca** lê, altera ou apaga sem filtro, nem no controle.
- **Storage**: em cada bucket de `storage`, baixar, subir na pasta de A, sobrescrever com upload (`upsert`), sobrescrever com `update()` e excluir com `remove()` (lista vazia = nada apagado), por anon e pelo dono de B.
- **Passou**: veio linha, o Storage entregou ou aceitou o objeto, a gravação afetou linhas ou a função devolveu conteúdo. A prova fica vermelha.
- **Inconclusivo**: ataque que não dá para julgar **não interrompe os outros**. Entra na lista de inconclusivos ("não consegui rodar: ...") e a soma final é tirada mesmo assim. O teste fica vermelho se houver vazamento, dado alterado ou ataque inconclusivo; a mensagem mostra as três listas.
- **Dados intactos**: antes e depois dos ataques o teste lê, pela conexão de catálogo, a contagem e o `md5` das linhas (ordenadas pela chave primária) de cada tabela do manifesto, mais `bucket_id`, `name` e `eTag` dos objetos do Storage. Se algo mudou, reprova, mesmo que a resposta tenha parecido recusa.
- **Controle positivo** (se falhar, "não consegui rodar", nunca "isolado"): dono de A, membro de A e dono de B fazem o que o manifesto permite; o dono de A lê cada visão filtrando o próprio cliente e recebe ao menos uma linha; um papel permitido chama cada função de esquema exposto com os `args` e recebe resposta não vazia; o dono de A e o dono de B sobem e baixam um arquivo **na própria pasta**, em cada bucket de `storage`. O `select` do controle é sempre filtrado: se a coluna do cliente não é legível, a conexão de catálogo busca a chave de uma linha do próprio cliente de cada participante e o controle filtra por ela; se nem a chave é legível, "não consegui rodar". A linha criada por `descartavel` que sobrar é apagada, pela conexão de catálogo e pela chave primária, logo depois do controle das tabelas (antes do controle de visões, funções e Storage e da soma `antes`). Se a limpeza não apagar nenhuma linha (o `update` mudou a chave), é "não consegui rodar" com o motivo.
- **ROPA**: toda coluna das tabelas expostas (comuns, partições e estrangeiras) precisa estar em `docs/projeto/ROPA.yaml`. A chave sem esquema só vale se o nome da tabela existir em **um** só esquema exposto; se existir em mais de um, use `esquema.tabela`. Só conta como coluna a chave **sem valor na mesma linha** (`coluna:` seguida de bloco); `descricao: "texto"` no nível das colunas não vira coluna (e uma coluna escrita em linha, `id: { classificacao: pii }`, também não: escreva em bloco).

## Limites conhecidos

- **Políticas**: o catálogo só pega o `true` literal (com ou sem parênteses) em `storage.objects` e `realtime.messages`. `true OR ...`, papel herdado e outras formas ficam com os ataques, que são a prova de verdade.
- **SQL livre no manifesto** (`cliente.criar`, `vincular`, `semear`, `descartavel`): continua. O manifesto é código revisado, passa pela revisão do dono. A ordem (catálogo lido depois de semear e **de novo** depois do controle, que é quando roda o `descartavel`) reduz o risco, mas a releitura **só compara os campos coletados** (tabelas, colunas, visões, funções, buckets e as políticas de `storage.objects` e `realtime.messages`). **As políticas das tabelas do app não são consultadas pelo catálogo: ficam com os ataques.** O SQL livre continua sendo limite: ele pode, por exemplo, mudar dados, o conteúdo de uma função, uma política de tabela do app ou algo que o catálogo não lê, e isso a releitura não vê.
- **Limpeza do `descartavel`**: se o `update` do controle muda a chave primária da linha, a limpeza não acha a linha e o teste falha com "não consegui rodar" (nunca em silêncio); troque a coluna da chave por outra em `alterar`.
- **Funções de extensão**: continuam excluídas pelo `pg_depend`.
- **Realtime**: conferido só pelo catálogo (políticas em `realtime.messages`, onde só o `true` literal é achado). **As políticas indiretas do Realtime ficam sem comprovação prática**: não há assinante de teste tentando ouvir o canal de outro cliente.
- **Funções com argumentos padrão**: a assinatura lida não mostra os valores padrão; a regra da chamada ambígua compara só os conjuntos de nomes completos.
- **Funções (RPC)**: lista vazia ou erro `42501` contam como recusa. Função que devolve `null` ou `void` dá "não consegui rodar", porque pode ter mudado dados sem mostrar nada: faça a função recusar com `42501` (ou com `P0001`, o código de `raise exception`, listado em `codigosRecusa` no nível da função).
- **Visão sem a coluna do cliente legível**: o ataque fica inconclusivo até declarar `visoes.<nome>.colunaTenant`.
- Só é testado o que o manifesto descreve: papéis além de `dono` e `membro` e fluxos que dependem de convite ou de e-mail não entram.
- Não foi possível rodar `isolamento.test.ts`, nem os arquivos que falam com o banco, no PC do kit (sem banco e sem `npm install`; também sem conferência do `tsc`). A lógica pura é provada no PC; o resto é provado no primeiro CI do projeto de exemplo e nas armadilhas da Tarefa 10.

## Conferir na Tarefa 8 (primeiro CI com Supabase de verdade)

- A lista `DONOS_DO_SUPABASE` (`supabase_admin`, `supabase_auth_admin`, `supabase_storage_admin`, `supabase_realtime_admin`, `supabase_functions_admin`, `pgbouncer`) e a lista `ESQUEMAS_DO_SUPABASE`: quais funções de `auth`, `storage`, `realtime`, `extensions` etc. têm de fato esses donos num Supabase novo.
- A leitura dos nomes dos parâmetros em `pg_get_function_identity_arguments` (modo `INOUT` e `VARIADIC`, tipos com vírgula, nomes entre aspas) e a regra da chamada ambígua.
- A releitura do catálogo depois do controle (nenhuma diferença espúria, como a ordem das linhas) e a exclusão da linha `descartavel` pela chave.
- A ordem das recusas do Storage (401, 5xx e "Bucket not found" antes de 403 e "Object not found") com os erros reais do Storage usado.
- A tipagem com alvo ES2017 (`tsc --strict`, `moduleResolution: "bundler"`).
- As consultas do catálogo (`SQL_*` em `catalogo.ts`), inclusive a assinatura (`pg_get_function_identity_arguments`), `has_column_privilege` e `has_schema_privilege`.
- Que `insert`, `update` e `delete` com `count: 'exact'` e **sem** `.select()` devolvem `count` no PostgREST usado (inclusive o `insert`); se não devolverem, os ataques de gravação ficam "não consegui rodar", nunca verdes.
- O `update()` do Storage contra objeto de outro cliente (o formato do erro de recusa).
- A tipagem (`tsc --strict`, `moduleResolution: "bundler"`) dos arquivos que falam com o banco.
