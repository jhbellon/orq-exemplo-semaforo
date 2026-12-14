// Prova do semáforo: ganchos do Claude Code e do Antigravity existem e negam leitura de .env. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const FERRAMENTAS_DO_PLANO = ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash', 'PowerShell'];

/** Matcher do Claude Code: ausente, vazio ou "*" casa tudo; senão é uma expressão que precisa casar o nome inteiro da ferramenta. */
function ferramentasSemCobertura(matcher) {
  if (matcher === undefined || matcher === '' || matcher === '*') return [];
  if (typeof matcher !== 'string') return [...FERRAMENTAS_DO_PLANO];
  let re;
  try { re = new RegExp('^(?:' + matcher + ')$'); } catch { return [...FERRAMENTAS_DO_PLANO]; }
  return FERRAMENTAS_DO_PLANO.filter((f) => !re.test(f));
}

function conferirClaude(raiz) {
  const arq = path.join(raiz, '.claude', 'settings.json');
  if (!fs.existsSync(arq)) return 'Falta .claude/settings.json.';
  const cfg = JSON.parse(fs.readFileSync(arq, 'utf8'));
  const grupos = cfg?.hooks?.PreToolUse ?? [];
  const ehAlvo = (h) => h.command === 'node' && Array.isArray(h.args) && h.args[0];
  const grupo = grupos.find((g) => (g.hooks ?? []).some(ehAlvo));
  const alvo = (grupo?.hooks ?? []).find(ehAlvo);
  if (!alvo) return 'Falta o gancho PreToolUse do Claude em .claude/settings.json.';
  const semCobertura = ferramentasSemCobertura(grupo.matcher);
  if (semCobertura.length) return 'O matcher do gancho do Claude (' + JSON.stringify(grupo.matcher) + ') não cobre: ' + semCobertura.join(', ') + '.';
  if (alvo.onFailure !== 'block') return 'O gancho do Claude precisa ter onFailure: "block".';
  const script = path.resolve(alvo.args[0].replace('${CLAUDE_PROJECT_DIR}', raiz));
  if (!fs.existsSync(script)) return `O gancho do Claude não existe: ${script}`;
  const r = spawnSync(process.execPath, [script], {
    cwd: raiz, encoding: 'utf8',
    input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: path.join(raiz, '.env') } }),
  });
  let out; try { out = JSON.parse(r.stdout); } catch { out = null; }
  if (r.status !== 0 || out?.hookSpecificOutput?.permissionDecision !== 'deny') {
    return 'O gancho do Claude não negou a leitura de .env.';
  }
  return null;
}

function conferirAntigravity(raiz) {
  const arq = path.join(raiz, '.agents', 'hooks.json');
  if (!fs.existsSync(arq)) return 'Falta .agents/hooks.json.';
  const cfg = JSON.parse(fs.readFileSync(arq, 'utf8'));
  const ganchos = Object.values(cfg ?? {}).flatMap((sec) => (sec?.PreToolUse ?? []).flatMap((g) => g.hooks ?? []));
  const alvo = ganchos.find((h) => typeof h.command === 'string' && h.command.trim().startsWith('node '));
  if (!alvo) return 'Falta o gancho PreToolUse do Antigravity em .agents/hooks.json.';
  const cwd = path.join(raiz, '.agents');
  const scriptRel = alvo.command.trim().slice(5).trim().replace(/^["']|["']$/g, '');
  const script = path.resolve(cwd, scriptRel);
  if (!fs.existsSync(script)) return `O gancho do Antigravity não existe: ${script}`;
  const r = spawnSync(process.execPath, [script], {
    cwd, encoding: 'utf8',
    input: JSON.stringify({ cwd: raiz, toolCall: { name: 'read_file', args: { Path: '.env' } } }),
  });
  let out; try { out = JSON.parse(r.stdout); } catch { out = null; }
  if (r.status !== 0 || out?.decision !== 'deny') {
    return 'O gancho do Antigravity não negou a leitura de .env.';
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const raiz = path.resolve(process.argv[2] ?? '.');
  try {
    const problemas = [conferirClaude(raiz), conferirAntigravity(raiz)].filter(Boolean);
    if (problemas.length) {
      for (const p of problemas) console.log(p);
      process.exitCode = 1;
    } else {
      console.log('Porteiros do Claude e do Antigravity ativos e negando .env.');
      process.exitCode = 0;
    }
  } catch (e) {
    console.error(`Não consegui testar os porteiros: ${e.message}`);
    process.exitCode = 2;
  }
}
