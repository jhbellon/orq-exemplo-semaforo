---
trigger: always_on
description: Garante integridade de testes, TDD e proíbe declarar tarefa pronta sem prova mecânica.
---

# Regra: Integridade de Testes e Prova de "Pronto"

1. **Nunca trapaceie em testes:** é estritamente proibido apagar testes existentes, adicionar `test.skip` / `.only`, comentar asserções, enfraquecer expectativas ou retornar sucesso falso para fazer o CI passar.
2. **Rota de escalonamento (`docs/projeto/HIPOTESES.md`):** se um requisito parecer impossível, contraditório ou bloqueado por dependência externa, **pare imediatamente**, não improvise gambiarra e registre o bloqueio em `docs/projeto/HIPOTESES.md` com 2–3 opções de saída para o fundador decidir.
3. **Red → Green (TDD):** em lógica de negócio, segurança, RLS, webhooks e correção de bugs, escreva primeiro o teste reproduzindo a falha/requisito, comprove que falha (*Red*) e só depois implemente (*Green*).
4. **Teste de mutação em segurança:** para testes de RLS, autorização e idempotência, valide (localmente ou via StrykerJS no diff) que quebrar a proteção de propósito realmente faz o teste falhar.
5. **Proibido declarar pronto sem evidência:** antes de encerrar qualquer entrega, rode os comandos de verificação do `AGENTS.md` e o semáforo (`node ferramentas/semaforo.mjs --perfil local --saida resultados-local.json`) e reporte os resultados reais. Simulação ou leitura estática nunca valem como teste executado.
6. **Escada de saída:** no máximo 2 rodadas de correção sobre o mesmo erro; se não resolver, pare, diagnostique a causa raiz e escale ao fundador.
