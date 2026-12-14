// Regras de cada projeto para o chamar-gemini, lidas de <raiz>/orquestrador.json. Só módulos nativos do Node.
import fs from 'node:fs';
import path from 'node:path';
import { leiturasDeTexto } from './filtro-dados-pessoais.mjs';

const PASTAS_PADRAO = ['privado', 'historico', 'materiais/locais'];
const FAMILIAS = ['gemini', 'codex', 'claude'];
const normalizar = (t) => String(t ?? '').normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
const comBarra = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

function listaDeTextos(valor, nome, arquivo) {
  if (valor === undefined) return [];
  if (!Array.isArray(valor) || valor.some((x) => typeof x !== 'string' || !x.trim())) {
    throw new Error(`orquestrador.json (${arquivo}): "${nome}" deve ser uma lista de textos não vazios.`);
  }
  return valor.map((x) => x.trim());
}

/**
 * @returns {{ arquivo: string | null, pastasPrivadas: string[], textosProtegidos: string[], modelos: string[] | null }}
 * Sem arquivo, só os padrões. JSON ilegível ou tipo errado: erro.
 */
export function lerRegrasProjeto(raiz) {
  const arquivo = path.join(path.resolve(raiz), 'orquestrador.json');
  if (!fs.existsSync(arquivo)) return { arquivo: null, pastasPrivadas: [...PASTAS_PADRAO], textosProtegidos: [], modelos: null };
  let obj;
  try { obj = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch (e) { throw new Error(`orquestrador.json (${arquivo}) está ilegível: ${e.message}`); }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error(`orquestrador.json (${arquivo}) deve ser um objeto JSON.`);
  const extras = listaDeTextos(obj.pastasPrivadas, 'pastasPrivadas', arquivo).map(comBarra);
  const textosProtegidos = listaDeTextos(obj.textosProtegidos, 'textosProtegidos', arquivo);
  let modelos = null;
  if (obj.modelos !== undefined && obj.modelos !== null) {
    if (!Array.isArray(obj.modelos) || obj.modelos.some((m) => !FAMILIAS.includes(m))) {
      throw new Error(`orquestrador.json (${arquivo}): "modelos" deve listar só ${FAMILIAS.join(', ')} (ou ser null).`);
    }
    modelos = [...obj.modelos];
  }
  return { arquivo, pastasPrivadas: [...new Set([...PASTAS_PADRAO, ...extras])], textosProtegidos, modelos };
}

/** gemini-... -> gemini; gpt-... -> codex; claude-... -> claude; outro -> null. */
export function familiaDoModelo(modelo) {
  const m = String(modelo ?? '');
  if (m.startsWith('gemini-')) return 'gemini';
  if (m.startsWith('gpt-')) return 'codex';
  if (m.startsWith('claude-')) return 'claude';
  return null;
}

export function modeloPermitido(modelo, regras) {
  if (!regras.modelos) return true;
  const f = familiaDoModelo(modelo);
  return f !== null && regras.modelos.includes(f);
}

/** O caminho relativo (com / ou \) contém alguma pasta privada em qualquer nível? */
export function caminhoEhPrivado(rel, pastas) {
  const r = `/${normalizar(comBarra(rel))}/`;
  return pastas.some((p) => { const q = normalizar(comBarra(p)); return q !== '' && r.includes(`/${q}/`); });
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Recusa o pedido que cita pasta privada ou texto protegido. Devolve a mensagem ou null. */
export function conferirPedido(texto, regras) {
  const n = normalizar(texto).replace(/\\/g, '/');
  for (const p of regras.pastasPrivadas) {
    const q = normalizar(comBarra(p));
    if (new RegExp(`(^|[^a-z0-9_-])${escapar(q)}${q.includes('/') ? '' : '/'}`).test(n)) return `Recusei: o pedido cita uma pasta privada (${p}).`;
  }
  for (const t of regras.textosProtegidos) {
    if (n.includes(normalizar(t))) return 'Recusei: o pedido cita um texto protegido do projeto.';
  }
  return null;
}

/** Função `pular` do copiarLimpo: pastas privadas, arquivo com texto protegido e (opcional) o gancho do kit. */
export function montarPular(regras, { semGancho = false, contador } = {}) {
  const textos = regras.textosProtegidos.map(normalizar);
  return (rel, conteudo) => {
    let pula = caminhoEhPrivado(rel, regras.pastasPrivadas) || (semGancho && comBarra(rel) === '.agents/hooks.json');
    if (!pula && textos.length) {
      pula = leiturasDeTexto(conteudo).some((bruto) => { const t = normalizar(bruto); return textos.some((x) => t.includes(x)); });
    }
    if (pula && contador) contador.n++;
    return pula;
  };
}
