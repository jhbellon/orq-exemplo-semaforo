import { defineConfig } from '@playwright/test';

// O semáforo roda `playwright test --reporter=json` e lê o relatório de um arquivo; este é o nome que o JSON usa.
process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ??= 'relatorio-playwright.json';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  retries: 0,
  use: { baseURL: process.env.APP_URL ?? 'http://127.0.0.1:3000' },
  // Sobe o app já compilado (a prova `tela` depende da prova `build`), duas vezes: a da porta 3000 sem Supabase configurado
  // e a da 3001 com configuração fictícia (endereço que não responde), para provar a tela sem login com o banco "configurado".
  webServer: [
    {
      command: 'npm exec --no -- next start --hostname 127.0.0.1 --port 3000',
      url: 'http://127.0.0.1:3000',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'npm exec --no -- next start --hostname 127.0.0.1 --port 3001',
      url: 'http://127.0.0.1:3001',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { ...(process.env as Record<string, string>), SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_ANON_KEY: 'chave-ficticia-sem-valor' },
    },
  ],
});
