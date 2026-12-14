// Parte do teste de isolamento que fala com o Supabase local: ambiente, conexão de catálogo e usuários de teste.
// Só roda no CI do projeto (perfil ci-banco) ou com `supabase start` no PC. Pacotes: pg e @supabase/supabase-js.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { lerStatusEnv } from './utilitarios';

export type Ambiente = { DB_URL: string; API_URL: string; ANON_KEY: string };
export type Ator = { nome: string; id: string; cliente: SupabaseClient };

/** Erro que significa "o teste não conseguiu rodar" (nunca "isolado"). */
export class ErroNaoRodou extends Error {
  constructor(motivo: string) {
    super(`não consegui rodar: ${motivo}`);
    this.name = 'ErroNaoRodou';
  }
}

export const naoRodou = (motivo: string): ErroNaoRodou => new ErroNaoRodou(motivo);
export const textoDoErro = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Lê DB_URL, API_URL e ANON_KEY de `supabase status -o env`. Não usa a chave de serviço. */
export function lerAmbiente(): Ambiente {
  let saida = '';
  try {
    saida = execFileSync('supabase', ['status', '-o', 'env'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    });
  } catch (e) {
    throw naoRodou(`o comando "supabase status -o env" falhou (o Supabase local está de pé?): ${textoDoErro(e).split('\n')[0]}`);
  }
  try {
    return lerStatusEnv(saida);
  } catch (e) {
    throw naoRodou(textoDoErro(e));
  }
}

/** Conexão de catálogo: só lê o catálogo, semeia e tira as somas. Ela ignora RLS, por isso nunca é usada em ataque. */
export async function conectarCatalogo(env: Ambiente): Promise<Client> {
  const cliente = new Client({ connectionString: env.DB_URL });
  try {
    await cliente.connect();
  } catch (e) {
    throw naoRodou(`não consegui conectar no banco de catálogo: ${textoDoErro(e)}`);
  }
  return cliente;
}

const opcoesAuth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

/** Cliente da API só com a chave anon, sem sessão. */
export function clienteAnon(env: Ambiente): SupabaseClient {
  return createClient(env.API_URL, env.ANON_KEY, { auth: opcoesAuth });
}

/** Cadastra um usuário de teste (e-mail e senha aleatórios) e devolve um cliente com a sessão dele. */
export async function criarUsuario(env: Ambiente, nome: string): Promise<Ator> {
  const email = `teste-${randomUUID()}@example.com`;
  const senha = randomBytes(18).toString('base64url');
  const { data, error } = await clienteAnon(env).auth.signUp({ email, password: senha });
  if (error || !data.user || !data.session) {
    throw naoRodou(`o cadastro do usuário de teste "${nome}" não devolveu sessão (${error ? error.message : 'sem sessão'})`);
  }
  const cliente = createClient(env.API_URL, env.ANON_KEY, {
    auth: opcoesAuth,
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
  return { nome, id: data.user.id, cliente };
}
