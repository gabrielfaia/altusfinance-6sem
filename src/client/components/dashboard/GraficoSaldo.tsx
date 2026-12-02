import { useId, useRef, useState, type MouseEvent } from 'react';
import { formatarMoeda } from '../../lib/format';

export interface PontoSaldo {
  rotulo: string;
  titulo: string;
  valor: number;
  detalhes?: string[];
}

interface GraficoSaldoProps {
  pontos: PontoSaldo[];
  descricao: string;
  altura?: number;
}

const LARGURA = 720;
const MARGEM = { topo: 16, direita: 16, base: 32, esquerda: 76 };
const MAX_ROTULOS_X = 8;
const MAX_PONTOS_VISIVEIS = 62;

const moedaCompacta = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function GraficoSaldo({ pontos, descricao, altura = 240 }: GraficoSaldoProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [ativo, setAtivo] = useState<number | null>(null);
  const tituloId = useId();

  if (pontos.length === 0) return null;

  const valores = pontos.map((p) => p.valor);
  const minimo = Math.min(...valores);
  const maximo = Math.max(...valores);
  let baixo = Math.min(0, minimo);
  let alto = Math.max(0, maximo);
  if (alto === baixo) {
    alto += 1;
    baixo -= 1;
  }
  const folga = (alto - baixo) * 0.08;
  alto += folga;
  if (baixo < 0) baixo -= folga;

  const larguraUtil = LARGURA - MARGEM.esquerda - MARGEM.direita;
  const alturaUtil = altura - MARGEM.topo - MARGEM.base;
  const x = (i: number) => MARGEM.esquerda + (pontos.length === 1 ? larguraUtil / 2 : (i * larguraUtil) / (pontos.length - 1));
  const y = (v: number) => MARGEM.topo + ((alto - v) / (alto - baixo)) * alturaUtil;

  const linha = pontos.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.valor).toFixed(1)}`).join(' ');
  const zeroY = y(0);
  const area = `${linha} L${x(pontos.length - 1).toFixed(1)},${zeroY.toFixed(1)} L${x(0).toFixed(1)},${zeroY.toFixed(1)} Z`;

  const marcasY = [alto - folga, (alto - folga + baixo) / 2, baixo].filter((v, i, arr) => arr.indexOf(v) === i);
  const passoX = Math.max(1, Math.ceil(pontos.length / MAX_ROTULOS_X));
  const indicesX = pontos.map((_, i) => i).filter((i) => i % passoX === 0 || i === pontos.length - 1);
  // Evita o último rótulo colado no penúltimo.
  if (indicesX.length > 1 && indicesX[indicesX.length - 1]! - indicesX[indicesX.length - 2]! < passoX / 2) {
    indicesX.splice(indicesX.length - 2, 1);
  }

  const primeiro = pontos[0]!;
  const ultimo = pontos[pontos.length - 1]!;
  const resumo =
    `${descricao}. De ${formatarMoeda(primeiro.valor)} (${primeiro.titulo}) a ${formatarMoeda(ultimo.valor)} (${ultimo.titulo}); ` +
    `mínimo ${formatarMoeda(minimo)}, máximo ${formatarMoeda(maximo)}.`;

  function aoMover(e: MouseEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;
    const ret = svg.getBoundingClientRect();
    if (ret.width === 0) return;
    const xv = ((e.clientX - ret.left) / ret.width) * LARGURA;
    const passo = pontos.length === 1 ? 1 : larguraUtil / (pontos.length - 1);
    const i = Math.round((xv - MARGEM.esquerda) / passo);
    setAtivo(Math.min(pontos.length - 1, Math.max(0, i)));
  }

  const pontoAtivo = ativo !== null ? pontos[ativo] : undefined;

  return (
    <div className="db-saldo">
      <svg
        ref={svgRef}
        className="db-saldo__svg"
        viewBox={`0 0 ${LARGURA} ${altura}`}
        role="img"
        aria-labelledby={tituloId}
        onMouseMove={aoMover}
        onMouseLeave={() => setAtivo(null)}
      >
        <title id={tituloId}>{resumo}</title>

        {marcasY.map((v) => (
          <g key={v}>
            <line className="db-saldo__grade" x1={MARGEM.esquerda} x2={LARGURA - MARGEM.direita} y1={y(v)} y2={y(v)} />
            <text className="db-saldo__eixo" x={MARGEM.esquerda - 8} y={y(v)} textAnchor="end" dominantBaseline="middle">
              {moedaCompacta.format(v)}
            </text>
          </g>
        ))}
        {baixo < 0 && <line className="db-saldo__zero" x1={MARGEM.esquerda} x2={LARGURA - MARGEM.direita} y1={zeroY} y2={zeroY} />}

        <path className="db-saldo__area" d={area} />
        <path className="db-saldo__linha" d={linha} />

        {pontos.length <= MAX_PONTOS_VISIVEIS &&
          pontos.map((p, i) => (
            <circle
              key={i}
              className={['db-saldo__ponto', p.valor < 0 && 'db-saldo__ponto--negativo'].filter(Boolean).join(' ')}
              cx={x(i)}
              cy={y(p.valor)}
              r={pontos.length > 31 ? 2.5 : 3.5}
            />
          ))}

        {indicesX.map((i) => (
          <text key={i} className="db-saldo__eixo" x={x(i)} y={altura - 8} textAnchor="middle">
            {pontos[i]!.rotulo}
          </text>
        ))}

        {pontoAtivo && ativo !== null && (
          <g aria-hidden="true">
            <line className="db-saldo__cursor" x1={x(ativo)} x2={x(ativo)} y1={MARGEM.topo} y2={altura - MARGEM.base} />
            <circle className="db-saldo__ponto db-saldo__ponto--ativo" cx={x(ativo)} cy={y(pontoAtivo.valor)} r={5} />
          </g>
        )}
      </svg>

      {pontoAtivo && ativo !== null && (
        <div
          className={['db-tooltip', 'db-tooltip--visivel', 'db-saldo__tooltip', x(ativo) > LARGURA * 0.6 && 'db-saldo__tooltip--esquerda']
            .filter(Boolean)
            .join(' ')}
          style={{ left: `${(x(ativo) / LARGURA) * 100}%` }}
          aria-hidden="true"
        >
          <strong className="db-tooltip__titulo">{pontoAtivo.titulo}</strong>
          <span className="db-tooltip__linha">
            Saldo <strong>{formatarMoeda(pontoAtivo.valor)}</strong>
          </span>
          {pontoAtivo.detalhes?.map((d) => (
            <span key={d} className="db-tooltip__linha">
              {d}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
