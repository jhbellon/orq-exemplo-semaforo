// Teste com banco (perfil ci-banco): o que o app logado (`authenticated`) pode e não pode escrever, e os limites do banco.
// Cada tentativa roda como `authenticated` numa transação que sempre desfaz. Sem banco, falha com "não consegui rodar".
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { lerAmbiente } from '../isolamento/ambiente';

let pool: Pool;
let A: string;
let B: string;
let pedidoA: string;
const U = { donoA: '', membroA: '', donoAB: '' };

type Resultado = { codigo?: string; linhas?: number };

/** Roda `sql` como `authenticated` (com o usuário `uid` logado) e desfaz tudo no fim. */
async function como(uid: string, sql: string, params: unknown[] = []): Promise<Resultado> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [uid, JSON.stringify({ sub: uid, role: 'authenticated' })]);
    const r = await c.query(sql, params);
    return { linhas: r.rowCount ?? 0 };
  } catch (e) {
    return { codigo: (e as { code?: string }).code };
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

async function comoPostgres(sql: string, params: unknown[] = []): Promise<Resultado> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    return { linhas: (await c.query(sql, params)).rowCount ?? 0 };
  } catch (e) {
    return { codigo: (e as { code?: string }).code };
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

describe('permissões de escrita e limites (com banco)', () => {
  beforeAll(async () => {
    pool = new Pool({ connectionString: lerAmbiente().DB_URL, max: 4 });
    for (const nome of Object.keys(U) as (keyof typeof U)[]) {
      U[nome] = (await pool.query('insert into auth.users (id) values (gen_random_uuid()) returning id')).rows[0].id as string;
    }
    A = (await pool.query("insert into public.organizacoes (nome) values ('Permissoes A') returning id")).rows[0].id as string;
    B = (await pool.query("insert into public.organizacoes (nome) values ('Permissoes B') returning id")).rows[0].id as string;
    const vinculos: [string, string, string][] = [[A, U.donoA, 'dono'], [A, U.membroA, 'membro'], [A, U.donoAB, 'dono'], [B, U.donoAB, 'dono']];
    for (const [t, u, p] of vinculos) await pool.query('insert into public.membros (tenant_id, usuario_id, papel) values ($1, $2, $3)', [t, u, p]);
    pedidoA = (await pool.query("insert into public.pedidos (tenant_id, valor_centavos, descricao) values ($1, 1000, 'Pedido A') returning id", [A])).rows[0].id as string;
  }, 60_000);

  afterAll(async () => {
    if (!pool) return;
    await pool.query('delete from public.organizacoes where id = any($1)', [[A, B].filter(Boolean)]);
    await pool.query('delete from auth.users where id = any($1)', [Object.values(U).filter(Boolean)]);
    await pool.end();
  });

  describe('pedidos: o app logado só escreve colunas de negócio', () => {
    const atores = () => [['dono', U.donoA], ['membro', U.membroA]] as const;

    it('controle: dono e membro criam pedido só com colunas de negócio', async () => {
      for (const [papel, uid] of atores()) {
        const r = await como(uid, 'insert into public.pedidos (tenant_id, valor_centavos, descricao) values ($1, 500, $2)', [A, `criado pelo ${papel}`]);
        expect(r, papel).toEqual({ linhas: 1 });
      }
    });

    it('controle: o dono altera valor e descrição', async () => {
      const r = await como(U.donoA, "update public.pedidos set valor_centavos = 2000, descricao = 'novo' where id = $1", [pedidoA]);
      expect(r).toEqual({ linhas: 1 });
    });

    it('insert com pago_em ou pagamentos_registrados dá erro de permissão (42501)', async () => {
      for (const [papel, uid] of atores()) {
        const comPagoEm = await como(uid, "insert into public.pedidos (tenant_id, valor_centavos, descricao, pago_em) values ($1, 500, 'x', now())", [A]);
        expect(comPagoEm.codigo, `${papel} pago_em`).toBe('42501');
        const comContagem = await como(uid, "insert into public.pedidos (tenant_id, valor_centavos, descricao, pagamentos_registrados) values ($1, 500, 'x', 1)", [A]);
        expect(comContagem.codigo, `${papel} pagamentos_registrados`).toBe('42501');
      }
    });

    it('insert escolhendo o id também dá 42501', async () => {
      const r = await como(U.donoA, "insert into public.pedidos (id, tenant_id, valor_centavos, descricao) values ($1, $2, 500, 'x')", [randomUUID(), A]);
      expect(r.codigo).toBe('42501');
    });

    it('update de pago_em ou pagamentos_registrados dá 42501 (dono e membro)', async () => {
      for (const [papel, uid] of atores()) {
        expect((await como(uid, 'update public.pedidos set pago_em = now() where id = $1', [pedidoA])).codigo, `${papel} pago_em`).toBe('42501');
        expect((await como(uid, 'update public.pedidos set pagamentos_registrados = 9 where id = $1', [pedidoA])).codigo, `${papel} pagamentos_registrados`).toBe('42501');
      }
    });

    it('update de tenant_id ou id dá 42501, mesmo para quem é dono de A e de B', async () => {
      for (const uid of [U.donoA, U.donoAB]) {
        expect((await como(uid, 'update public.pedidos set tenant_id = $1 where id = $2', [B, pedidoA])).codigo).toBe('42501');
        expect((await como(uid, 'update public.pedidos set id = $1 where id = $2', [randomUUID(), pedidoA])).codigo).toBe('42501');
      }
    });

    it('o dono apaga pedido; o membro é recusado e a linha continua lá', async () => {
      const novo = (await pool.query("insert into public.pedidos (tenant_id, valor_centavos, descricao) values ($1, 100, 'para apagar') returning id", [A])).rows[0].id as string;
      const membro = await como(U.membroA, 'delete from public.pedidos where id = $1', [novo]);
      expect(membro.codigo === '42501' || membro.linhas === 0, JSON.stringify(membro)).toBe(true);
      expect((await pool.query('select 1 from public.pedidos where id = $1', [novo])).rowCount).toBe(1);
      expect(await como(U.donoA, 'delete from public.pedidos where id = $1', [novo])).toEqual({ linhas: 1 });
    });

    it('o servidor (papel do app no banco) continua marcando o pagamento', async () => {
      const r = await comoPostgres('update public.pedidos set pago_em = now(), pagamentos_registrados = 1 where id = $1', [pedidoA]);
      expect(r).toEqual({ linhas: 1 });
    });
  });

  describe('valor_centavos tem teto no maior inteiro seguro do JavaScript', () => {
    const inserir = (valor: string) => comoPostgres("insert into public.pedidos (tenant_id, valor_centavos, descricao) values ($1, $2, 'limite')", [A, valor]);
    it('9007199254740992 é recusado (23514) e 9007199254740991 é aceito', async () => {
      expect((await inserir('9007199254740992')).codigo).toBe('23514');
      expect(await inserir('9007199254740991')).toEqual({ linhas: 1 });
      expect((await inserir('-1')).codigo).toBe('23514');
    });
  });

  describe('anexos: o caminho do arquivo só vale com a pasta da própria organização', () => {
    const subir = (uid: string, nome: string) => como(uid, "insert into storage.objects (bucket_id, name) values ('anexos', $1)", [nome]);

    it('controle: membro de A sobe A/x.pdf', async () => {
      expect(await subir(U.membroA, `${A}/x.pdf`)).toEqual({ linhas: 1 });
      expect(await subir(U.membroA, `${A}/sub/y.pdf`)).toEqual({ linhas: 1 });
    });

    it('recusa caminho com segmento "." ou ".." (A/../B/x.pdf, ./x, A/./x)', async () => {
      for (const nome of [`${A}/../${B}/x.pdf`, `${A}/./x.pdf`, `${A}/sub/../x.pdf`, './x', '../x', `${A}/..`, `${A}/x/.`]) {
        expect((await subir(U.membroA, nome)).codigo, nome).toBe('42501');
      }
    });

    it('recusa nome sem pasta, prefixo parecido e organização de outro', async () => {
      for (const nome of ['x.pdf', `${A}x/y.pdf`, `${A.slice(0, -1)}/y.pdf`, `${B}/x.pdf`]) {
        expect((await subir(U.membroA, nome)).codigo, nome).toBe('42501');
      }
    });

    it('aceita nomes com pontos que não são segmento ("..x", "a..b", "x.pdf")', async () => {
      for (const nome of [`${A}/..x/y.pdf`, `${A}/a..b.pdf`, `${A}/.oculto`]) {
        expect(await subir(U.membroA, nome), nome).toEqual({ linhas: 1 });
      }
    });
  });
});
