// Regra de bloqueio única (Claude Code e Antigravity usam a mesma). Só módulos nativos do Node.
import fs from 'node:fs';
import { ehCaminhoSegredo, globPodeCasarSegredo, pastaTemSegredo } from './caminho-segredo.mjs';
import { avaliarComando } from './analise-comando.mjs';

export { ehCaminhoSegredo };

const FERRAMENTAS_COMANDO = new Set(['bash', 'powershell', 'run_command', 'shell', 'terminal', 'execute_command']);
const CAMPOS_COMANDO = ['command', 'CommandLine', 'cmd'];
const CAMPOS_CAMINHO = ['file_path', 'path', 'notebook_path', 'AbsolutePath', 'TargetFile', 'SearchPath',
  'DirectoryPath', 'Directory', 'filePath', 'target_file', 'paths', 'Path', 'SearchDirectory'];
// Campos que nomeiam um arquivo (os de pasta, como Directory e SearchPath, ficam de fora).
const CAMPOS_ARQUIVO = ['file_path', 'path', 'notebook_path', 'AbsolutePath', 'TargetFile', 'filePath', 'target_file', 'paths', 'Path'];
const FERRAMENTAS_GLOB = new Set(['glob', 'find_by_name', 'glob_search']);
// Ferramentas de arquivo conhecidas: sem caminho na entrada não dá para conferir, então a ação é negada.
const FERRAMENTAS_ARQUIVO = new Set(['read', 'write', 'edit', 'multiedit', 'notebookedit', 'read_file', 'view_file', 'write_file',
  'write_to_file', 'edit_file', 'create_file', 'replace_file_content', 'multi_replace_file_content', 'view_file_outline', 'delete_file']);
const pareceBusca = (/** @type {string} */ nome) => /grep|glob|find|search|list|ls$/.test(nome);

const decisao = (/** @type {'permitir'|'perguntar'|'negar'} */ d, /** @type {string} */ motivo) => ({ decisao: d, motivo });
const textos = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && x.trim());

/**
 * @param {{ ferramenta: string, entrada: object }} acao
 * @returns {{ decisao: 'permitir'|'perguntar'|'negar', motivo: string }}
 */
export function avaliarAcao({ ferramenta, entrada }) {
  const nome = String(ferramenta ?? '').toLowerCase();
  const objeto = entrada !== null && typeof entrada === 'object' && !Array.isArray(entrada);
  const ent = /** @type {Record<string, unknown>} */ (objeto ? entrada : {});

  if (FERRAMENTAS_COMANDO.has(nome)) {
    const campo = CAMPOS_COMANDO.find((c) => typeof ent[c] === 'string');
    if (!campo) return decisao('perguntar', 'Não consegui ler o comando; confirme com o dono.');
    return avaliarComando(/** @type {string} */ (ent[campo]));
  }

  const caminhos = CAMPOS_CAMINHO.flatMap((c) => textos(ent[c]));
  // Ferramenta de arquivo exige campo de caminho de ARQUIVO (um campo de pasta, como Directory, não vale).
  const temCaminhoDeArquivo = CAMPOS_ARQUIVO.some((c) => textos(ent[c]).length > 0);
  if (FERRAMENTAS_ARQUIVO.has(nome) && (!objeto || !temCaminhoDeArquivo))
    return decisao('negar', `A ferramenta "${ferramenta}" chegou sem o caminho do arquivo (ou com a entrada incompleta); não dá para conferir, então fica bloqueada.`);
  const globs = [...textos(ent.glob), ...textos(ent.Includes), ...(FERRAMENTAS_GLOB.has(nome) ? [...textos(ent.pattern), ...textos(ent.Pattern)] : [])];

  const segredo = caminhos.find((c) => ehCaminhoSegredo(c));
  if (segredo) return decisao('negar', `"${segredo}" é arquivo de segredo; a leitura e a escrita estão bloqueadas.`);

  let duvida = null;
  for (const g of globs) {
    const r = globPodeCasarSegredo(g);
    if (r === 'so-segredo') return decisao('negar', `O padrão "${g}" procura arquivo de segredo.`);
    if (r === 'misto' && !duvida) duvida = `O padrão "${g}" pode pegar arquivo de segredo; confirme com o dono.`;
  }
  if (duvida) return decisao('perguntar', duvida);

  if (pareceBusca(nome) && globs.length === 0) {
    const pastas = caminhos.filter((c) => { try { return fs.statSync(c).isDirectory(); } catch { return false; } });
    if (caminhos.length === 0) pastas.push(process.cwd());
    if (pastas.some((p) => pastaTemSegredo(p)))
      return decisao('perguntar', 'A busca passa por uma pasta que tem arquivo de segredo; limite por padrão (glob) ou confirme com o dono.');
  }
  return decisao('permitir', 'Ação sem risco conhecido.');
}
