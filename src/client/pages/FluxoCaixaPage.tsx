import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Inbox, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Button, Card, Input, Select } from '../components/ui';
import { GraficoSaldo, type PontoSaldo } from '../components/dashboard/GraficoSaldo';
import { errosPorCampo, mensagemDeErro } from '../lib/api';
import { formatarData, formatarMoeda } from '../lib/format';
import { intervaloDoPreset, PERIODO_OPCOES, type PeriodoPreset } from '../lib/periodo';
import {
  AGRUPAMENTO_OPCOES,
  dashboardApi,
  plural,
  rotuloMes,
  useAtualizacaoAutomatica,
  type Agrupamento,
  type FluxoCaixa,
  type IntervaloFluxo,
} from '../lib/dashboard';
import './transacoes.css';
import './dashboard.css';

// Mesmo limite do backend (dashboard.schemas.ts).
const MAX_DIAS = 366;
const INTERVALO_ATUALIZACAO_MS = 60_000;
const MS_DIA = 86_400_000;

const OPCOES_PERIODO = PERIODO_OPCOES.filter((o) => o.value !== 'todos');

function isAgrupamento(v: string | null): v is Agrupamento {
  return v === 'dia' || v === 'semana' || v === 'mes';
}

function isDataIso(v: string | null): v is string {
  return !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / MS_DIA) + 1;
}

function diaMes(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

function ultimoDiaDoMes(iso: string): string {
  const ano = Number(iso.slice(0, 4));
  const mes = Number(iso.slice(5, 7));
  const dia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${iso.slice(0, 7)}-${String(dia).padStart(2, '0')}`;
}

function rotuloIntervalo(i: IntervaloFluxo, agrupar: Agrupamento): string {
  if (agrupar === 'dia' || i.inicio === i.fim) return formatarData(i.inicio);
  if (agrupar === 'mes' && i.inicio.endsWith('-01') && i.fim === ultimoDiaDoMes(i.inicio)) return rotuloMes(i.inicio.slice(0, 7));
  return `${diaMes(i.inicio)} a ${formatarData(i.fim)}`;
}

function rotuloEixo(i: IntervaloFluxo, agrupar: Agrupamento): string {
  if (agrupar === 'mes') return `${rotuloMes(i.inicio.slice(0, 7)).slice(0, 3)}/${i.inicio.slice(2, 4)}`;
  return diaMes(i.inicio);
}

function presetDe(de: string, ate: string): PeriodoPreset {
  const achado = OPCOES_PERIODO.find((o) => {
    const intervalo = intervaloDoPreset(o.value);
    return intervalo.de === de && intervalo.ate === ate;
  });
  return achado?.value ?? 'personalizado';
}

interface Rascunho {
  periodo: PeriodoPreset;
  de: string;
  ate: string;
  agrupar: Agrupamento;
}

export function FluxoCaixaPage() {
  const [params, setParams] = useSearchParams();

  const padrao = useMemo(() => intervaloDoPreset('mes-atual'), []);
  const de = isDataIso(params.get('de')) ? params.get('de')! : padrao.de!;
  const ate = isDataIso(params.get('ate')) ? params.get('ate')! : padrao.ate!;
  const agruparParam = params.get('agrupar');
  const agrupar: Agrupamento = isAgrupamento(agruparParam) ? agruparParam : 'dia';

  const [rascunho, setRascunho] = useState<Rascunho>(() => ({ periodo: presetDe(de, ate), de, ate, agrupar }));
  const [erroFiltro, setErroFiltro] = useState<string | null>(null);

  useEffect(() => {
    setRascunho({ periodo: presetDe(de, ate), de, ate, agrupar });
  }, [de, ate, agrupar]);

  const [dados, setDados] = useState<FluxoCaixa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const controllerRef = useRef<AbortController | null>(null);

  const carregar = useCallback(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setCarregando(true);
    dashboardApi
      .fluxoCaixa({ de, ate, agrupar }, controller.signal)
      .then((res) => {
        setDados(res);
        setErro(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const campos = errosPorCampo(err);
        setErro(campos.ate ?? campos.de ?? campos.agrupar ?? mensagemDeErro(err, 'Não foi possível carregar o fluxo de caixa.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
  }, [de, ate, agrupar]);

  useEffect(() => {
    carregar();
    return () => controllerRef.current?.abort();
  }, [carregar]);

  useAtualizacaoAutomatica(carregar, INTERVALO_ATUALIZACAO_MS);

  function mudarPeriodo(periodo: PeriodoPreset) {
    const intervalo = intervaloDoPreset(periodo);
    setRascunho((r) => ({ ...r, periodo, de: intervalo.de ?? r.de, ate: intervalo.ate ?? r.ate }));
  }

  function aplicar(e: FormEvent) {
    e.preventDefault();
    if (!isDataIso(rascunho.de) || !isDataIso(rascunho.ate)) {
      setErroFiltro('Informe as datas inicial e final.');
      return;
    }
    if (rascunho.de > rascunho.ate) {
      setErroFiltro('A data inicial deve ser anterior ou igual à data final.');
      return;
    }
    if (diasEntre(rascunho.de, rascunho.ate) > MAX_DIAS) {
      setErroFiltro(`O período pode ter no máximo ${MAX_DIAS} dias.`);
      return;
    }
    setErroFiltro(null);
    setParams(new URLSearchParams({ de: rascunho.de, ate: rascunho.ate, agrupar: rascunho.agrupar }), { replace: true });
  }

  const atual = dados && dados.de === de && dados.ate === ate && dados.agrupar === agrupar ? dados : null;

  const pontos: PontoSaldo[] = useMemo(
    () =>
      (atual?.intervalos ?? []).map((i) => ({
        rotulo: rotuloEixo(i, atual!.agrupar),
        titulo: rotuloIntervalo(i, atual!.agrupar),
        valor: Number(i.saldoFinal),
        detalhes: [`Entradas ${formatarMoeda(i.entradas)}`, `Saídas ${formatarMoeda(i.saidas)}`],
      })),
    [atual],
  );

  const pontosProjecao: PontoSaldo[] = useMemo(
    () =>
      (atual?.projecao.serie ?? []).map((p) => ({
        rotulo: diaMes(p.data),
        titulo: formatarData(p.data),
        valor: Number(p.saldo),
        detalhes: [
          ...(Number(p.entradas) > 0 ? [`A receber ${formatarMoeda(p.entradas)}`] : []),
          ...(Number(p.saidas) > 0 ? [`A pagar ${formatarMoeda(p.saidas)}`] : []),
        ],
      })),
    [atual],
  );

  const back = (
    <Link to="/" className="icon-link">
      <ArrowLeft size={16} aria-hidden="true" />
      Voltar para o Dashboard
    </Link>
  );

  const semMovimento = !!atual && Number(atual.totais.entradas) === 0 && Number(atual.totais.saidas) === 0;
  const primeiroNegativo = atual?.projecao.serie.find((p) => Number(p.saldo) < 0);

  return (
    <>
      <PageHeader title="Fluxo de caixa" subtitle="Saldo por período e projeção dos próximos 30 dias" back={back} />

      <div className="page-stack">
        <Card className="tx-filtros">
          <form className="tx-filtros__form" onSubmit={aplicar} aria-label="Filtrar fluxo de caixa" noValidate>
            <Select
              label="Período"
              options={OPCOES_PERIODO}
              value={rascunho.periodo}
              onChange={(e) => mudarPeriodo(e.target.value as PeriodoPreset)}
            />
            <Input
              label="De"
              type="date"
              value={rascunho.de}
              max={rascunho.ate || undefined}
              onChange={(e) => setRascunho((r) => ({ ...r, periodo: 'personalizado', de: e.target.value }))}
            />
            <Input
              label="Até"
              type="date"
              value={rascunho.ate}
              min={rascunho.de || undefined}
              onChange={(e) => setRascunho((r) => ({ ...r, periodo: 'personalizado', ate: e.target.value }))}
            />
            <Select
              label="Agrupar"
              options={AGRUPAMENTO_OPCOES}
              value={rascunho.agrupar}
              onChange={(e) => setRascunho((r) => ({ ...r, agrupar: e.target.value as Agrupamento }))}
            />
            <Button type="submit" variant="outline" className="tx-filtros__submit">
              Aplicar
            </Button>
          </form>
          {erroFiltro && (
            <p className="field__error tx-filtros__erro" role="alert">
              {erroFiltro}
            </p>
          )}
        </Card>

        {!atual && erro ? (
          <Card>
            <div className="tx-estado">
              <Alert variant="danger" title="Não foi possível carregar o fluxo de caixa">
                {erro}
              </Alert>
              <Button variant="secondary" onClick={carregar} disabled={carregando}>
                <RefreshCw size={18} aria-hidden="true" />
                Tentar novamente
              </Button>
            </div>
          </Card>
        ) : !atual ? (
          <Card>
            <div className="tx-estado" role="status">
              <span className="full-status__spinner" aria-hidden="true" />
              Carregando fluxo de caixa…
            </div>
          </Card>
        ) : (
          <>
            {erro && <Alert variant="warning">Não foi possível atualizar agora ({erro}).</Alert>}

            <section className="db-kpis" aria-label={`Resumo de ${formatarData(atual.de)} a ${formatarData(atual.ate)}`} aria-busy={carregando}>
              <article className="db-kpi">
                <h2 className="db-kpi__rotulo">Saldo inicial</h2>
                <p className={['db-kpi__valor', Number(atual.saldoInicial) < 0 && 'text-expense'].filter(Boolean).join(' ')}>
                  {formatarMoeda(atual.saldoInicial)}
                </p>
                <p className="db-kpi__nota text-muted">Antes de {formatarData(atual.de)}</p>
              </article>
              <article className="db-kpi">
                <h2 className="db-kpi__rotulo">Entradas</h2>
                <p className="db-kpi__valor text-income">{formatarMoeda(atual.totais.entradas)}</p>
                <p className="db-kpi__nota text-muted">No período</p>
              </article>
              <article className="db-kpi">
                <h2 className="db-kpi__rotulo">Saídas</h2>
                <p className="db-kpi__valor text-expense">{formatarMoeda(atual.totais.saidas)}</p>
                <p className="db-kpi__nota text-muted">No período</p>
              </article>
              <article className="db-kpi">
                <h2 className="db-kpi__rotulo">Saldo final</h2>
                <p className={['db-kpi__valor', Number(atual.totais.saldoFinal) < 0 && 'text-expense'].filter(Boolean).join(' ')}>
                  {formatarMoeda(atual.totais.saldoFinal)}
                </p>
                <p className={['db-kpi__nota', Number(atual.totais.resultado) < 0 ? 'text-expense' : 'text-income'].join(' ')}>
                  Resultado: {formatarMoeda(atual.totais.resultado)}
                </p>
              </article>
            </section>

            <Card title="Saldo por período">
              {semMovimento && (
                <p className="db-vazio db-vazio--inline">
                  <Inbox size={20} aria-hidden="true" />
                  Nenhuma movimentação entre {formatarData(atual.de)} e {formatarData(atual.ate)}; o saldo se mantém.
                </p>
              )}
              <GraficoSaldo pontos={pontos} descricao={`Saldo ao fim de cada intervalo, de ${formatarData(atual.de)} a ${formatarData(atual.ate)}`} />

              <div className="db-tabela-wrap">
                <table className="db-tabela">
                  <caption className="sr-only">
                    Fluxo de caixa de {formatarData(atual.de)} a {formatarData(atual.ate)},{' '}
                    {AGRUPAMENTO_OPCOES.find((o) => o.value === atual.agrupar)?.label.toLowerCase()}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Período</th>
                      <th scope="col" className="tx-num">
                        Saldo inicial
                      </th>
                      <th scope="col" className="tx-num">
                        Entradas
                      </th>
                      <th scope="col" className="tx-num">
                        Saídas
                      </th>
                      <th scope="col" className="tx-num">
                        Resultado
                      </th>
                      <th scope="col" className="tx-num">
                        Saldo final
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {atual.intervalos.map((i) => (
                      <tr key={i.inicio}>
                        <th scope="row">{rotuloIntervalo(i, atual.agrupar)}</th>
                        <td className="tx-num">{formatarMoeda(i.saldoInicial)}</td>
                        <td className="tx-num text-income">{formatarMoeda(i.entradas)}</td>
                        <td className="tx-num text-expense">{formatarMoeda(i.saidas)}</td>
                        <td className={['tx-num', Number(i.resultado) < 0 && 'text-expense'].filter(Boolean).join(' ')}>
                          {formatarMoeda(i.resultado)}
                        </td>
                        <td className="tx-num db-tabela__forte">{formatarMoeda(i.saldoFinal)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">Total</th>
                      <td className="tx-num">{formatarMoeda(atual.saldoInicial)}</td>
                      <td className="tx-num text-income">{formatarMoeda(atual.totais.entradas)}</td>
                      <td className="tx-num text-expense">{formatarMoeda(atual.totais.saidas)}</td>
                      <td className={['tx-num', Number(atual.totais.resultado) < 0 && 'text-expense'].filter(Boolean).join(' ')}>
                        {formatarMoeda(atual.totais.resultado)}
                      </td>
                      <td className="tx-num">{formatarMoeda(atual.totais.saldoFinal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Card>

            <Card title={`Projeção dos próximos ${atual.projecao.dias} dias`}>
              <dl className="db-projecao">
                <div>
                  <dt>Saldo atual ({formatarData(atual.projecao.de)})</dt>
                  <dd>{formatarMoeda(atual.projecao.saldoAtual)}</dd>
                </div>
                <div>
                  <dt>
                    + A receber · {plural(atual.projecao.aReceber.quantidade, 'conta', 'contas')}
                    {atual.projecao.vencidas.receber.quantidade > 0 && `, ${atual.projecao.vencidas.receber.quantidade} vencida(s)`}
                  </dt>
                  <dd className="text-income">{formatarMoeda(atual.projecao.aReceber.valor)}</dd>
                </div>
                <div>
                  <dt>
                    − A pagar · {plural(atual.projecao.aPagar.quantidade, 'conta', 'contas')}
                    {atual.projecao.vencidas.pagar.quantidade > 0 && `, ${atual.projecao.vencidas.pagar.quantidade} vencida(s)`}
                  </dt>
                  <dd className="text-expense">{formatarMoeda(atual.projecao.aPagar.valor)}</dd>
                </div>
                <div className="db-projecao__total">
                  <dt>= Saldo projetado em {formatarData(atual.projecao.ate)}</dt>
                  <dd className={Number(atual.projecao.saldoProjetado) < 0 ? 'text-expense' : undefined}>
                    {formatarMoeda(atual.projecao.saldoProjetado)}
                  </dd>
                </div>
              </dl>

              {primeiroNegativo && (
                <p className="db-contas__alerta">
                  <AlertCircle size={20} aria-hidden="true" />
                  <span>O saldo projetado fica negativo em {formatarData(primeiroNegativo.data)}.</span>
                </p>
              )}

              <GraficoSaldo
                pontos={pontosProjecao}
                altura={200}
                descricao={`Saldo projetado por dia, de ${formatarData(atual.projecao.de)} a ${formatarData(atual.projecao.ate)}`}
              />
              <p className="db-nota text-muted">
                Projeção simples: saldo de hoje somado às contas a receber e subtraído das contas a pagar em aberto com vencimento
                até {formatarData(atual.projecao.ate)}. Contas já vencidas entram no primeiro dia. Transações com data futura não são consideradas.
              </p>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
