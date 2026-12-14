// Gancho PreToolUse do Antigravity. Lê o JSON do stdin e responde deny/ask; para liberar, fica em silêncio (sem "allow",
// para não pular as aprovações do próprio Antigravity). Qualquer erro vira deny: o comportamento do Antigravity
// quando o gancho falha não está documentado.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { avaliarAcao } from './regras-bloqueio.mjs';

const RAIZ_DO_PROJETO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const responder = (/** @type {'deny'|'ask'} */ d, /** @type {string} */ motivo) =>
  process.stdout.write(JSON.stringify({ decision: d, reason: motivo }));

try {
  const dados = JSON.parse(fs.readFileSync(0, 'utf8'));
  const chamada = dados && dados.toolCall;
  if (!chamada || typeof chamada.name !== 'string' || !chamada.args || typeof chamada.args !== 'object') throw new Error('formato');
  // O processo começa em .agents/; as regras olham caminhos a partir da pasta do projeto.
  // Sem cwd (ou com cwd que não abre), vale a raiz do projeto (pasta pai de ferramentas/); se nem ela abrir, a ação é negada.
  let entrou = false;
  if (typeof dados.cwd === 'string' && dados.cwd.trim()) { try { process.chdir(dados.cwd); entrou = true; } catch { /* tenta a raiz */ } }
  if (!entrou) process.chdir(RAIZ_DO_PROJETO);
  const r = avaliarAcao({ ferramenta: chamada.name, entrada: chamada.args });
  if (r.decisao === 'negar') responder('deny', r.motivo);
  else if (r.decisao === 'perguntar') responder('ask', r.motivo);
} catch {
  responder('deny', 'Não consegui ler a ação; bloqueada por segurança.');
}
process.exitCode = 0; // sem process.exit, para não cortar a saída antes de ela ser escrita
