---
trigger: always_on
description: Controles permanentes de segurança de aplicação, segredos, pagamentos SAQ A, LGPD e ambiente de agentes.
---

# Regra: Segurança, Segredos, Pagamentos e Privacidade

1. **Zero segredos no código ou Git:** nunca escrever chaves de API, senhas, tokens, `.env` ou certificados `.pfx`/`.p12` em código, testes, logs ou arquivos MCP. Use variáveis de ambiente validadas em `src/lib/env.ts`.
2. **Acesso zero à produção:** agentes nunca recebem credenciais *live*, não conectam em banco de produção com escrita e não fazem deploy direto. Tudo passa por PR → CI → aprovação humana.
3. **Fail-closed e RFC 9457:** qualquer erro de autenticação, autorização ou pagamento nega acesso por padrão e retorna `application/problem+json` (RFC 9457) sem *stack trace*, SQL ou detalhes internos.
4. **Logs estruturados sem PII:** proibido `console.log` com dados de clientes ou concatenação livre de texto em logs (previne *Log Injection* CWE-117). Use logger JSON estruturado com mascaramento automático de PII e credenciais.
5. **Pagamentos e avisos do Asaas:** o SaaS nunca guarda nem recebe cartão: use sempre o **checkout hospedado** do provedor (proibido campo HTML ou rota que receba número de cartão ou CVV). O aviso de pagamento (webhook) do Asaas não tem assinatura sobre o conteúdo; ele traz um token no cabeçalho `asaas-access-token`. Portanto:
   - compare esse token com o segredo guardado usando **comparação em tempo constante**;
   - **rejeite** token ausente ou errado (resposta de erro, sem processar nada);
   - **idempotência atômica** pelo ID do evento (gravação única no banco), para não liberar nem cobrar em dobro;
   - opcional: aceitar só os IPs oficiais do Asaas.
   Valores monetários **só** em centavos inteiros (`integer` ou `bigint`), nunca `NUMERIC` nem `float`.
6. **Fiscal sem alíquotas hardcoded:** nunca embutir alíquotas de ISS ou códigos `CST`/`cClassTrib` direto no código — ler sempre de `docs/projeto/fiscal-profile.json` validado pelo contador.
7. **Minimização para APIs de IA:** nunca enviar campos pessoais a provedores externos de LLM fora da lista aprovada em `docs/projeto/campos-ia.json`.
8. **Proteção contra *slopsquatting*:** nunca instalar pacotes novos sem verificar existência real, reputação e licença, usando sempre `npm ci` no CI e versão exata (`--save-exact`) ao instalar.
