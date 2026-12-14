import { Suspense } from 'react';
import { ListaPedidos } from './lista-pedidos';

export default function Pagina() {
  return (
    <main>
      <h1>Pedidos</h1>
      <Suspense fallback={<p>Carregando pedidos...</p>}>
        <ListaPedidos />
      </Suspense>
    </main>
  );
}
