import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  Tags,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Badge, Button, Card, ConfirmDialog, Input, Select } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { mensagemDeErro } from '../lib/api';
import { categoriesApi, type Categoria } from '../lib/categories';
import { formatarData, formatarMoeda } from '../lib/format';
import { PERIODO_OPCOES, PERIODO_PADRAO, intervaloDoPreset, isPeriodoPreset, type PeriodoPreset } from '../lib/periodo';
import { transactionsApi, type ListaTransacoes, type Ordem, type OrdenarPor, type Transacao } from '../lib/transactions';
import { FORMA_PAGAMENTO_LABEL, TIPO_LABEL, type FormaPagamento, type TipoMovimentacao } from '../types/domain';
import './transacoes.css';

const POR_PAGINA = 10;
const ORDENACOES: readonly OrdenarPor[] = ['data', 'valor', 'descricao', 'criadoEm'];

export interface TransacoesLocationState {
  aviso?: string;
}

interface FiltrosAplicados {
  periodo: PeriodoPreset;
  de?: string;
  ate?: string;
  tipo?: TipoMovimentacao;
  categoriaId?: number;
  formaPagamento?: FormaPagamento;
  busca?: string;
  pagina: number;
  ordenarPor: OrdenarPor;
  ordem: Ordem;
}

interface Rascunho {
  busca: string;
  periodo: PeriodoPreset;
  de: string;
  ate: string;
  categoriaId: string;
  tipo: '' | TipoMovimentacao;
  formaPagamento: '' | FormaPagamento;
}

function isoOuUndefined(v: string | null): string | undefined {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
}

function lerFiltros(sp: URLSearchParams): FiltrosAplicados {
  const periodoUrl = sp.get('periodo');
  const periodo = isPeriodoPreset(periodoUrl) ? periodoUrl : PERIODO_PADRAO;
  const datas =
    periodo === 'personalizado' ? { de: isoOuUndefined(sp.get('de')), ate: isoOuUndefined(sp.get('ate')) } : intervaloDoPreset(periodo);

  const tipoUrl = sp.get('tipo');
  const formaUrl = sp.get('formaPagamento');
  const categoriaId = Number(sp.get('categoriaId'));
  const ordenarUrl = sp.get('ordenarPor') as OrdenarPor | null;

  return {
    periodo,
    ...datas,
    tipo: tipoUrl === 'RECEITA' || tipoUrl === 'DESPESA' ? tipoUrl : undefined,
    categoriaId: Number.isInteger(categoriaId) && categoriaId > 0 ? categoriaId : undefined,
    formaPagamento: formaUrl && formaUrl in FORMA_PAGAMENTO_LABEL ? (formaUrl as FormaPagamento) : undefined,
    busca: sp.get('busca')?.trim() || undefined,
    pagina: Math.max(1, Math.floor(Number(sp.get('pagina'))) || 1),
    ordenarPor: ordenarUrl && ORDENACOES.includes(ordenarUrl) ? ordenarUrl : 'data',
    ordem: sp.get('ordem') === 'asc' ? 'asc' : 'desc',
  };
}

function rascunhoDe(f: FiltrosAplicados): Rascunho {
  return {
    busca: f.busca ?? '',
    periodo: f.periodo,
    de: f.de ?? '',
    ate: f.ate ?? '',
    categoriaId: f.categoriaId ? String(f.categoriaId) : '',
    tipo: f.tipo ?? '',
    formaPagamento: f.formaPagamento ?? '',
  };
}

function descreverPeriodo(f: FiltrosAplicados): string {
  if (f.de && f.ate) return `${formatarData(f.de)} a ${formatarData(f.ate)}`;
  if (f.de) return `a partir de ${formatarData(f.de)}`;
  if (f.ate) return `até ${formatarData(f.ate)}`;
  return 'todo o período';
}

interface SortHeaderProps {
  campo: OrdenarPor;
  label: string;
  filtros: FiltrosAplicados;
  onSort: (campo: OrdenarPor) => void;
  numerico?: boolean;
}

function SortHeader({ campo, label, filtros, onSort, numerico }: SortHeaderProps) {
  const ativo = filtros.ordenarPor === campo;
  const Icone = !ativo ? ArrowUpDown : filtros.ordem === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      className={numerico ? 'tx-num' : undefined}
      aria-sort={ativo ? (filtros.ordem === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button type="button" className={['th-sort', ativo && 'th-sort--ativo'].filter(Boolean).join(' ')} onClick={() => onSort(campo)}>
        {label}
        <Icone size={14} aria-hidden="true" />
      </button>
    </th>
  );
}

export function TransacoesPage() {
  const { hasPermission } = useAuth();
  const podeRegistrar = hasPermission('transacoes:registrar');
  const podeCategorias = hasPermission('categorias:gerenciar');

  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const filtros = useMemo(() => lerFiltros(searchParams), [searchParams]);

  const [rascunho, setRascunho] = useState<Rascunho>(() => rascunhoDe(filtros));
  const [erroFiltro, setErroFiltro] = useState<string | null>(null);

  const [dados, setDados] = useState<ListaTransacoes | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  const [categorias, setCategorias] = useState<Categoria[]>([]);

  const [aviso, setAviso] = useState<string | null>(
    () => (location.state as TransacoesLocationState | null)?.aviso ?? null,
  );

  const [paraExcluir, setParaExcluir] = useState<Transacao | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [erroExclusao, setErroExclusao] = useState<string | null>(null);

  // A mensagem de confirmação vale uma vez: limpa o state do histórico.
  useEffect(() => {
    if ((location.state as TransacoesLocationState | null)?.aviso) {
      navigate({ search: location.search }, { replace: true, state: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setRascunho(rascunhoDe(filtros));
    setErroFiltro(null);
  }, [filtros]);

  useEffect(() => {
    const controller = new AbortController();
    categoriesApi
      .listar({ incluirInativas: true }, controller.signal)
      .then((res) => setCategorias(res.itens))
      .catch(() => {
        // Sem categorias, o filtro fica só com "Todas".
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setCarregando(true);
    setErro(null);
    transactionsApi
      .listar(
        {
          de: filtros.de,
          ate: filtros.ate,
          tipo: filtros.tipo,
          categoriaId: filtros.categoriaId,
          formaPagamento: filtros.formaPagamento,
          busca: filtros.busca,
          pagina: filtros.pagina,
          porPagina: POR_PAGINA,
          ordenarPor: filtros.ordenarPor,
          ordem: filtros.ordem,
        },
        controller.signal,
      )
      .then((res) => setDados(res))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar as transações.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
    return () => controller.abort();
  }, [filtros, recarga]);

  function atualizarUrl(mudancas: Record<string, string | null>) {
    const p = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(mudancas)) {
      if (v === null || v === '') p.delete(k);
      else p.set(k, v);
    }
    setSearchParams(p);
  }

  function aplicarFiltros(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const r = rascunho;
    if (r.periodo === 'personalizado') {
      if (!r.de || !r.ate) {
        setErroFiltro('Informe a data inicial e a data final do período.');
        return;
      }
      if (r.de > r.ate) {
        setErroFiltro('A data inicial deve ser anterior ou igual à data final.');
        return;
      }
    }
    setErroFiltro(null);

    const p = new URLSearchParams();
    if (r.busca.trim()) p.set('busca', r.busca.trim());
    if (r.periodo !== PERIODO_PADRAO) p.set('periodo', r.periodo);
    if (r.periodo === 'personalizado') {
      p.set('de', r.de);
      p.set('ate', r.ate);
    }
    if (r.categoriaId) p.set('categoriaId', r.categoriaId);
    if (r.tipo) p.set('tipo', r.tipo);
    if (r.formaPagamento) p.set('formaPagamento', r.formaPagamento);
    if (filtros.ordenarPor !== 'data') p.set('ordenarPor', filtros.ordenarPor);
    if (filtros.ordem !== 'desc') p.set('ordem', filtros.ordem);
    setSearchParams(p);
    setRecarga((n) => n + 1); // "Aplicar" sem mudanças também recarrega
  }

  function limparFiltros() {
    setSearchParams(new URLSearchParams({ periodo: 'todos' }));
  }

  function ordenar(campo: OrdenarPor) {
    const ordem: Ordem = filtros.ordenarPor === campo ? (filtros.ordem === 'asc' ? 'desc' : 'asc') : campo === 'descricao' ? 'asc' : 'desc';
    atualizarUrl({ ordenarPor: campo === 'data' ? null : campo, ordem: ordem === 'desc' ? null : ordem, pagina: null });
  }

  function irParaPagina(pagina: number) {
    atualizarUrl({ pagina: pagina > 1 ? String(pagina) : null });
  }

  function mudarPeriodo(periodo: PeriodoPreset) {
    setRascunho((r) => {
      if (periodo === 'personalizado' && (!r.de || !r.ate)) {
        const base = intervaloDoPreset(r.periodo === 'todos' ? PERIODO_PADRAO : r.periodo);
        return { ...r, periodo, de: base.de ?? '', ate: base.ate ?? '' };
      }
      return { ...r, periodo };
    });
  }

  async function confirmarExclusao() {
    if (!paraExcluir) return;
    setExcluindo(true);
    setErroExclusao(null);
    try {
      await transactionsApi.excluir(paraExcluir.id);
      setParaExcluir(null);
      setAviso('Transação excluída.');
      if (dados && dados.itens.length === 1 && filtros.pagina > 1) irParaPagina(filtros.pagina - 1);
      else setRecarga((n) => n + 1);
    } catch (err) {
      setErroExclusao(mensagemDeErro(err, 'Não foi possível excluir a transação.'));
    } finally {
      setExcluindo(false);
    }
  }

  const opcoesCategoria = categorias
    .filter((c) => !rascunho.tipo || c.tipo === rascunho.tipo)
    .map((c) => ({ value: String(c.id), label: c.ativa ? c.nome : `${c.nome} (desativada)` }));

  const colunas = podeRegistrar ? 6 : 5;
  const itens = dados?.itens ?? [];
  const paginaForaDoIntervalo = !!dados && dados.total > 0 && itens.length === 0;

  return (
    <>
      <PageHeader
        title="Transações"
        subtitle="Histórico de receitas e despesas da empresa"
        actions={
          <>
            {podeCategorias && (
              <Link to="/transacoes/categorias" className="btn btn--secondary">
                <Tags size={18} aria-hidden="true" />
                Categorias e regras
              </Link>
            )}
            {podeRegistrar && (
              <Link to="/transacoes/nova" state={{ voltarPara: location.search }} className="btn btn--primary">
                <Plus size={20} aria-hidden="true" />
                Nova transação
              </Link>
            )}
          </>
        }
      />

      <div className="page-stack">
        {aviso && (
          <div className="tx-aviso">
            <Alert variant="success">{aviso}</Alert>
            <button type="button" className="link-button" onClick={() => setAviso(null)}>
              Fechar aviso
            </button>
          </div>
        )}

        <Card className="tx-filtros">
          <form className="tx-filtros__form" onSubmit={aplicarFiltros} role="search" aria-label="Filtrar transações" noValidate>
            <Input
              label="Buscar"
              type="search"
              placeholder="Descrição ou valor"
              value={rascunho.busca}
              maxLength={100}
              onChange={(e) => setRascunho((r) => ({ ...r, busca: e.target.value }))}
            />
            <Select
              label="Período"
              options={PERIODO_OPCOES}
              value={rascunho.periodo}
              onChange={(e) => mudarPeriodo(e.target.value as PeriodoPreset)}
            />
            <Select
              label="Categoria"
              placeholder="Todas"
              options={opcoesCategoria}
              value={rascunho.categoriaId}
              onChange={(e) => setRascunho((r) => ({ ...r, categoriaId: e.target.value }))}
            />
            <Select
              label="Tipo"
              placeholder="Receitas e despesas"
              options={[
                { value: 'RECEITA', label: 'Receitas' },
                { value: 'DESPESA', label: 'Despesas' },
              ]}
              value={rascunho.tipo}
              onChange={(e) => {
                const tipo = e.target.value as Rascunho['tipo'];
                setRascunho((r) => {
                  const cat = categorias.find((c) => String(c.id) === r.categoriaId);
                  return { ...r, tipo, categoriaId: cat && tipo && cat.tipo !== tipo ? '' : r.categoriaId };
                });
              }}
            />
            <Select
              label="Forma de pagamento"
              placeholder="Todas"
              options={(Object.keys(FORMA_PAGAMENTO_LABEL) as FormaPagamento[]).map((f) => ({
                value: f,
                label: FORMA_PAGAMENTO_LABEL[f],
              }))}
              value={rascunho.formaPagamento}
              onChange={(e) => setRascunho((r) => ({ ...r, formaPagamento: e.target.value as Rascunho['formaPagamento'] }))}
            />
            {rascunho.periodo === 'personalizado' && (
              <>
                <Input
                  label="De"
                  type="date"
                  value={rascunho.de}
                  max={rascunho.ate || undefined}
                  onChange={(e) => setRascunho((r) => ({ ...r, de: e.target.value }))}
                />
                <Input
                  label="Até"
                  type="date"
                  value={rascunho.ate}
                  min={rascunho.de || undefined}
                  onChange={(e) => setRascunho((r) => ({ ...r, ate: e.target.value }))}
                />
              </>
            )}
            <Button type="submit" variant="outline" className="tx-filtros__submit">
              Aplicar filtros
            </Button>
          </form>
          {erroFiltro && (
            <p className="field__error tx-filtros__erro" role="alert">
              {erroFiltro}
            </p>
          )}
        </Card>

        {dados && !erro && (
          <section className="tx-totais" aria-label={`Totais do filtro (${descreverPeriodo(filtros)})`} aria-live="polite">
            <div className="tx-total">
              <span className="tx-total__label">
                <TrendingUp size={18} aria-hidden="true" className="text-income" />
                Receitas
              </span>
              <strong className="tx-total__valor text-income">{formatarMoeda(dados.totais.receitas)}</strong>
            </div>
            <div className="tx-total">
              <span className="tx-total__label">
                <TrendingDown size={18} aria-hidden="true" className="text-expense" />
                Despesas
              </span>
              <strong className="tx-total__valor text-expense">{formatarMoeda(dados.totais.despesas)}</strong>
            </div>
            <div className="tx-total">
              <span className="tx-total__label">
                <Scale size={18} aria-hidden="true" />
                Saldo
              </span>
              <strong className={['tx-total__valor', Number(dados.totais.saldo) < 0 && 'text-expense'].filter(Boolean).join(' ')}>
                {formatarMoeda(dados.totais.saldo)}
              </strong>
            </div>
            <p className="tx-totais__periodo text-muted">Período: {descreverPeriodo(filtros)}</p>
          </section>
        )}

        {erro ? (
          <Card>
            <div className="tx-estado">
              <Alert variant="danger">{erro}</Alert>
              <Button variant="secondary" onClick={() => setRecarga((n) => n + 1)}>
                <RefreshCw size={18} aria-hidden="true" />
                Tentar novamente
              </Button>
            </div>
          </Card>
        ) : (
          <Card flush className="tx-tabela-card">
            <div className="tx-tabela-wrap">
              <table className={['tx-tabela', carregando && dados && 'tx-tabela--recarregando'].filter(Boolean).join(' ')} aria-busy={carregando}>
                <caption className="sr-only">Transações ({descreverPeriodo(filtros)})</caption>
                <thead>
                  <tr>
                    <SortHeader campo="data" label="Data" filtros={filtros} onSort={ordenar} />
                    <SortHeader campo="descricao" label="Descrição" filtros={filtros} onSort={ordenar} />
                    <th scope="col">Categoria</th>
                    <th scope="col">Tipo</th>
                    <SortHeader campo="valor" label="Valor" filtros={filtros} onSort={ordenar} numerico />
                    {podeRegistrar && (
                      <th scope="col" className="tx-col-acoes">
                        Ações
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {!dados && carregando && (
                    <tr className="tx-linha-estado">
                      <td colSpan={colunas}>
                        <div className="tx-estado" role="status">
                          <span className="full-status__spinner" aria-hidden="true" />
                          Carregando transações…
                        </div>
                      </td>
                    </tr>
                  )}

                  {dados && dados.total === 0 && (
                    <tr className="tx-linha-estado">
                      <td colSpan={colunas}>
                        <div className="tx-estado">
                          <Inbox size={40} aria-hidden="true" className="tx-estado__icone" />
                          <p className="tx-estado__titulo">Nenhuma transação encontrada</p>
                          <p className="text-muted">Ajuste os filtros ou o período{podeRegistrar ? ', ou registre uma nova transação' : ''}.</p>
                          <div className="tx-estado__acoes">
                            <Button variant="secondary" onClick={limparFiltros}>
                              Limpar filtros
                            </Button>
                            {podeRegistrar && (
                              <Link to="/transacoes/nova" className="btn btn--primary">
                                <Plus size={20} aria-hidden="true" />
                                Nova transação
                              </Link>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}

                  {paginaForaDoIntervalo && (
                    <tr className="tx-linha-estado">
                      <td colSpan={colunas}>
                        <div className="tx-estado">
                          <p className="text-muted">Esta página não existe mais.</p>
                          <Button variant="secondary" onClick={() => irParaPagina(1)}>
                            Ir para a primeira página
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}

                  {itens.map((t) => {
                    const receita = t.tipo === 'RECEITA';
                    return (
                      <tr key={t.id}>
                        <td data-label="Data" className="tx-data">
                          {formatarData(t.data)}
                        </td>
                        <td data-label="Descrição" className="tx-descricao">
                          {t.descricao}
                        </td>
                        <td data-label="Categoria">
                          <Badge>{t.categoria.nome}</Badge>
                        </td>
                        <td data-label="Tipo">
                          <Badge variant={receita ? 'success' : 'danger'}>{TIPO_LABEL[t.tipo]}</Badge>
                        </td>
                        <td data-label="Valor" className={['tx-num', 'tx-valor', receita ? 'text-income' : 'text-expense'].join(' ')}>
                          {receita ? '+ ' : '– '}
                          {formatarMoeda(t.valor)}
                        </td>
                        {podeRegistrar && (
                          <td data-label="Ações" className="tx-col-acoes">
                            {t.conta ? (
                              <Link
                                to={`/contas?tipo=${t.conta.tipo}&status=PAGO`}
                                className="tx-acao"
                                title="Gerada pela baixa de uma conta. Para alterar, estorne o pagamento na tela Contas."
                                aria-label={`Ver conta de origem da transação: ${t.descricao}`}
                              >
                                <Receipt size={16} aria-hidden="true" />
                                Ver conta
                              </Link>
                            ) : (
                            <div className="tx-acoes">
                              <Link
                                to={`/transacoes/${t.id}/editar`}
                                state={{ voltarPara: location.search }}
                                className="tx-acao"
                                aria-label={`Editar transação: ${t.descricao}`}
                              >
                                <Pencil size={16} aria-hidden="true" />
                                Editar
                              </Link>
                              <button
                                type="button"
                                className="tx-acao tx-acao--perigo"
                                aria-label={`Excluir transação: ${t.descricao}`}
                                onClick={() => {
                                  setErroExclusao(null);
                                  setParaExcluir(t);
                                }}
                              >
                                <Trash2 size={16} aria-hidden="true" />
                                Excluir
                              </button>
                            </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {dados && dados.total > 0 && (
              <footer className="tx-rodape">
                <p className="text-muted" aria-live="polite">
                  Mostrando {itens.length} de {dados.total} {dados.total === 1 ? 'transação' : 'transações'}
                  {dados.totalPaginas > 1 && ` · Página ${dados.pagina} de ${dados.totalPaginas}`}
                </p>
                <nav className="tx-paginacao" aria-label="Paginação">
                  <Button variant="secondary" disabled={filtros.pagina <= 1 || carregando} onClick={() => irParaPagina(filtros.pagina - 1)}>
                    <ChevronLeft size={18} aria-hidden="true" />
                    Anterior
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={filtros.pagina >= dados.totalPaginas || carregando}
                    onClick={() => irParaPagina(filtros.pagina + 1)}
                  >
                    Próxima
                    <ChevronRight size={18} aria-hidden="true" />
                  </Button>
                </nav>
              </footer>
            )}
          </Card>
        )}
      </div>

      <ConfirmDialog
        open={paraExcluir !== null}
        title="Excluir transação?"
        confirmLabel="Excluir transação"
        loading={excluindo}
        error={erroExclusao}
        onConfirm={() => void confirmarExclusao()}
        onCancel={() => setParaExcluir(null)}
      >
        {paraExcluir && (
          <p>
            <strong className="dialog__destaque">{paraExcluir.descricao}</strong> ({formatarData(paraExcluir.data)},{' '}
            {formatarMoeda(paraExcluir.valor)}) deixará de aparecer nas consultas e relatórios. A exclusão fica registrada na
            auditoria.
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
