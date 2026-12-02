import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Card } from '../ui';
import { BadgeSituacao, BarraProgresso } from './MetaProgresso';
import { mensagemDeErro } from '../../lib/api';
import { PRIORIDADE_SITUACAO, descreverAlvo, descreverPercentual, formatarValorMeta, goalsApi, type Meta } from '../../lib/goals';

const LIMITE = 3;

export function MetasResumo({ versao, podeGerenciar }: { versao: string; podeGerenciar: boolean }) {
  const [metas, setMetas] = useState<Meta[] | null>(null);
  const [total, setTotal] = useState(0);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    goalsApi
      .listar({ fase: 'ANDAMENTO' }, controller.signal)
      .then((res) => {
        const ordenadas = [...res.itens].sort(
          (a, b) => PRIORIDADE_SITUACAO[a.progresso.situacao] - PRIORIDADE_SITUACAO[b.progresso.situacao] || a.periodo.ate.localeCompare(b.periodo.ate),
        );
        setMetas(ordenadas.slice(0, LIMITE));
        setTotal(res.total);
        setErro(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar as metas.'));
      });
    return () => controller.abort();
  }, [versao]);

  return (
    <Card title="Metas em andamento" className="db-card-metas">
      {metas === null ? (
        erro ? (
          <p className="text-muted">{erro}</p>
        ) : (
          <p className="text-muted" role="status">
            Carregando metas…
          </p>
        )
      ) : metas.length === 0 ? (
        <p className="text-muted">Nenhuma meta com período em andamento.</p>
      ) : (
        <ul className="mt-resumo">
          {metas.map((m) => (
            <li key={m.id} className="mt-resumo__item">
              <div className="mt-resumo__linha">
                <span className="mt-resumo__titulo">
                  {m.titulo} <span className="text-muted">· {m.periodo.rotulo}</span>
                </span>
                <BadgeSituacao situacao={m.progresso.situacao} />
              </div>
              <BarraProgresso progresso={m.progresso} rotulo={`Progresso da meta ${m.titulo}`} compacta />
              <p className="mt-resumo__valores">
                {formatarValorMeta(m.progresso.realizado, m.unidade)} · {descreverAlvo(m)}
                {descreverPercentual(m.progresso) && ` · ${descreverPercentual(m.progresso)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Link className="db-link icon-link" to="/metas">
        {metas && total > LIMITE ? `Ver todas as ${total} metas` : podeGerenciar && metas?.length === 0 ? 'Definir metas' : 'Ver metas'}
        <ArrowRight size={16} aria-hidden="true" />
      </Link>
    </Card>
  );
}
