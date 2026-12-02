import { formatarMoeda } from '../../lib/format';
import { rotuloMes, rotuloMesCurto, rotuloMesExtenso, type EvolucaoMes } from '../../lib/dashboard';

interface GraficoEvolucaoProps {
  dados: EvolucaoMes[];
}

export function GraficoEvolucao({ dados }: GraficoEvolucaoProps) {
  const maximo = Math.max(0, ...dados.flatMap((d) => [Number(d.entradas), Number(d.saidas)]));
  const altura = (valor: string) => {
    const n = Number(valor);
    if (maximo <= 0 || n <= 0) return '0%';
    return `${Math.max(1, (n / maximo) * 100)}%`;
  };

  return (
    <div className="db-evolucao">
      <div className="db-evolucao__grafico" role="group" aria-label="Entradas e saídas por mês">
        {dados.map((d) => {
          const resultado = Number(d.entradas) - Number(d.saidas);
          return (
            <div
              key={d.mes}
              className="db-evolucao__mes"
              role="img"
              tabIndex={0}
              aria-label={`${rotuloMesExtenso(d.mes)}: entradas ${formatarMoeda(d.entradas)}, saídas ${formatarMoeda(d.saidas)}`}
            >
              <div className="db-evolucao__barras" aria-hidden="true">
                <span className="db-evolucao__barra db-evolucao__barra--entrada" style={{ height: altura(d.entradas) }} />
                <span className="db-evolucao__barra db-evolucao__barra--saida" style={{ height: altura(d.saidas) }} />
              </div>
              <span className="db-evolucao__rotulo" aria-hidden="true">
                {rotuloMesCurto(d.mes)}
              </span>
              <div className="db-tooltip" aria-hidden="true">
                <strong className="db-tooltip__titulo">{rotuloMes(d.mes)}</strong>
                <span className="db-tooltip__linha">
                  <i className="db-legenda__cor db-legenda__cor--entrada" />
                  Entradas <strong>{formatarMoeda(d.entradas)}</strong>
                </span>
                <span className="db-tooltip__linha">
                  <i className="db-legenda__cor db-legenda__cor--saida" />
                  Saídas <strong>{formatarMoeda(d.saidas)}</strong>
                </span>
                <span className="db-tooltip__linha db-tooltip__linha--total">
                  Resultado <strong>{formatarMoeda(resultado)}</strong>
                </span>
              </div>
            </div>
          );
        })}
      </div>
      {maximo === 0 && <p className="db-evolucao__vazio">Sem movimentações nestes 6 meses.</p>}
    </div>
  );
}

export function LegendaEvolucao() {
  return (
    <ul className="db-legenda" aria-label="Legenda">
      <li>
        <i className="db-legenda__cor db-legenda__cor--entrada" aria-hidden="true" />
        Entradas
      </li>
      <li>
        <i className="db-legenda__cor db-legenda__cor--saida" aria-hidden="true" />
        Saídas
      </li>
    </ul>
  );
}
