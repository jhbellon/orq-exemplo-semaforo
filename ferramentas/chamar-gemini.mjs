// O Claude chama o Gemini pela CLI do Antigravity (agy -p), numa cópia limpa, com o modelo conferido. Só módulos nativos do Node.
// Dois modos: `ler` (padrão, só leitura) e `construir` (cria, edita e apaga na cópia e entrega um pacote de mudanças; nunca aplica no projeto real).
// Códigos de saída: 0 ok | 3 recusado antes de chamar | 4 modelo diferente do pedido | 5 modelo não confirmado
//   | 6 o agy falhou (inclui tempo esgotado e falta de login) | 7 a pasta original mudou | 10 o Gemini alterou a cópia (modo ler)
//   | 11 o agy rodou num modo que aprova tudo sozinho | 12 o Gemini terminou sem resposta | 13 usou ferramenta fora da leitura (modo ler)
//   | 14 a mudança do modo construir traz dado pessoal, chave, segredo, link, arquivo protegido alterado ou APAGAR.txt ruim (sem pacote)
//   | 15 execução ok, mas não consegui apagar a pasta temporária da cópia (apague à mão)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { copiarLimpo } from './copia-limpa.mjs';
import { conferirConfigGlobal, conferirSintese, montarSettings, validarComandos, FERRAMENTAS_DE_LEITURA } from './travas-gemini.mjs';
import { montarArgs, lerSaida, fotografar, compararFotos, MODELO_VALIDO } from './leitura-agy.mjs';
import { lerRegrasProjeto, modeloPermitido, conferirPedido, montarPular } from './regras-projeto.mjs';
import { aplicarApagar, coletarMudancas, conferirMudancas, filtrar, fotografarGit } from './mudancas-gemini.mjs';
import { git, estadoGit, origemLimpa, programaPadrao, rodar, montarRelatorio } from './execucao-agy.mjs';

const semLetra = (p) => String(p).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '').replace(/\/+$/, '').toLowerCase();
const dentroDe = (pasta, raiz) => { const r = semLetra(raiz); return r !== '' && `${semLetra(pasta)}/`.startsWith(`${r}/`); };
const pastaCopiasPadrao = () => (process.platform === 'win32' ? 'C:\\orq-copias' : os.tmpdir());

/**
 * @param {{ raiz: string, modelo: string, pedido: string, minutos?: number, modo?: 'ler' | 'construir',
 *   comandos?: string[], protegidos?: string[], escopo?: string[],
 *   executavel?: { programa: string, argsIniciais: string[] }, casa?: string, pastaCopias?: string, raizProtegida?: string }} p
 *   `executavel`, `casa` (pasta do usuário; padrão os.homedir()), `pastaCopias` e `raizProtegida` são internos, só para os testes.
 * @returns {{ codigo: number, relatorio?: string, pacote?: string, arquivos?: object[], problemas: string[], copia?: string }}
 */
export function chamarGemini({ raiz, modelo, pedido, minutos = 20, modo = 'ler', comandos = [], protegidos, escopo = [], executavel, casa = os.homedir(),
  pastaCopias = pastaCopiasPadrao(), raizProtegida = path.dirname(os.homedir()),
  remover = (p) => fs.rmSync(p, { recursive: true, force: true }) }) {
  const problemas = [];
  const recusa = (m) => { problemas.push(m); return { codigo: 3, problemas }; };
  const construir = modo === 'construir';
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return recusa('Recusei: há uma chave de API do Google no ambiente (GEMINI_API_KEY ou GOOGLE_API_KEY), e isso cobraria pela API. Tire a chave; o login deve ser o da conta Google AI Pro.');
  if (typeof modelo !== 'string' || !MODELO_VALIDO.test(modelo)) return recusa(`Recusei: modelo fora da lista permitida ("${modelo}").`);
  try { montarArgs({ modelo, minutos, settings: 'x', modo }); } catch (e) { return recusa(e.message); }
  const origem = path.resolve(raiz);
  let regras;
  try { regras = lerRegrasProjeto(origem); } catch (e) { return recusa(`Recusei: ${e.message}`); }
  if (!modeloPermitido(modelo, regras)) return recusa(`Recusei: o orquestrador.json deste projeto não permite o modelo ${modelo}.`);
  let textoPedido;
  try { textoPedido = fs.readFileSync(path.resolve(pedido), 'utf8'); } catch { return recusa(`Recusei: não consegui ler o arquivo do pedido (${pedido}).`); }
  const recusaPedido = conferirPedido(textoPedido, regras);
  if (recusaPedido) return recusa(recusaPedido);
  let config;
  try { config = conferirConfigGlobal(casa); } catch (e) { return recusa(`Recusei: não consegui conferir a configuração global do agy (${e.message}).`); }
  if (config.recusas.length) { problemas.push(...config.recusas); return { codigo: 3, problemas }; }
  const avisos = [...config.avisos];
  const recusaOrigem = conferirSintese({ origem });
  if (recusaOrigem) return recusa(recusaOrigem);
  const regrasComando = (() => { try { return construir ? validarComandos(comandos) : []; } catch (e) { return e; } })();
  if (regrasComando instanceof Error) return recusa(`Recusei: ${regrasComando.message}`);
  const lista = (protegidos ?? []).map((x) => String(x).trim()).filter(Boolean);
  if (construir && !lista.length) return recusa('Recusei: no modo construir é obrigatório informar os arquivos protegidos (--protegidos), por exemplo os testes do aceite. Lista vazia não protege nada.');
  if (construir && dentroDe(path.resolve(pastaCopias), raizProtegida)) return recusa(`Recusei: a pasta das cópias (${pastaCopias}) fica dentro da raiz protegida (${raizProtegida}); a proibição de escrita travaria a própria cópia. Use uma pasta fora dela.`);
  let antesGit;
  try { antesGit = estadoGit(origem); } catch (e) { return recusa(`Recusei: a pasta original precisa ser um repositório Git com ao menos um commit. ${String(e.message).split('\n')[0]}`); }
  if (construir && !origemLimpa(origem)) return recusa('Recusei: a pasta original tem mudanças soltas (git status). No modo construir ela precisa estar limpa, para o pacote ser conferido contra um ponto conhecido.');

  let id; let copia; let pastaSettings; let resultado = null;
  const saida = (codigo, extra = {}) => { resultado = { codigo, problemas, ...(copia ? { copia } : {}), ...extra }; return resultado; };
  try {
    try { fs.mkdirSync(pastaCopias, { recursive: true }); } catch (e) { return recusa(`Recusei: não consegui criar a pasta das cópias (${pastaCopias}): ${e.message}`); }
    id = fs.mkdtempSync(path.join(pastaCopias, 'g-'));
    pastaSettings = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-settings-'));
    copia = path.join(id, 'copia');
    const contador = { n: 0 };
    try { copiarLimpo(origem, copia, { pular: montarPular(regras, { semGancho: true, contador }) }); } catch (e) { problemas.push(e.message); return saida(3); }
    const arquivosGit = git(copia, '-c', 'core.quotepath=off', 'ls-files', '-z').split('\0').filter(Boolean);
    const setGit = new Set(arquivosGit);
    const naCopia = (rel) => (rel.endsWith('/')
      ? !rel.startsWith('/') && !rel.startsWith('./') && arquivosGit.some((a) => a.startsWith(rel))
      : setGit.has(rel));
    if (construir) {
      const falta = lista.filter((p) => !naCopia(p));
      if (falta.length) { problemas.push(`Recusei: arquivo protegido que não bate exatamente com git ls-files na cópia (${falta.join(', ')}). Para proteger pasta, pasta termina com / (ex.: tests/e2e/). Lista de proteção com caminho errado não protege.`); return saida(3); }
    }
    const arqPedido = path.join(copia, 'PEDIDO-GEMINI.txt');
    fs.writeFileSync(arqPedido, textoPedido);
    const f = filtrar(arqPedido);
    if (f.codigo !== 0) {
      problemas.push(`Recusei: o pedido tem dado pessoal ou chave, ou não pôde ser lido. ${f.linhas.map((x) => x.replace(copia, '.')).join(' ')}`);
      return saida(3);
    }
    // Lista dos arquivos para o Gemini não precisar do terminal (sem tela, o agy nega comandos sozinho).
    fs.writeFileSync(path.join(copia, 'LISTA-DE-ARQUIVOS.txt'), git(copia, 'ls-files'));
    const arqSettings = path.join(pastaSettings, 'settings.json');
    fs.writeFileSync(arqSettings, JSON.stringify(montarSettings({ copia, modo, comandos: regrasComando, raizProtegida }), null, 2));
    if (construir) {
      const deny = JSON.parse(fs.readFileSync(arqSettings, 'utf8'))?.permissions?.deny ?? [];
      const raizSem = String(raizProtegida).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '').replace(/\/+$/, '');
      if (!deny.includes(`write_file(${raizSem})`) || !deny.includes('mcp(*)')) {
        problemas.push('Recusei: o arquivo de configuração não ficou com a proibição de escrita na raiz protegida.'); return saida(3);
      }
    }
    const args = montarArgs({ modelo, minutos, settings: arqSettings, modo });
    const fotoCopia = construir ? null : fotografar(copia);
    const baseCopia = construir ? git(copia, 'rev-parse', 'HEAD').trim() : null;
    const fotoGit = construir ? JSON.stringify(fotografarGit(copia)) : null;
    const r = rodar(executavel ?? programaPadrao(), args, copia, minutos);

    // Primeiro o que é mais grave: mexeram na pasta original ou (no modo ler) na cópia.
    let depoisGit;
    try { depoisGit = estadoGit(origem); } catch { depoisGit = 'ilegível'; }
    if (depoisGit !== antesGit) { problemas.push('A pasta original mudou durante a chamada (HEAD, arquivos preparados ou status do Git). Confira com git status.'); return saida(7); }
    if (!construir) {
      const mudou = compararFotos(fotoCopia, fotografar(copia));
      if (mudou.length) { problemas.push(`O Gemini alterou a cópia (o modo plan não segurou): ${mudou.join(', ')}`); return saida(10); }
    }

    if (r.error) { problemas.push(`Não consegui rodar o agy (${r.error.code === 'ETIMEDOUT' ? 'tempo esgotado' : r.error.message}).`); return saida(6); }
    if (r.status !== 0) { problemas.push(`O agy terminou com código ${r.status}. Possível falta de login ou modelo desconhecido. ${String(r.stderr ?? '').trim().split('\n')[0]}`); return saida(6); }
    const leitura = lerSaida(r.stdout, modelo);
    if (leitura.status !== 'SUCCESS') { problemas.push(`O agy não terminou com sucesso (status: ${leitura.status}).`); return saida(6); }
    if (leitura.modoPermissao !== 'request-review') { problemas.push(`O agy rodou num modo que aprova tudo sozinho ou desconhecido (${leitura.modoPermissao ?? 'sem modo'}).`); return saida(11); }
    if (leitura.modelo === undefined) { problemas.push('O evento init não trouxe o modelo: não dá para confirmar qual modelo respondeu.'); return saida(5); }
    if (!leitura.modeloConfirmado) { problemas.push(`O modelo que respondeu (${leitura.modelo}) é diferente do pedido (${modelo}).`); return saida(4); }
    for (const t of leitura.ferramentas) {
      if (construir || FERRAMENTAS_DE_LEITURA.includes(t.nome)) continue;
      if (!t.erro) { problemas.push(`O Gemini usou uma ferramenta fora da leitura: ${t.nome}`); return saida(13); }
      avisos.push(`O Gemini tentou ${t.nome} e foi negado: ${t.erro}`);
    }
    if (!String(leitura.resposta ?? '').trim()) {
      const f = leitura.ferramentas.map((x) => `${x.nome}${x.erro ? ` (${x.erro})` : ''}`).join(', ') || 'nenhuma';
      problemas.push(`O Gemini terminou sem resposta. Ferramentas: ${f}. Aviso do agy: ${String(r.stderr ?? '').trim().split(/\r?\n/).slice(0, 3).join(' ') || 'nenhum'}`);
      return saida(12);
    }

    const data = new Date().toISOString().replace(/[:.]/g, '-');
    // O sufixo aleatório evita que duas chamadas no mesmo milissegundo, com o mesmo modelo, escrevam no mesmo arquivo.
    const estilo = path.join(os.tmpdir(), `gemini-${modelo}-${data}-${randomBytes(4).toString('hex')}`);
    if (!construir) {
      fs.writeFileSync(`${estilo}.md`, montarRelatorio({ leitura, stderr: r.stderr, avisosConfig: avisos, fora: contador.n }));
      return saida(0, { relatorio: `${estilo}.md` });
    }
    if (JSON.stringify(fotografarGit(copia)) !== fotoGit) {
      problemas.push('O Gemini mexeu na configuração do Git da cópia (.git/config, hooks ou attributes). Pacote recusado por segurança.');
      return saida(14);
    }
    const ap = aplicarApagar(copia);
    if (ap.problemas.length) { problemas.push(...ap.problemas); return saida(14); }
    const mud = coletarMudancas(copia, { base: baseCopia });
    const conf = conferirMudancas(copia, mud.arquivos, { protegidos: [...lista, 'orquestrador.json'], escopo, textosProtegidos: regras.textosProtegidos });
    if (conf.problemas.length) { problemas.push(...conf.problemas); return saida(14); }
    fs.writeFileSync(`${estilo}.patch`, mud.patchBytes);
    fs.writeFileSync(`${estilo}.md`, montarRelatorio({ leitura, stderr: r.stderr, avisosConfig: avisos, fora: contador.n,
      extra: { arquivos: mud.arquivos, apagados: ap.apagados, avisosMudanca: conf.avisos, pacote: `${estilo}.patch` } }));
    return saida(0, { relatorio: `${estilo}.md`, pacote: `${estilo}.patch`, arquivos: mud.arquivos });
  } catch (e) {
    problemas.push(`Erro inesperado: ${e.message}`);
    return saida(6);
  } finally {
    const limpar = (alvo, rotulo) => {
      if (!alvo) return;
      try { remover(alvo); } catch (e) {
        problemas.push(`Aviso de limpeza: não consegui apagar ${rotulo} (${alvo}): ${e.message}. Apague à mão.`);
        if (resultado && resultado.codigo === 0) resultado.codigo = 15;
      }
    };
    limpar(id, 'a pasta da cópia');
    limpar(pastaSettings, 'a pasta temporária de configuração');
  }
}

const lerLinhas = (arq) => fs.readFileSync(path.resolve(arq), 'utf8').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

const AJUDA = `Uso: node ferramentas/chamar-gemini.mjs --modelo <gemini-4-...> --pedido <arquivo.txt> [--modo ler|construir] [--comandos <arquivo.txt>] [--protegidos <arquivo.txt>] [--escopo <arquivo.txt>] [--minutos 20]
  (rode na raiz do projeto; os arquivos de lista têm um item por linha)
  ler (padrão): só leitura; devolve um relatório.
  construir: o Gemini cria, edita e apaga numa cópia; devolve relatório e um pacote (.patch) que o Claude confere e aplica. Exige --protegidos (testes do aceite, só leitura).
    --comandos: regras do terminal, uma por linha: command(prefixo) ou command(regex:...). Sem o arquivo, nenhum comando é liberado.
    --escopo: caminhos esperados; arquivo fora deles vira aviso.
Códigos: 0 ok | 3 recusado antes de chamar | 4 modelo diferente | 5 modelo não confirmado | 6 o agy falhou | 7 a pasta original mudou
  | 10 o Gemini alterou a cópia (ler) | 11 modo que aprova tudo | 12 sem resposta | 13 ferramenta fora da leitura (ler) | 14 mudança recusada (construir) | 15 erro ao apagar pasta temporária`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pega = (nome) => { const i = process.argv.indexOf(nome); return i >= 0 ? process.argv[i + 1] : undefined; };
  const modelo = pega('--modelo');
  const pedido = pega('--pedido');
  const modo = pega('--modo') ?? 'ler';
  const minutos = pega('--minutos') === undefined ? 20 : Number(pega('--minutos'));
  if (!modelo || !pedido) {
    console.log(AJUDA);
    process.exitCode = 3;
  } else {
    let extra = {};
    let erroLista = null;
    try {
      for (const [flag, campo] of [['--comandos', 'comandos'], ['--protegidos', 'protegidos'], ['--escopo', 'escopo']]) {
        if (pega(flag) !== undefined) extra[campo] = lerLinhas(pega(flag));
      }
    } catch (e) { erroLista = e; }
    if (erroLista) {
      console.log(`Recusei: não consegui ler os arquivos de lista (${erroLista.message}).`);
      process.exitCode = 3;
    } else {
      const r = chamarGemini({ raiz: process.cwd(), modelo, pedido, minutos, modo, ...extra });
      process.exitCode = r.codigo;
      if (r.codigo === 0 || r.codigo === 15) {
        console.log(`Pronto. Relatório do Gemini em: ${r.relatorio}${r.pacote ? `\nPacote de mudanças em: ${r.pacote} (${r.arquivos.length} arquivo(s)). Nada foi aplicado no projeto real: confira a lista e o diff, rode os testes e aplique um pacote por vez.` : ''}\nConferências: modelo confirmado, modo de permissão seguro, pasta original intacta. A resposta não é impressa aqui: leia o relatório e confira.`);
        if (r.codigo === 15) console.log(`Atenção (código 15):\n${r.problemas.join('\n')}`);
      } else console.log(`Não deu certo (código ${r.codigo}).\n${r.problemas.join('\n')}`);
    }
  }
}
