import { formatarMoeda } from '../../lib/format';
import { formatarPercentual, type CategoriaResumo } from '../../lib/dashboard';

interface BarrasCategoriasProps {
  itens: CategoriaResumo[];
  referencia: string;
}

export function BarrasCategorias({ itens, referencia }: BarrasCategoriasProps) {
  const maximo = Math.max(0, ...itens.map((c) => Number(c.valor)));

  return (
    <ul className="db-categorias">
      {itens.map((c) => {
        const largura = maximo > 0 ? `${Math.max(1, (Number(c.valor) / maximo) * 100)}%` : '0%';
        const percentual = `${formatarPercentual(c.percentual)} ${referencia}`;
        return (
          <li
            key={c.categoriaId ?? 'outras'}
            className="db-categoria"
            title={`${c.nome}: ${formatarMoeda(c.valor)} (${percentual}, ${c.quantidade} ${c.quantidade === 1 ? 'lançamento' : 'lançamentos'})`}
          >
            <div className="db-categoria__linha">
              <span className="db-categoria__nome">{c.nome}</span>
              <strong className="db-categoria__valor">{formatarMoeda(c.valor)}</strong>
            </div>
            <span className="sr-only">{percentual}</span>
            <div className="db-categoria__trilho" aria-hidden="true">
              <span className="db-categoria__barra" style={{ width: largura }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
