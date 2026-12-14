// Prova do semáforo: vulnerabilidades altas/críticas via npm audit --json. Só módulos nativos do Node.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolverComando } from './semaforo.mjs';

/** Avalia a saída JSON do npm audit. Sem contagem de dependências auditadas ou erro de rede -> código 2. */
export function avaliarAuditoria(stdout, codigoComando) {
  let obj;
  try { obj = JSON.parse(String(stdout ?? '')); } catch { return { codigo: 2, mensagem: 'Não consegui ler a saída JSON do npm audit.' }; }
  if (!obj || typeof obj !== 'object' || obj.error) {
    const det = obj?.error?.summary ?? obj?.error?.code ?? 'erro no npm audit';
    return { codigo: 2, mensagem: `npm audit não consultou o registro: ${det}` };
  }
  const totalDeps = obj?.metadata?.dependencies?.total;
  const vulns = obj?.metadata?.vulnerabilities;
  if (typeof totalDeps !== 'number' || !vulns || typeof vulns !== 'object') {
    return { codigo: 2, mensagem: 'Saída do npm audit sem contagem de dependências auditadas.' };
  }
  const altas = Number(vulns.high ?? 0);
  const criticas = Number(vulns.critical ?? 0);
  if (altas > 0 || criticas > 0) {
    return { codigo: 1, mensagem: `Achados no npm audit: ${criticas} crítico(s) e ${altas} alto(s) em ${totalDeps} dependências.` };
  }
  if (codigoComando !== 0) return { codigo: 2, mensagem: `npm audit terminou com código ${codigoComando} sem achados altos/críticos.` };
  return { codigo: 0, mensagem: `${totalDeps} dependências auditadas sem falhas altas ou críticas.` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { bin, args } = resolverComando('npm', ['audit', '--json', '--audit-level=high']);
  const r = spawnSync(bin, args, { encoding: 'utf8', shell: false, maxBuffer: 32 * 1024 * 1024 });
  if (r.error) {
    console.error(`Não consegui rodar o npm audit: ${r.error.message}`);
    process.exitCode = 2;
  } else {
    const res = avaliarAuditoria(r.stdout, r.status);
    console.log(res.mensagem);
    process.exitCode = res.codigo;
  }
}
