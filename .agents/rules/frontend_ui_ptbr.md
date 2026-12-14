---
trigger: glob
globs: "src/app/**/*.tsx, src/features/**/*.tsx, src/components/**/*.tsx, src/messages/**"
description: Regras de UI, anti-AI slop, pilha de estados, WCAG 2.2 AA e copy em português do Brasil.
---

# Regra: Frontend, UX, Anti-AI Slop, WCAG 2.2 e PT-BR

1. **Nunca entregue só o "caminho feliz":** toda tela com dados precisa cobrir os 4 estados reais — **vazio inicial** (com explicação e 1 CTA claro), **carregamento** (*skeleton* estável), **erro recuperável** (preservando dados digitados + ação clara) e **sucesso**.
2. **Proibições de *AI Slop*:** proibido inventar interface sem referência visual (`DESIGN.md` / `/references/`), usar gradientes roxo-azul genéricos, cartões aninhados sem necessidade, emojis como rótulos de interface ou cores/valores literais fora dos tokens semânticos Tailwind v4 (`@theme`).
3. **Componentes semânticos e RSC por padrão:** use React Server Components por padrão e `'use client'` apenas nas folhas interativas. Use `shadcn/ui` (Base UI); proibido criar botões ou controles clicáveis com `<div>` ou `<span>`.
4. **Acessibilidade WCAG 2.2 AA + ABNT NBR 17225:2025:** `html lang="pt-BR"`, contraste mínimo 4,5:1 (texto normal) e 3:1 (UI), alvos clicáveis ≥ 24×24 px, foco visível (`focus-visible`), 1 único `<h1>` por rota e `<label>` visível em todo campo. **Proibido** usar widgets *overlay* de acessibilidade.
5. **Copy em português do Brasil natural:** voz ativa, tratamento consistente em **"você"** (nunca misturar "tu"), formatos locais (`R$`, `DD/MM/AAAA`), zero "tradutês" ("Submeter"), CTAs descritivos (*verbo + resultado*), mensagens de erro em 3 partes (o que houve, por quê, o que fazer) e **proibição absoluta de inventar números, métricas ou depoimentos**.
6. **Hidratação determinística:** nunca usar `new Date()`, `Math.random()` ou `window`/`localStorage` no render inicial; validar sempre em `next build && next start` com zero erros no console.
