# Hipóteses e bloqueios

> Modelo. Hipótese é o que ainda não foi confirmado. Anotação é pista: confira no projeto antes de confiar nela.

## Hipóteses
| Código | Data | O que se supõe | Como confirmar | Situação |
|---|---|---|---|---|
| H01 | 2026-12-14 | O Supabase real aceita o `supabase/config.toml` escrito à mão e as migrações como estão | Primeiro CI (`supabase start`, `supabase db reset`) | aberta |
| H02 | 2026-12-14 | `DONOS_DO_SUPABASE` e `ESQUEMAS_DO_SUPABASE` do teste de isolamento cobrem tudo o que o Supabase real instala | Primeiro CI: a descoberta não pode apontar função do Supabase | aberta |

## Bloqueios
Quando um requisito parece impossível, contraditório ou depende de algo externo, pare e registre aqui com 2 ou 3 saídas possíveis e a recomendação.

| Código | Data | O que travou | Saídas possíveis (com recomendação) | Situação |
|---|---|---|---|---|
| B01 | 2026-12-14 | A prova `licencas` recusava o `package-lock.json`: 14 pacotes opcionais do `sharp` (instalado pelo Next) têm licença LGPL-3.0 | Dono escolheu a opção A em 14/12/2026: exceção só para `@img/sharp-*` e só LGPL-3.0, na prova do kit | resolvido (D07) |
