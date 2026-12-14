import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Acesso ao banco só no servidor, dentro de src/domains/*/dal.ts (regra do AGENTS.md do kit).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/domains/*/dal.ts', '**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [
        { name: 'pg', message: 'Acesso ao banco só em src/domains/*/dal.ts.' },
        { name: '@supabase/supabase-js', message: 'Acesso ao banco só em src/domains/*/dal.ts.' },
      ] }],
      // O mesmo vale para importação dinâmica, que `no-restricted-imports` não vê.
      'no-restricted-syntax': ['error', {
        selector: 'ImportExpression[source.value=/^(pg|@supabase\\/supabase-js)($|\\/)/]',
        message: 'Acesso ao banco só em src/domains/*/dal.ts.',
      }],
    },
  },
  {
    // Registro só pelo registrar() de src/lib/registro.ts, que mascara CPF e e-mail antes de escrever (plano 2, prova estilo).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/registro.ts', '**/*.test.ts'],
    rules: { 'no-console': 'error' },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // As ferramentas do semáforo vêm do kit e têm os próprios testes (node --test); ESLint, tsc e Vitest não as varrem.
    'ferramentas/**',
    '.agents/**',
    '.claude/**',
    '.lighthouseci/**',
    'playwright-report/**',
    'test-results/**',
  ]),
]);

export default eslintConfig;
