// Validação de configuração e combinação estrita de provas no CI. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';

const PERFIS_PROVA = new Set(['local', 'ci-app', 'ci-banco']);
const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function lerJsonArquivo(caminho, nomeExibicao) {
  if (!fs.existsSync(caminho) || !fs.statSync(caminho).isFile()) {
    throw new Error(`Falta arquivo obrigatório na pasta atual: ${nomeExibicao}.`);
  }
  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(caminho, 'utf8'));
  } catch (e) {
    throw new Error(`Arquivo ${nomeExibicao} ilegível (JSON inválido): ${e.message}`);
  }
  if (!ehObjeto(obj)) {
    throw new Error(`Arquivo ${nomeExibicao} fora do formato esperado (precisa ser um objeto JSON).`);
  }
  return obj;
}

/** Lê e valida o semaforo.config.json da pasta atual. */
export function lerConfigSemaforo(cwd) {
  const caminho = path.resolve(cwd, 'semaforo.config.json');
  const cfg = lerJsonArquivo(caminho, 'semaforo.config.json');
  if (!Array.isArray(cfg.provas) || cfg.provas.length === 0) {
    throw new Error('O arquivo semaforo.config.json precisa ter a lista "provas" preenchida.');
  }
  const vistos = new Set();
  const provas = [];
  for (const p of cfg.provas) {
    if (!ehObjeto(p) || typeof p.id !== 'string' || p.id.trim() === '') {
      throw new Error('Há uma prova sem "id" válido no semaforo.config.json.');
    }
    if (!PERFIS_PROVA.has(p.perfil)) {
      throw new Error(`A prova "${p.id}" tem perfil inválido "${p.perfil ?? ''}" no semaforo.config.json.`);
    }
    if (vistos.has(p.id)) {
      throw new Error(`A prova "${p.id}" aparece repetida no semaforo.config.json.`);
    }
    vistos.add(p.id);
    provas.push({
      id: p.id,
      titulo: typeof p.titulo === 'string' && p.titulo.trim() !== '' ? p.titulo : p.id,
      perfil: p.perfil,
      seFalhar: p.seFalhar === 'amarelo' ? 'amarelo' : 'vermelho',
    });
  }
  return provas;
}

/** Lê e valida um arquivo resultados-*.json exigindo perfil e commit exatos. */
export function lerResultadoCi(cwd, nomeArquivo, { perfilEsperado, commitEsperado }) {
  const caminho = path.resolve(cwd, nomeArquivo);
  const obj = lerJsonArquivo(caminho, nomeArquivo);
  if (obj.perfil !== perfilEsperado) {
    throw new Error(`Arquivo ${nomeArquivo} veio com perfil "${obj.perfil ?? 'ausente'}", mas o esperado é "${perfilEsperado}".`);
  }
  if (typeof obj.commit !== 'string' || obj.commit.trim() === '') {
    throw new Error(`Arquivo ${nomeArquivo} está sem o campo "commit".`);
  }
  if (obj.commit !== commitEsperado) {
    throw new Error(`Arquivo ${nomeArquivo} é do commit "${obj.commit}", diferente do GITHUB_SHA "${commitEsperado}".`);
  }
  if (!Array.isArray(obj.resultados)) {
    throw new Error(`Arquivo ${nomeArquivo} precisa trazer uma lista "resultados".`);
  }
  return obj.resultados;
}

function indexarResultados(lista) {
  const porId = new Map();
  const duplicados = new Set();
  const itensInvalidos = [];
  for (const r of lista) {
    if (!ehObjeto(r) || typeof r.id !== 'string' || r.id.trim() === '') {
      itensInvalidos.push(r);
      continue;
    }
    if (porId.has(r.id)) duplicados.add(r.id);
    else porId.set(r.id, r);
  }
  return { porId, duplicados, itensInvalidos };
}

/**
 * Monta a lista final de resultados do CI seguindo a ordem de semaforo.config.json.
 * Cada prova usa apenas o arquivo responsável (app para local/ci-app, banco para ci-banco).
 */
export function combinarResultadosCi(provas, { app, banco }) {
  const idxApp = indexarResultados(app);
  const idxBanco = indexarResultados(banco);
  const idsConfig = new Set(provas.map((p) => p.id));
  const final = [];

  for (const p of provas) {
    const responsavel = p.perfil === 'ci-banco' ? idxBanco : idxApp;
    if (responsavel.duplicados.has(p.id)) {
      final.push({ id: p.id, titulo: p.titulo, perfil: p.perfil, cor: 'vermelho', frase: 'resultado duplicado no arquivo responsável' });
      continue;
    }
    const r = responsavel.porId.get(p.id);
    if (!r || r.cor === 'pendente') {
      final.push({ id: p.id, titulo: p.titulo, perfil: p.perfil, cor: 'vermelho', frase: 'não rodou' });
      continue;
    }
    if (r.cor === 'amarelo' && p.seFalhar !== 'amarelo') {
      final.push({ id: p.id, titulo: p.titulo, perfil: p.perfil, cor: 'vermelho', frase: 'amarelo não permitido: esta prova reprova quando falha' });
      continue;
    }
    final.push({
      id: p.id,
      titulo: p.titulo,
      perfil: p.perfil,
      cor: r.cor,
      frase: typeof r.frase === 'string' && r.frase.trim() !== '' ? r.frase : (r.cor === 'verde' ? 'ok' : 'sem detalhe'),
    });
  }

  const desconhecidosVistos = new Set();
  for (const [origem, idx] of [['ci-app', idxApp], ['ci-banco', idxBanco]]) {
    for (const [id, r] of idx.porId.entries()) {
      if (idsConfig.has(id) || desconhecidosVistos.has(id)) continue;
      desconhecidosVistos.add(id);
      final.push({
        id,
        titulo: typeof r.titulo === 'string' && r.titulo.trim() !== '' ? r.titulo : id,
        perfil: typeof r.perfil === 'string' && r.perfil.trim() !== '' ? r.perfil : origem,
        cor: 'vermelho',
        frase: 'prova desconhecida',
      });
    }
    for (let i = 0; i < idx.itensInvalidos.length; i++) {
      final.push({
        id: `(invalida-${origem}-${i + 1})`,
        titulo: 'Prova sem identificador válido',
        perfil: origem,
        cor: 'vermelho',
        frase: 'prova desconhecida',
      });
    }
  }

  return final;
}
