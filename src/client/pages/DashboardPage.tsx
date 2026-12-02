import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, Inbox, Plus, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Button, Card } from '../components/ui';
import { GraficoEvolucao, LegendaEvolucao } from '../components/dashboard/GraficoEvolucao';
import { BarrasCategorias } from '../components/dashboard/BarrasCategorias';
import { MetasResumo } from '../components/metas/MetasResumo';
import { useAuth } from '../auth/AuthContext';
import { mensagemDeErro } from '../lib/api';
import { formatarData, formatarMoeda } from '../lib/format';
import { descreverPrazo } from '../lib/accounts';
import {
  dashboardApi,
  formatarPercentual,
  isMes,
  plural,
  rotuloMes,
  ultimosMeses,
  useAtualizacaoAutomatica,
  type Dashboard,
  type ResumoAberto,
} from '../lib/dashboard';
import './transacoes.css';
import './dashboard.css';

const INTERVALO_ATUALIZACAO_MS = 60_000;

function horaDe(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function Kpi({ rotulo, valor, classeValor, nota, classeNota, dica }: {
  rotulo: string;
  valor: string;
  classeValor?: string;
  nota: string;
  classeNota?: string;
  dica?: string;
}) {
  return (
    <article className="db-kpi" title={dica}>
      <h2 className="db-kpi__rotulo">{rotulo}</h2>
      <p className={['db-kpi__valor', classeValor].filter(Boolean).join(' ')}>{valor}</p>
      <p className={['db-kpi__nota', classeNota].filter(Boolean).join(' ')}>{nota}</p>
    </article>
  );
}

function Indicadores({ d, mesCorrente }: { d: Dashboard; mesCorrente: boolean }) {
  const variacao = d.saldo.variacaoPercentual;
  const resultado = Number(d.resultado.valor);
  const margem = d.resultado.margemPercentual;

  return (
    <section className="db-kpis" aria-label={`Indicadores de ${rotuloMes(d.mes)}`}>
      <Kpi
        rotulo={mesCorrente ? 'Saldo atual' : `Saldo em ${formatarData(d.saldo.dataReferencia)}`}
        valor={formatarMoeda(d.saldo.atual)}
        classeValor={Number(d.saldo.atual) < 0 ? 'text-expense' : undefined}
        nota={variacao === null ? 'Sem saldo no mês anterior para comparar' : `${formatarPercentual(variacao, true)} vs. mês anterior`}
        classeNota={variacao === null ? 'text-muted' : variacao < 0 ? 'text-expense' : 'text-income'}
        dica={`Saldo acumulado de todas as transações até ${formatarData(d.saldo.dataReferencia)}. Fim do mês anterior: ${formatarMoeda(d.saldo.mesAnterior)}.`}
      />
      <Kpi
        rotulo="Total de receitas"
        valor={formatarMoeda(d.receitas.valor)}
        classeValor="text-income"
        nota={plural(d.receitas.quantidade, 'lançamento', 'lançamentos')}
        classeNota="text-muted"
      />
      <Kpi
        rotulo="Total de despesas"
        valor={formatarMoeda(d.despesas.valor)}
        classeValor="text-expense"
        nota={plural(d.despesas.quantidade, 'lançamento', 'lançamentos')}
        classeNota="text-muted"
      />
      <Kpi
        rotulo="Lucro / Prejuízo"
        valor={formatarMoeda(d.resultado.valor)}
        classeValor={resultado < 0 ? 'text-expense' : undefined}
        nota={margem === null ? 'Margem de lucro: sem receitas no mês' : `Margem de lucro: ${formatarPercentual(margem)}`}
        classeNota={margem === null ? 'text-muted' : margem < 0 ? 'text-expense' : 'text-income'}
        dica="Lucro = receitas − despesas do mês. Margem = lucro ÷ receitas."
      />
    </section>
  );
}

function CardContas({ tipo, resumo, podeGerenciar }: { tipo: 'RECEBER' | 'PAGAR'; resumo: ResumoAberto; podeGerenciar: boolean }) {
  const receber = tipo === 'RECEBER';
  const titulo = receber ? 'Contas a receber' : 'Contas a pagar';
  const { emAberto, vencidas, aVencer7Dias, proxima } = resumo;
  const proximaEmBreve = proxima && proxima.diasParaVencer <= 7 ? proxima : null;

  const partesTexto = [
    receber ? plural(emAberto.quantidade, 'título em aberto', 'títulos em aberto') : plural(emAberto.quantidade, 'conta em aberto', 'contas em aberto'),
    `${aVencer7Dias.quantidade} ${aVencer7Dias.quantidade === 1 ? 'vence' : 'vencem'} nos próximos 7 dias`,
  ];

  const partesAlerta = [
    vencidas.quantidade > 0 &&
      `${plural(vencidas.quantidade, receber ? 'título vencido' : 'conta vencida', receber ? 'títulos vencidos' : 'contas vencidas')} (${formatarMoeda(vencidas.valor)})`,
    proximaEmBreve && `${proximaEmBreve.descricao} ${descreverPrazo(proximaEmBreve.diasParaVencer).toLowerCase()}`,
  ].filter((p): p is string => Boolean(p));

  return (
    <Card as="article" className="db-contas">
      <header className="db-contas__topo">
        <h2 className="card__title">{titulo}</h2>
        <strong className={['db-contas__valor', receber ? 'text-income' : 'text-expense'].join(' ')}>{formatarMoeda(emAberto.valor)}</strong>
      </header>

      {emAberto.quantidade === 0 ? (
        <p className="text-muted">{receber ? 'Nenhum título em aberto.' : 'Nenhuma conta em aberto.'}</p>
      ) : (
        <>
          {(receber || partesAlerta.length === 0) && <p className="db-contas__texto">{partesTexto.join(' · ')}</p>}
          {partesAlerta.length > 0 && (
            <p className="db-contas__alerta" role={receber ? undefined : 'note'}>
              <AlertCircle size={20} aria-hidden="true" />
              <span>{partesAlerta.join(' · ')}</span>
            </p>
          )}
        </>
      )}

      {podeGerenciar && (
        <Link className="db-link" to={`/contas?tipo=${tipo}&status=ABERTO`}>
          {receber ? 'Ver contas a receber' : 'Ver contas a pagar'}
        </Link>
      )}
    </Card>
  );
}

function Esqueleto() {
  return (
    <div className="page-stack" role="status" aria-label="Carregando o dashboard">
      <div className="db-kpis">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="db-kpi">
            <span className="db-skeleton db-skeleton--rotulo" />
            <span className="db-skeleton db-skeleton--valor" />
            <span className="db-skeleton db-skeleton--nota" />
          </div>
        ))}
      </div>
      <div className="db-grade">
        <Card>
          <span className="db-skeleton db-skeleton--titulo" />
          <span className="db-skeleton db-skeleton--grafico" />
        </Card>
        <Card>
          <span className="db-skeleton db-skeleton--titulo" />
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} className="db-skeleton db-skeleton--linha" />
          ))}
        </Card>
      </div>
      <div className="db-grade">
        {[0, 1].map((i) => (
          <Card key={i}>
            <span className="db-skeleton db-skeleton--titulo" />
            <span className="db-skeleton db-skeleton--nota" />
          </Card>
        ))}
      </div>
      <span className="sr-only">Carregando…</span>
    </div>
  );
}

export function DashboardPage() {
  const { hasPermission } = useAuth();
  const [params, setParams] = useSearchParams();
  const periodoId = useId();

  const meses = useMemo(() => ultimosMeses(12), []);
  const mesParam = params.get('mes');
  const mes = isMes(mesParam) ? mesParam : meses[0];
  const opcoesMes = meses.includes(mes) ? meses : [...meses, mes];

  const [dados, setDados] = useState<Dashboard | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const controllerRef = useRef<AbortController | null>(null);

  const carregar = useCallback(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setCarregando(true);
    dashboardApi
      .obter(mes, controller.signal)
      .then((res) => {
        setDados(res);
        setErro(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar o dashboard.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
  }, [mes]);

  useEffect(() => {
    carregar();
    return () => controllerRef.current?.abort();
  }, [carregar]);

  useAtualizacaoAutomatica(carregar, INTERVALO_ATUALIZACAO_MS);

  function trocarMes(novo: string) {
    const p = new URLSearchParams(params);
    if (novo === meses[0]) p.delete('mes');
    else p.set('mes', novo);
    setParams(p, { replace: true });
  }

  // Ao trocar de mês, mostra o esqueleto até chegar a resposta.
  const atual = dados && dados.mes === mes ? dados : null;
  const mesCorrente = mes === meses[0];
  const semMovimento = !!atual && atual.receitas.quantidade + atual.despesas.quantidade === 0;
  const podeGerenciarContas = hasPermission('contas:gerenciar');

  const seletor = (
    <div className="db-periodo">
      <label htmlFor={periodoId} className="db-periodo__rotulo">
        Período
      </label>
      <select id={periodoId} className="field__control db-periodo__select" value={mes} onChange={(e) => trocarMes(e.target.value)}>
        {opcoesMes.map((m) => (
          <option key={m} value={m}>
            {rotuloMes(m)}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Visão geral do período · atualizado em tempo real" actions={seletor} />

      {!atual && erro ? (
        <Card>
          <div className="tx-estado">
            <Alert variant="danger" title="Não foi possível carregar o dashboard">
              {erro}
            </Alert>
            <Button variant="secondary" onClick={carregar} disabled={carregando}>
              <RefreshCw size={18} aria-hidden="true" />
              Tentar novamente
            </Button>
          </div>
        </Card>
      ) : !atual ? (
        <Esqueleto />
      ) : (
        <div className="page-stack" aria-busy={carregando}>
          {erro && (
            <Alert variant="warning">
              Não foi possível atualizar agora ({erro}). Mostrando os dados de {horaDe(atual.atualizadoEm)}.
            </Alert>
          )}

          {semMovimento && (
            <div className="db-vazio">
              <Inbox size={28} aria-hidden="true" className="tx-estado__icone" />
              <p>
                Nenhuma transação registrada em {rotuloMes(mes)}.
                {hasPermission('transacoes:registrar') && ' Registre receitas e despesas para ver os indicadores.'}
              </p>
              {hasPermission('transacoes:registrar') && (
                <Link to="/transacoes/nova" className="btn btn--outline btn--sm">
                  <Plus size={18} aria-hidden="true" />
                  Nova transação
                </Link>
              )}
            </div>
          )}

          <Indicadores d={atual} mesCorrente={mesCorrente} />

          <div className="db-grade">
            <Card className="db-card-grafico">
              <header className="card__header">
                <h2 className="card__title">Evolução do fluxo de caixa</h2>
                <LegendaEvolucao />
              </header>
              <GraficoEvolucao dados={atual.evolucao} />
              <Link
                className="db-link icon-link"
                to={`/fluxo-caixa?de=${atual.evolucao[0]?.mes ?? atual.mes}-01&ate=${atual.periodo.ate}&agrupar=mes`}
              >
                Ver fluxo de caixa e projeção
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </Card>

            <Card title="Despesas por categoria" className="db-card-categorias">
              {atual.despesasPorCategoria.length === 0 ? (
                <p className="text-muted">Nenhuma despesa registrada em {rotuloMes(mes)}.</p>
              ) : (
                <BarrasCategorias itens={atual.despesasPorCategoria} referencia="das despesas" />
              )}
            </Card>
          </div>

          <div className="db-grade">
            <CardContas tipo="RECEBER" resumo={atual.contas.receber} podeGerenciar={podeGerenciarContas} />
            <CardContas tipo="PAGAR" resumo={atual.contas.pagar} podeGerenciar={podeGerenciarContas} />
          </div>

          {hasPermission('metas:visualizar') && (
            <MetasResumo versao={atual.atualizadoEm} podeGerenciar={hasPermission('metas:gerenciar')} />
          )}

          <footer className="db-rodape">
            <p className="text-muted" aria-live="polite">
              {carregando ? 'Atualizando…' : `Atualizado às ${horaDe(atual.atualizadoEm)}`} · recarrega a cada minuto e ao voltar para esta aba.
              {' '}Contas a pagar e a receber mostram a situação de hoje ({formatarData(atual.hoje)}).
            </p>
            <Button variant="secondary" size="sm" onClick={carregar} disabled={carregando}>
              <RefreshCw size={16} aria-hidden="true" />
              Atualizar agora
            </Button>
          </footer>
        </div>
      )}
    </>
  );
}
