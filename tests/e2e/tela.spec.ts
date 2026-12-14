// Teste E2E de tela e de vazamento de canário nas respostas HTTP (perfil ci-banco, depois do build).
import { test, expect } from '@playwright/test';

test('a tela de pedidos carrega, sem login mostra o aviso certo e não vaza canário', async ({ page }) => {
  const respostas: string[] = [];
  page.on('response', async (res) => {
    const tipo = res.headers()['content-type'] ?? '';
    if (/text|json|javascript/.test(tipo)) {
      try { respostas.push(await res.text()); } catch { /* resposta sem corpo */ }
    }
  });
  await page.goto(process.env.APP_URL ?? 'http://127.0.0.1:3000');
  await expect(page.getByRole('heading', { name: 'Pedidos' })).toBeVisible();
  // Sem sessão (e, no CI, sem SUPABASE_URL), a tela mostra um aviso em vez de pedidos de alguém.
  await expect(page.getByRole('status')).toContainText(/Nenhum pedido|ainda não configurado/);
  const canarios = Object.values(process.env).filter((v): v is string => typeof v === 'string' && v.startsWith('canario-'));
  for (const corpo of respostas) {
    for (const c of canarios) expect(corpo).not.toContain(c);
  }
});
