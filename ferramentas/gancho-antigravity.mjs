// Gancho PreToolUse do Antigravity. Lê o JSON do stdin e responde deny/ask; para liberar, fica em silêncio (sem "allow",
// para não pular as aprovações do próprio Antigravity). Qualquer erro vira deny: o comportamento do Antigravity
// quando o gancho falha não está documentado.
import fs from 'node:fs';
import { avaliarAcao } from './regras-bloqueio.mjs';

const responder = (/** @type {'deny'|'ask'} */ d, /** @type {string} */ motivo) =>
  process.stdout.write(JSON.stringify({ decision: d, reason: motivo }));

try {
  const dados = JSON.parse(fs.readFileSync(0, 'utf8'));
  const chamada = dados && dados.toolCall;
  if (!chamada || typeof chamada.name !== 'string' || !chamada.args || typeof chamada.args !== 'object') throw new Error('formato');
  // O processo começa em .agents/; as regras olham caminhos a partir da pasta do projeto.
  if (typeof dados.cwd === 'string') { try { process.chdir(dados.cwd); } catch { /* segue na pasta atual */ } }
  const r = avaliarAcao({ ferramenta: chamada.name, entrada: chamada.args });
  if (r.decisao === 'negar') responder('deny', r.motivo);
  else if (r.decisao === 'perguntar') responder('ask', r.motivo);
} catch {
  responder('deny', 'Não consegui ler a ação; bloqueada por segurança.');
}
process.exitCode = 0; // sem process.exit, para não cortar a saída antes de ela ser escrita
