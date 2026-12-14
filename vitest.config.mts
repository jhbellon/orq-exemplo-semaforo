import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const aqui = (caminho: string): string => fileURLToPath(new URL(caminho, import.meta.url));

// Os testes que precisam de banco (isolamento e aviso simultâneo) só entram quando alguém os pede pelo caminho
// (perfil ci-banco do semáforo). Sem isso, `npm test` roda só o que dispensa banco.
const pediuBanco = process.argv.some((a) => /tests[\\/]+(isolamento|banco)/.test(a));

export default defineConfig({
  resolve: {
    alias: {
      '@': aqui('./src'),
      // `server-only` falha de propósito fora do servidor do Next; nos testes ele vira um módulo vazio.
      'server-only': aqui('./tests/apoio/server-only.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', ...(pediuBanco ? [] : ['tests/isolamento/**', 'tests/banco/**'])],
  },
});
