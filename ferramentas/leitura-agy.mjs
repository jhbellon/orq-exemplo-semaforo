// Peças do chamar-gemini: montar os argumentos do agy, ler a saída stream-json e fotografar pastas. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MODELO_VALIDO = /^gemini-4-(hydrogen|carbon|neon)-(low|medium|high|xhigh)$/;
const TEXTO_LER = 'Leia o arquivo PEDIDO-GEMINI.txt nesta pasta e siga o que ele pede. Use só a leitura de arquivos: comandos de terminal são negados neste modo. '
  + 'A lista dos arquivos do projeto está em LISTA-DE-ARQUIVOS.txt. Responda só em texto. Não altere, crie nem apague arquivos.';
const TEXTO_CONSTRUIR = 'Leia o arquivo PEDIDO-GEMINI.txt nesta pasta e siga o que ele pede. Você pode criar e editar arquivos nesta pasta; não mexa em nada fora dela. '
  + 'A lista dos arquivos do projeto está em LISTA-DE-ARQUIVOS.txt. Para apagar um arquivo, escreva o caminho relativo dele numa linha do arquivo APAGAR.txt (não use o terminal para apagar). '
  + 'No terminal só rodam os comandos liberados pela ordem de serviço; os outros são negados. Ao terminar, responda com um resumo curto do que fez.';

/** Argumentos do agy. `ler`: modo plan. `construir`: accept-edits dentro do isolamento (--sandbox). Nunca a opção que aprova tudo. */
export function montarArgs({ modelo, minutos, settings, modo = 'ler' }) {
  if (typeof modelo !== 'string' || !MODELO_VALIDO.test(modelo)) {
    throw new Error(`Modelo fora da lista permitida: "${modelo}". Use gemini-4-(hydrogen|carbon|neon)-(low|medium|high|xhigh).`);
  }
  if (modo !== 'ler' && modo !== 'construir') throw new Error(`Modo inválido: "${modo}". Use ler ou construir.`);
  if (typeof settings !== 'string' || !settings.trim()) throw new Error('Falta o caminho do arquivo settings do agy (settings).');
  if (!Number.isFinite(minutos) || minutos <= 0) throw new Error(`Minutos inválidos: "${minutos}".`);
  const construir = modo === 'construir';
  return ['-p', construir ? TEXTO_CONSTRUIR : TEXTO_LER, '--model', modelo, '--mode', construir ? 'accept-edits' : 'plan', '--output-format', 'stream-json',
    '--settings', settings, ...(construir ? ['--sandbox'] : []), '--print-timeout', `${minutos}m`];
}

/**
 * Lê a saída stream-json do agy, uma linha JSON por evento.
 * @returns {{ modeloConfirmado: boolean, modelo?: string, modoPermissao?: string, ferramentas: {nome: string, erro?: string}[],
 *   status: string, resposta: string, avisos: string[] }}
 */
export function lerSaida(texto, modeloPedido) {
  const avisos = [];
  const ferramentas = [];
  const trechos = [];
  let modelo; let modoPermissao; let status = 'SEM_RESULTADO'; let resposta;
  String(texto ?? '').split(/\r?\n/).forEach((linha, i) => {
    if (!linha.trim()) return;
    let ev;
    try { ev = JSON.parse(linha); } catch { avisos.push(`Linha ${i + 1} da saída do agy não é JSON e foi ignorada.`); return; }
    if (!ev || typeof ev !== 'object') { avisos.push(`Linha ${i + 1} da saída do agy não é um evento e foi ignorada.`); return; }
    if (ev.event === 'init' && ev.init) {
      if (typeof ev.init.model === 'string') modelo = ev.init.model;
      if (typeof ev.init.permission_mode === 'string') modoPermissao = ev.init.permission_mode;
    } else if (ev.event === 'step_update' && ev.step_update) {
      const s = ev.step_update;
      if (s.step_type === 'agent_response' && typeof s.text_delta === 'string') trechos.push(s.text_delta);
      if (s.step_type === 'tool' && s.state === 'DONE') {
        const f = { nome: s.tool_info?.name ?? s.tool_name ?? 'desconhecida' };
        const erro = s.tool_info?.error?.message;
        if (erro) f.erro = String(erro);
        ferramentas.push(f);
      }
    } else if (ev.event === 'result' && ev.result) {
      if (typeof ev.result.status === 'string') status = ev.result.status;
      if (typeof ev.result.response === 'string') resposta = ev.result.response;
      if (ev.result.error) avisos.push(`O agy informou erro: ${typeof ev.result.error === 'string' ? ev.result.error : JSON.stringify(ev.result.error)}`);
    }
  });
  return {
    modeloConfirmado: modelo !== undefined && modelo === modeloPedido,
    ...(modelo !== undefined ? { modelo } : {}),
    ...(modoPermissao !== undefined ? { modoPermissao } : {}),
    ferramentas, status, resposta: resposta ?? trechos.join(''), avisos,
  };
}

/** Caminho (com /) -> sha256 de cada arquivo da pasta, sem olhar dentro de .git. Links não são seguidos. */
export function fotografar(pasta) {
  const mapa = new Map();
  const andar = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const caminho = path.join(dir, e.name);
      const nome = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) andar(caminho, nome);
      else if (e.isSymbolicLink()) mapa.set(nome, `link:${fs.readlinkSync(caminho)}`);
      else mapa.set(nome, crypto.createHash('sha256').update(fs.readFileSync(caminho)).digest('hex'));
    }
  };
  andar(pasta, '');
  return mapa;
}

/** Lista o que foi criado, alterado ou apagado entre duas fotos. */
export function compararFotos(antes, depois) {
  const dif = [];
  for (const [k, v] of depois) {
    if (!antes.has(k)) dif.push(`criado: ${k}`);
    else if (antes.get(k) !== v) dif.push(`alterado: ${k}`);
  }
  for (const k of antes.keys()) if (!depois.has(k)) dif.push(`apagado: ${k}`);
  return dif;
}
