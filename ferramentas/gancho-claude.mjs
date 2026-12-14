// Gancho PreToolUse do Claude Code. Lê o JSON do stdin e responde deny/ask, ou fica em silêncio para liberar.
import fs from 'node:fs';
import { avaliarAcao } from './regras-bloqueio.mjs';

const responder = (/** @type {'deny'|'ask'} */ d, /** @type {string} */ motivo) =>
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: motivo },
  }));

try {
  const dados = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!dados || typeof dados.tool_name !== 'string' || !dados.tool_input || typeof dados.tool_input !== 'object') throw new Error('formato');
  if (typeof dados.cwd === 'string') { try { process.chdir(dados.cwd); } catch { /* segue na pasta atual */ } }
  const r = avaliarAcao({ ferramenta: dados.tool_name, entrada: dados.tool_input });
  if (r.decisao === 'negar') responder('deny', r.motivo);
  else if (r.decisao === 'perguntar') responder('ask', r.motivo);
} catch {
  responder('deny', 'Não consegui ler a ação; bloqueada por segurança.');
}
process.exitCode = 0; // sem process.exit, para não cortar a saída antes de ela ser escrita
