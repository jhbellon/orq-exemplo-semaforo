// Ajudas dos testes do piso do CI (workflow de exemplo e atalho de conferência). Não é teste.
import { conferirPisoCi } from './prova-piso-ci.mjs';

export const SHA = 'a'.repeat(40);

export function wfValido() {
  return {
    name: 'Semáforo',
    on: { pull_request: {}, push: { branches: ['main'] } },
    permissions: { contents: 'read' },
    jobs: {
      semaforo: {
        'runs-on': 'ubuntu-latest',
        permissions: { contents: 'read' },
        steps: [
          { uses: `actions/checkout@${SHA}`, with: { 'fetch-depth': 0 } },
          { run: 'node ferramentas/semaforo.mjs --perfil ci-app --saida resultados-app.json' },
          { if: 'always()', uses: `actions/upload-artifact@${SHA}`, with: { name: 'res-app', path: 'resultados-app.json' } },
        ],
      },
      banco: {
        'runs-on': 'ubuntu-latest',
        permissions: { contents: 'read' },
        steps: [
          { uses: `actions/checkout@${SHA}` },
          { run: 'node ferramentas/semaforo.mjs --perfil ci-banco --saida resultados-banco.json' },
          { if: 'always()', uses: `actions/upload-artifact@${SHA}`, with: { name: 'res-banco', path: 'resultados-banco.json' } },
        ],
      },
      painel: {
        'runs-on': 'ubuntu-latest',
        needs: ['semaforo', 'banco'],
        if: 'always()',
        permissions: { contents: 'read', 'pull-requests': 'write' },
        steps: [
          { uses: `actions/checkout@${SHA}` },
          { uses: `actions/setup-node@${SHA}`, with: { 'node-version': '24' } },
          { uses: `actions/download-artifact@${SHA}`, with: { pattern: 'resultados-*', 'merge-multiple': true } },
          {
            env: { RES_SEMAFORO: '${{ needs.semaforo.result }}', RES_BANCO: '${{ needs.banco.result }}' },
            run: 'node ferramentas/painel-ci.mjs',
          },
        ],
      },
    },
  };
}

export const PROJ_OK = { pastaTestes: 'tests', temArquivoTeste: () => true };
export const testar = (obj, extraArqs = [], proj = PROJ_OK) => conferirPisoCi(
  [{ caminho: '.github/workflows/semaforo.yml', texto: typeof obj === 'string' ? obj : JSON.stringify(obj) }, ...extraArqs],
  proj,
);
