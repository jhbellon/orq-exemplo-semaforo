// Testes E2E da tela de pedidos e de vazamento de canário nas respostas HTTP (perfil ci-banco, depois do build).
// Dois servidores (ver playwright.config.ts): o da porta 3000 sem Supabase configurado e o da 3001 com configuração
// fictícia, mas sem sessão. O servidor da 3001 aponta para um endereço que não responde: se a tela tentasse consultar o
// banco sem sessão, apareceria o aviso de erro em vez da lista vazia.
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

const COM_CONFIGURACAO = process.env.APP_URL_COM_CONFIGURACAO ?? 'http://127.0.0.1:3001';

/** Canários esperados: um valor `canario-...` para cada variável secreta do semaforo.config.json. Lista vazia ou canário faltando reprova. */
function canariosEsperados(): string[] {
  const { variaveisSecretas } = JSON.parse(readFileSync('semaforo.config.json', 'utf8')) as { variaveisSecretas?: string[] };
  expect(variaveisSecretas ?? [], 'semaforo.config.json precisa listar variaveisSecretas').not.toHaveLength(0);
  return (variaveisSecretas ?? []).map((nome) => {
    const valor = process.env[nome];
    expect(valor ?? '', `a variável ${nome} precisa estar definida com um canário (canario-...)`).toMatch(/^canario-./);
    return valor as string;
  });
}

/** Abre a página, espera todas as respostas terminarem e confere que nenhuma tem canário. Reprova se nada foi examinado. */
async function abrirSemVazar(page: Page, canarios: string[], url: string): Promise<void> {
  const leituras: Promise<string | null>[] = [];
  page.on('response', (res) => {
    const tipo = res.headers()['content-type'] ?? '';
    if (!/text|json|javascript/.test(tipo)) return;
    leituras.push(res.text().catch(() => null)); // resposta sem corpo (redirecionamento) vira null
  });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  const corpos = (await Promise.all(leituras)).filter((c): c is string => c !== null);
  expect(corpos.length, 'nenhuma resposta de texto foi examinada').toBeGreaterThan(0);
  for (const corpo of corpos) {
    for (const c of canarios) expect(corpo).not.toContain(c);
  }
}

test.describe('tela de pedidos', () => {
  test('sem Supabase configurado mostra "Serviço ainda não configurado" e não vaza canário', async ({ page }) => {
    const canarios = canariosEsperados();
    await abrirSemVazar(page, canarios, '/');
    await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('Serviço ainda não configurado');
  });

  test('com configuração, mas sem sessão, mostra lista vazia e não erro, sem vazar canário', async ({ page }) => {
    const canarios = canariosEsperados();
    await abrirSemVazar(page, canarios, COM_CONFIGURACAO);
    await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('Nenhum pedido para mostrar');
    await expect(page.getByText('Não consegui carregar os pedidos')).toHaveCount(0); // (o role=alert vazio do Next não conta)
  });
});
