import { cookies } from 'next/headers';
import { ConfiguracaoAusente, listarPedidos } from '@/domains/pedidos/dal';
import { formatarReais } from '@/lib/dinheiro';

/** Lista os pedidos da organização de quem está logado (o token da sessão vem no cookie `token-de-acesso`). */
export async function ListaPedidos() {
  const token = (await cookies()).get('token-de-acesso')?.value;
  let pedidos;
  try {
    pedidos = await listarPedidos(token);
  } catch (erro) {
    if (erro instanceof ConfiguracaoAusente) return <p role="status">Serviço ainda não configurado.</p>;
    return <p role="alert">Não consegui carregar os pedidos agora.</p>;
  }
  if (pedidos.length === 0) return <p role="status">Nenhum pedido para mostrar.</p>;
  return (
    <table>
      <caption>Pedidos da organização</caption>
      <thead>
        <tr>
          <th scope="col">Descrição</th>
          <th scope="col">Valor</th>
          <th scope="col">Situação</th>
        </tr>
      </thead>
      <tbody>
        {pedidos.map((p) => (
          <tr key={p.id}>
            <td>{p.descricao}</td>
            <td>{formatarReais(p.valorCentavos)}</td>
            <td>{p.pagoEm ? 'Pago' : 'Em aberto'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
