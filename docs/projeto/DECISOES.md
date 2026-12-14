# Decisões do dono

> Modelo. Cada decisão tem data, o que foi decidido, o porquê e quem decidiu. Decisão antiga não é apagada: é marcada como substituída.

| Código | Data | Decisão | Porquê | Quem decidiu | Situação |
|---|---|---|---|---|---|
| D01 | 2026-12-14 | Projeto de exemplo `orq-exemplo-semaforo`: domínio mínimo (organizações, membros, pedidos, eventos de pagamento, bucket `anexos`) só para as provas terem o que pegar. Só dados inventados. | Provar o semáforo de ponta a ponta antes de usar em projeto real | Dono (Tarefa 8 do plano 2) | vigente |
| D02 | 2026-12-14 | Versões exatas (ver tabela abaixo), `npm install --save-exact` a cada instalação (sem `.npmrc`: a prova `rastreados` barra esse arquivo, que costuma guardar token), `package-lock.json` no Git, `npm ci` no CI | Reprodutibilidade e a prova de licenças | Construtor (Tarefa 8) | vigente |
| D03 | 2026-12-14 | O aviso do Asaas grava pelo `pg` (`DATABASE_URL`, papel do servidor), numa transação: `insert ... on conflict do nothing returning` e, só se voltou linha, o `update` do pedido | Dois passos na mesma transação não cabem na API REST; só o servidor usa essa conexão (rota de webhook, não rota de usuário) | Construtor | vigente |
| D04 | 2026-12-14 | Só `PAYMENT_RECEIVED` marca o pedido como pago; outros eventos respondem 200 e são ignorados | Evitar contar duas vezes o mesmo pagamento (confirmado e recebido) | Construtor | vigente |
| D05 | 2026-12-14 | Auxiliar de RLS `private.papel_do_usuario(uuid)` (SECURITY DEFINER, esquema não exposto, só `authenticated` executa), declarado em `funcoes` do manifesto | A política de `membros` não pode consultar a própria tabela (recursão) | Construtor | vigente |
| D06 | 2026-12-14 | `vitest.config.mts` só inclui `tests/isolamento` e `tests/banco` quando o caminho aparece na linha de comando (perfil `ci-banco`); `npm test` roda só o que dispensa banco | O comando do semáforo `testes` roda tudo sem banco | Construtor | vigente |
| D07 | 2026-12-14 | Exceção de licença: LGPL-3.0 aceita só nos pacotes `@img/sharp-*` do primeiro nível de `node_modules` (binários da libvips que o Next puxa sozinho); GPL, AGPL, SSPL e qualquer outro LGPL continuam proibidos | A prova `licencas` reprovava todo app Next; a LGPL pesa só se a biblioteca for alterada ou ligada de forma própria, e aqui ela vem pronta dentro do Next | Dono (14/12/2026) | vigente |
| D08 | 2026-12-14 | Sem fonte do Google (`next/font`), sem imagens de exemplo; `next.config.ts` mantém `cacheComponents` e `partialPrefetching` do `create-next-app` | Build sem rede para fontes; a tela dinâmica fica dentro de `Suspense` | Construtor | vigente |

## Versões escolhidas (14/12/2026)

`npx create-next-app` na versão 16.5.1 (versão atual do `create-next-app` nesse dia): TypeScript, ESLint, App Router, pasta `src/`, sem Tailwind, npm, sem Git próprio.

| Pacote | Versão exata | Observação |
|---|---|---|
| `next` / `eslint-config-next` | 16.5.1 | do `create-next-app` |
| `react` / `react-dom` | 19.3.1 | do `create-next-app` |
| `typescript` | 5.9.3 | Next 16.5.1 pede `^5`; existe a 7.x, não usada |
| `eslint` | 10.17.0 | o `create-next-app` pediu `^10`; o `eslint-plugin-react` do `eslint-config-next` declara peer `^9.7` (aviso do npm, sem erro; `npm ci` passa) |
| `@types/node` | 24.19.5 | alinhado ao Node 24 do CI; o `vitest` 5 exige 22 ou 24+ |
| `@types/react` / `@types/react-dom` | 19.3.3 / 19.3.0 | |
| `vitest` | 5.1.2 | testes sem banco e com banco |
| `@supabase/supabase-js` | 2.120.0 | teste de isolamento e tela |
| `pg` / `@types/pg` | 8.23.1 / 8.23.1 | conexão de catálogo, aviso de pagamento |
| `server-only` | 0.0.1 | protege o acesso a dados |
| `@playwright/test` | 1.66.0 | teste de tela |
| `jscpd` | 5.4.3 | código duplicado |
| `@lhci/cli` | 0.17.0 | Lighthouse CI |

Node 24 (`engines`). Supabase CLI no CI: `latest` (ação fixada por SHA, abaixo).

## Pendências do primeiro CI (só se resolvem com Supabase de verdade)

Da lista "Conferir na Tarefa 8" do `tests/isolamento/LEIA-ME.md`. Resolvido no PC: `tsc --strict` com alvo ES2017 e `moduleResolution: "bundler"` (código do isolamento e do exemplo, zero erros); `import { Client } from 'pg'` sob o Vitest; as consultas `SQL_*` do catálogo (assinatura, `has_column_privilege`, `has_schema_privilege`), a releitura sem diferença espúria e a limpeza do `descartavel` pela chave (`rowCount`), rodadas contra um Postgres real isolado, com esquemas `auth` e `storage` imitados. **Abertas, a conferir no primeiro CI:**

- `DONOS_DO_SUPABASE` e `ESQUEMAS_DO_SUPABASE`: dono real das funções de `auth`, `storage`, `realtime`, `extensions` num Supabase novo (aqui imitados).
- `count: 'exact'` sem `.select()` em `insert`, `update` e `delete` no PostgREST usado; se faltar, os ataques de gravação ficam "não consegui rodar".
- Ordem das recusas do Storage (401, 5xx, "Bucket not found" antes de 403 e "Object not found") e o formato de erro do `update()` do Storage com o Storage real.
- Leitura de `pg_get_function_identity_arguments` em funções do Supabase com `INOUT`, `VARIADIC` e aspas (só a nossa função foi vista).
- `supabase/config.toml` escrito à mão (sem o CLI): chaves aceitas pela versão `latest` do CLI; `supabase start` e `supabase status -o env` (`DB_URL`, `API_URL`, `ANON_KEY`).
- Inserir o bucket `anexos` e criar políticas em `storage.objects` por migração (`supabase db reset`).
- Cadastro de usuário de teste devolvendo sessão (`enable_confirmations = false`).
- `PLAYWRIGHT_JSON_OUTPUT_NAME` (definido em `playwright.config.ts`) gerando `relatorio-playwright.json` no CI (funcionou no PC).
- `DATABASE_URL` do teste do aviso: o teste usa `DB_URL` do `supabase status`; o app em produção precisa da própria `DATABASE_URL`.
- `npm audit` e `gitleaks` (perfil `ci-app`), abertos até rodar no GitHub.
- Tempo real do Actions (estimativa do guia: 15 a 25 minutos por rodada).

## Ações do GitHub Actions fixadas por SHA (reconferir a cada 3 meses)

Conferidas na API oficial do GitHub em `2026-12-12` (`[DADO COMPROVADO]`):

| Ação / ferramenta | Versão | SHA completo (40 chars) | Repositório | Situação em 2026-12-12 |
|---|---|---|---|---|
| `actions/checkout` | `v7.0.1` | `3d3c42e5aac5ba805825da76410c181273ba90b1` | https://github.com/actions/checkout/releases/tag/v7.0.1 | não arquivada |
| `actions/setup-node` | `v7.2.0` | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` | https://github.com/actions/setup-node/releases/tag/v7.2.0 | não arquivada |
| `actions/upload-artifact` | `v7.0.2` | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` | https://github.com/actions/upload-artifact/releases/tag/v7.0.2 | não arquivada |
| `actions/download-artifact` | `v8.0.2` | `9000827ccba6bdab643e8b6fd33ac0654aef8333` | https://github.com/actions/download-artifact/releases/tag/v8.0.2 | não arquivada |
| `supabase/setup-cli` | `v3.2.0` | `689adcfb80d947100a1eab127289b97d1fb07b13` | https://github.com/supabase/setup-cli/releases/tag/v3.2.0 | não arquivada |
| `gitleaks/gitleaks` (binário) | `v8.30.1` | `83d9cd684c87d95d656c1458ef04895a7f1cbd8e` | https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1 | não arquivada |

## Autorizações especiais
Registre aqui, com data, qualquer autorização que o dono dá fora do fluxo normal (por exemplo, revisão degradada). Revisão degradada é proibida em login, regras de acesso do banco (RLS), dinheiro e nota fiscal (fiscal).

- (nenhuma)

## Limite conhecido da prova de piso do CI
A `prova-piso-ci` pega erros acidentais no workflow, mas não pega sabotagem feita por quem tem permissão para editá-lo (por exemplo, criar um job extra que publique resultados falsos ou passar um `--config` parcial num dos jobs que rodam as provas). A defesa contra isso é que qualquer mudança em `.github/` é marcada como crítica (tema `semaforo`) e revisada pelo dono. Quando o projeto estiver no GitHub, vale proteger o ramo principal exigindo a aprovação do dono para qualquer mudança em `.github/`.
