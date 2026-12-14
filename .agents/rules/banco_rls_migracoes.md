---
trigger: always_on
description: Regras obrigatórias de multi-tenant, RLS provada por teste, SET LOCAL e migrações zero-downtime.
---

# Regra: Banco de Dados, Multi-Tenant e Migrações Seguras

1. **Isolamento multi-tenant obrigatório:** toda tabela com dados de clientes deve ter `tenant_id NOT NULL` e, na **mesma migração**, executar `ENABLE ROW LEVEL SECURITY` com políticas explícitas. Atenção: os papéis `postgres` e `service_role` ignoram essas políticas (têm `BYPASSRLS`), então ligar a RLS não basta. A defesa real é o app usar um papel **sem** esse privilégio e a **prova** do item 7.
2. **Resumo humano antes de SQL de acesso:** antes de criar ou alterar regras de acesso/RLS no banco, apresente ao fundador um resumo de até 5 linhas em português simples explicando quem pode ver/editar o quê e aguarde o "sim".
3. **Políticas explícitas por operação:** crie políticas separadas para `SELECT`, `INSERT`, `UPDATE` e `DELETE` com `TO authenticated`. Nunca use `USING (true)` em tabelas de clientes e nunca confie em `raw_user_meta_data` (editável pelo usuário).
4. **Contexto seguro com pooler (`SET LOCAL`):** toda consulta de domínio passa pelo wrapper transacional único `withTenantContext()` usando `BEGIN` + `SET LOCAL`. Rotas de usuário jamais usam `service_role` ou papel com `BYPASSRLS`.
5. **Índices, chaves e views:** índices compostos, `UNIQUE` e chaves estrangeiras em tabelas multi-tenant começam por `tenant_id`. Toda View usa `WITH (security_invoker = true)`.
6. **Migrações zero-downtime (*Expand-and-Contract*):** proibido `DROP COLUMN`, `RENAME` ou `NOT NULL` sem default no mesmo deploy do código. Defina `SET lock_timeout = '3s'` e use `CREATE INDEX CONCURRENTLY` fora de transações.
7. **Prova empírica obrigatória:** toda nova tabela ou alteração de RLS exige teste automatizado provando que **Tenant A não acessa nem altera dados do Tenant B**, nem usuário anônimo ou revogado.
8. **LGPD acoplada:** toda nova coluna de dados pessoais deve ser classificada em `docs/projeto/ROPA.yaml` no mesmo PR.
