set lock_timeout = '3s';

-- Domínio mínimo do exemplo: organizações, membros, pedidos e eventos de pagamento, com RLS por organização.
-- Regra: só o dono (papel 'dono') muda papel, apaga vínculo e apaga ou altera pedido. Dinheiro em centavos (bigint).

create table public.organizacoes (
  id uuid primary key default gen_random_uuid(),
  nome text not null
);

create table public.membros (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.organizacoes (id) on delete cascade,
  usuario_id uuid not null references auth.users (id) on delete cascade,
  papel text not null check (papel in ('dono', 'membro')),
  unique (tenant_id, usuario_id)
);

create table public.pedidos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.organizacoes (id) on delete cascade,
  -- Teto: maior inteiro seguro do JavaScript (2^53 - 1), para a tela nunca perder precisão ao converter.
  valor_centavos bigint not null check (valor_centavos >= 0 and valor_centavos <= 9007199254740991),
  descricao text not null,
  pago_em timestamptz,
  pagamentos_registrados integer not null default 0
);

create table public.eventos_pagamento (
  evento_id text primary key,
  tenant_id uuid not null references public.organizacoes (id) on delete cascade,
  pedido_id uuid references public.pedidos (id) on delete set null,
  tipo text not null
);

create index membros_usuario_idx on public.membros (usuario_id);
create index pedidos_tenant_idx on public.pedidos (tenant_id);

alter table public.organizacoes enable row level security;
alter table public.membros enable row level security;
alter table public.pedidos enable row level security;
alter table public.eventos_pagamento enable row level security;

-- Ninguém além do que está abaixo toca nas tabelas pela API. Os grants do Supabase são largos por padrão; aqui encolhem.
revoke all on public.organizacoes, public.membros, public.pedidos, public.eventos_pagamento from anon, authenticated;
grant select on public.organizacoes to authenticated;
grant select, update (papel), delete on public.membros to authenticated;
-- Pedidos: o app logado só escreve colunas de negócio. `id`, `pago_em` e `pagamentos_registrados` ficam de fora (só o servidor,
-- pelo aviso do Asaas, marca pagamento), e `tenant_id` só entra no insert: nenhum pedido muda de organização.
grant select, delete on public.pedidos to authenticated;
grant insert (tenant_id, valor_centavos, descricao) on public.pedidos to authenticated;
grant update (valor_centavos, descricao) on public.pedidos to authenticated;
-- eventos_pagamento: nenhum grant para anon nem authenticated. Só o servidor do app grava (aviso do Asaas).

-- Auxiliar das políticas: papel do usuário logado numa organização. É SECURITY DEFINER porque a política de `membros`
-- não pode ler a própria tabela (recursão). Fica no esquema `private`, que a API não expõe, e só `authenticated` executa.
create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create function private.papel_do_usuario(p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.papel from public.membros m where m.tenant_id = p_tenant and m.usuario_id = (select auth.uid())
$$;
revoke all on function private.papel_do_usuario(uuid) from public;
grant execute on function private.papel_do_usuario(uuid) to authenticated;

create policy organizacoes_ler on public.organizacoes for select to authenticated
  using (private.papel_do_usuario(id) is not null);

create policy membros_ler on public.membros for select to authenticated
  using (usuario_id = (select auth.uid()) or private.papel_do_usuario(tenant_id) = 'dono');
create policy membros_mudar_papel on public.membros for update to authenticated
  using (private.papel_do_usuario(tenant_id) = 'dono')
  with check (private.papel_do_usuario(tenant_id) = 'dono');
create policy membros_apagar on public.membros for delete to authenticated
  using (private.papel_do_usuario(tenant_id) = 'dono');

create policy pedidos_ler on public.pedidos for select to authenticated
  using (private.papel_do_usuario(tenant_id) is not null);
create policy pedidos_criar on public.pedidos for insert to authenticated
  with check (private.papel_do_usuario(tenant_id) is not null);
create policy pedidos_mudar on public.pedidos for update to authenticated
  using (private.papel_do_usuario(tenant_id) = 'dono')
  with check (private.papel_do_usuario(tenant_id) = 'dono');
create policy pedidos_apagar on public.pedidos for delete to authenticated
  using (private.papel_do_usuario(tenant_id) = 'dono');

-- Anexos: bucket privado; a primeira pasta do caminho é o id da organização. Quem é membro lê e sobe; só o dono troca e apaga.
-- O caminho não pode ter segmento `.` ou `..` (A/../B/x.pdf passaria na comparação da primeira pasta) nem ficar sem pasta.
insert into storage.buckets (id, name, public) values ('anexos', 'anexos', false) on conflict (id) do nothing;

create policy anexos_ler on storage.objects for select to authenticated
  using (bucket_id = 'anexos' and exists (
    select 1 from public.membros m
    where m.usuario_id = (select auth.uid()) and m.tenant_id::text = (storage.foldername(name))[1])
    and (storage.foldername(name))[1] is not null and name !~ '(^|/)\.{1,2}(/|$)');
create policy anexos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'anexos' and exists (
    select 1 from public.membros m
    where m.usuario_id = (select auth.uid()) and m.tenant_id::text = (storage.foldername(name))[1])
    and (storage.foldername(name))[1] is not null and name !~ '(^|/)\.{1,2}(/|$)');
create policy anexos_trocar on storage.objects for update to authenticated
  using (bucket_id = 'anexos' and exists (
    select 1 from public.membros m
    where m.usuario_id = (select auth.uid()) and m.papel = 'dono' and m.tenant_id::text = (storage.foldername(name))[1])
    and (storage.foldername(name))[1] is not null and name !~ '(^|/)\.{1,2}(/|$)')
  with check (bucket_id = 'anexos' and exists (
    select 1 from public.membros m
    where m.usuario_id = (select auth.uid()) and m.papel = 'dono' and m.tenant_id::text = (storage.foldername(name))[1])
    and (storage.foldername(name))[1] is not null and name !~ '(^|/)\.{1,2}(/|$)');
create policy anexos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'anexos' and exists (
    select 1 from public.membros m
    where m.usuario_id = (select auth.uid()) and m.papel = 'dono' and m.tenant_id::text = (storage.foldername(name))[1])
    and (storage.foldername(name))[1] is not null and name !~ '(^|/)\.{1,2}(/|$)');
