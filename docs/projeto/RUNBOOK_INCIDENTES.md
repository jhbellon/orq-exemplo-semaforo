# Cartão de Emergência — Runbook de Incidentes (1 Página, Offline)

> **Regra de ouro:** em pane de produção, a IA atua **100% em modo somente leitura** para diagnosticar. Quem aperta o botão de contenção (desligar flag ou reverter deploy) é **você**.

---

## Links Diretos de Emergência (preencher antes do Go-Live)
- **Vercel (Deployments / Instant Rollback):** `https://vercel.com/<equipe>/<projeto>/deployments`
- **Feature Flags (desligar recurso em segundos):** `<URL Vercel Flags / PostHog>`
- **Sentry (erros em tempo real):** `<URL projeto Sentry>`
- **Better Stack (uptime e logs):** `<URL Better Stack>`
- **Supabase (Status e Backups):** `<URL projeto Supabase>`
- **Asaas / Gateway (pagamentos e webhooks):** `<URL painel gateway>`
- **Advogado LGPD (se houver vazamento de dados — prazo ANPD 3/6 dias úteis):** `<contato>`

---

## Primeiros 5 Minutos (Passo a Passo)
1. **Confirme se está realmente fora do ar:** abra a URL principal e `/api/health` em aba anônima no celular.
2. **Classifique a gravidade:**
   - **SEV1 (Crítico):** site fora do ar, login quebrado, cobrança duplicada ou suspeita de vazamento de dados.
   - **SEV2 (Alto):** recurso secundário quebrado, lentidão grave ou erro em fila/NFS-e.
3. **Peça diagnóstico somente leitura à IA:**
   > `Use a skill operacao-finops em modo SOMENTE LEITURA: consulte os últimos erros no Sentry, logs recentes e o último deploy na Vercel. Classifique SEV1/SEV2 e diga qual é a menor ação de contenção humana.`
4. **Contenha antes de investigar a causa raiz:**
   - Se a falha começou após um deploy recente → clique em **Instant Rollback** na Vercel para a versão anterior saudável.
   - Se a falha é em uma funcionalidade nova → **desligue a Feature Flag**.
   - Se houver suspeita de vazamento de dados ou abuso de API → **rotacione a chave comprometida**, pause a rota afetada e acione o **Advogado LGPD** imediatamente.
5. **Confirme a recuperação:** cheque `/api/health` e o painel de erros por 5 minutos.

---

## Após Conter (com calma, em até 48h)
1. Crie um teste automatizado reproduzindo exatamente a falha que aconteceu.
2. Corrija via Pull Request normal (passando por todo o CI).
3. Registre um *postmortem* curto sem culpa (`docs/postmortems/YYYY-MM-DD-titulo.md`) e adicione uma nova trava no arreio para a falha nunca se repetir.
