import { useEffect, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CircleCheck, Inbox, Pencil, Plus, RefreshCw, Repeat, RotateCcw, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { avisarContasAlteradas } from '../components/layout/AlertasSino';
import { Alert, Badge, Button, Card, ConfirmDialog, Input, MenuAcoes, Modal, Select, Textarea, type BadgeVariant, type ItemMenu } from '../components/ui';
import { ApiError, errosPorCampo, mensagemDeErro } from '../lib/api';
import {
  accountsApi,
  descreverPrazo,
  type Conta,
  type ContaPayload,
  type ListaContas,
  type StatusFiltro,
} from '../lib/accounts';
import { categoriesApi, type Categoria } from '../lib/categories';
import { decimalParaMascara, formatarData, formatarMoeda, hojeIso, mascaraParaDecimal, mascararValor } from '../lib/format';
import { PERIODO_OPCOES, intervaloDoPreset, isPeriodoPreset, type PeriodoPreset } from '../lib/periodo';
import {
  FORMA_PAGAMENTO_LABEL,
  PERIODICIDADE_LABEL,
  TIPO_MOVIMENTACAO_DA_CONTA,
  rotuloStatusConta,
  type FormaPagamento,
  type Periodicidade,
  type StatusConta,
  type TipoConta,
} from '../types/domain';
import './transacoes.css';
import './contas.css';

const POR_PAGINA = 10;
const PERIODO_PADRAO_CONTAS: PeriodoPreset = 'todos';
const TIPOS: TipoConta[] = ['PAGAR', 'RECEBER'];

const ROTULOS: Record<
  TipoConta,
  {
    aba: string;
    contraparte: string;
    acaoBaixa: string;
    tituloBaixa: string;
    confirmarBaixa: string;
    dataBaixa: string;
    valorBaixa: string;
    pagas: string;
    pagoEm: string;
    vazio: string;
  }
> = {
  PAGAR: {
    aba: 'A pagar',
    contraparte: 'Fornecedor',
    acaoBaixa: 'Marcar como pago',
    tituloBaixa: 'Registrar pagamento',
    confirmarBaixa: 'Confirmar pagamento',
    dataBaixa: 'Data do pagamento',
    valorBaixa: 'Valor pago (R$)',
    pagas: 'Pagas',
    pagoEm: 'Pago em',
    vazio: 'Nenhuma conta a pagar encontrada',
  },
  RECEBER: {
    aba: 'A receber',
    contraparte: 'Cliente',
    acaoBaixa: 'Marcar como recebido',
    tituloBaixa: 'Registrar recebimento',
    confirmarBaixa: 'Confirmar recebimento',
    dataBaixa: 'Data do recebimento',
    valorBaixa: 'Valor recebido (R$)',
    pagas: 'Recebidas',
    pagoEm: 'Recebido em',
    vazio: 'Nenhuma conta a receber encontrada',
  },
};

const VARIANTE_STATUS: Record<StatusConta, BadgeVariant> = { PENDENTE: 'neutral', VENCIDO: 'danger', PAGO: 'success' };

const OPCOES_FORMA = (Object.keys(FORMA_PAGAMENTO_LABEL) as FormaPagamento[]).map((f) => ({ value: f, label: FORMA_PAGAMENTO_LABEL[f] }));
const OPCOES_PERIODICIDADE = (Object.keys(PERIODICIDADE_LABEL) as Periodicidade[]).map((p) => ({ value: p, label: PERIODICIDADE_LABEL[p] }));
const STATUS_FILTRO: StatusFiltro[] = ['ABERTO', 'PENDENTE', 'VENCIDO', 'PAGO'];

function opcoesStatus(tipo: TipoConta) {
  const label: Record<StatusFiltro, string> = {
    ABERTO: 'Em aberto',
    PENDENTE: 'Pendentes',
    VENCIDO: 'Vencidas',
    PAGO: ROTULOS[tipo].pagas,
  };
  return STATUS_FILTRO.map((s) => ({ value: s, label: label[s] }));
}

interface Filtros {
  tipo: TipoConta;
  status?: StatusFiltro;
  periodo: PeriodoPreset;
  de?: string;
  ate?: string;
  categoriaId?: number;
  busca?: string;
  pagina: number;
}

interface Rascunho {
  busca: string;
  status: '' | StatusFiltro;
  periodo: PeriodoPreset;
  de: string;
  ate: string;
  categoriaId: string;
}

function isoOuUndefined(v: string | null): string | undefined {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
}

function lerFiltros(sp: URLSearchParams): Filtros {
  const periodoUrl = sp.get('periodo');
  const periodo = isPeriodoPreset(periodoUrl) ? periodoUrl : PERIODO_PADRAO_CONTAS;
  const datas =
    periodo === 'personalizado' ? { de: isoOuUndefined(sp.get('de')), ate: isoOuUndefined(sp.get('ate')) } : intervaloDoPreset(periodo);
  const status = sp.get('status') as StatusFiltro | null;
  const categoriaId = Number(sp.get('categoriaId'));
  return {
    tipo: sp.get('tipo') === 'RECEBER' ? 'RECEBER' : 'PAGAR',
    status: status && STATUS_FILTRO.includes(status) ? status : undefined,
    periodo,
    ...datas,
    categoriaId: Number.isInteger(categoriaId) && categoriaId > 0 ? categoriaId : undefined,
    busca: sp.get('busca')?.trim() || undefined,
    pagina: Math.max(1, Math.floor(Number(sp.get('pagina'))) || 1),
  };
}

function rascunhoDe(f: Filtros): Rascunho {
  return {
    busca: f.busca ?? '',
    status: f.status ?? '',
    periodo: f.periodo,
    de: f.de ?? '',
    ate: f.ate ?? '',
    categoriaId: f.categoriaId ? String(f.categoriaId) : '',
  };
}

function descreverPeriodo(f: Filtros): string {
  if (f.de && f.ate) return `vencimento de ${formatarData(f.de)} a ${formatarData(f.ate)}`;
  if (f.de) return `vencimento a partir de ${formatarData(f.de)}`;
  if (f.ate) return `vencimento até ${formatarData(f.ate)}`;
  return 'todos os vencimentos';
}

function quantidadeEValor(q: number, valor: string): string {
  return `${q} · ${formatarMoeda(valor)}`;
}

type CampoConta = 'tipo' | 'descricao' | 'contraparte' | 'valor' | 'vencimento' | 'categoriaId' | 'periodicidade' | 'observacoes';
const CAMPOS_CONTA: CampoConta[] = ['descricao', 'contraparte', 'valor', 'vencimento', 'categoriaId', 'periodicidade', 'observacoes'];

interface ContaFormModalProps {
  conta: Conta | null;
  tipoInicial: TipoConta;
  categorias: Categoria[];
  erroCategorias: string | null;
  onClose: () => void;
  onSalva: (conta: Conta, nova: boolean) => void;
}

function ContaFormModal({ conta, tipoInicial, categorias, erroCategorias, onClose, onSalva }: ContaFormModalProps) {
  const formId = useId();
  const idCampo = (c: CampoConta) => `${formId}-${c}`;
  const paga = conta?.status === 'PAGO';

  const [tipo, setTipo] = useState<TipoConta>(conta?.tipo ?? tipoInicial);
  const [descricao, setDescricao] = useState(conta?.descricao ?? '');
  const [contraparte, setContraparte] = useState(conta?.contraparte ?? '');
  const [categoriaId, setCategoriaId] = useState(conta?.categoria ? String(conta.categoria.id) : '');
  const [valor, setValor] = useState(conta ? decimalParaMascara(conta.valor) : '');
  const [vencimento, setVencimento] = useState(conta?.vencimento ?? hojeIso());
  const [recorrente, setRecorrente] = useState(conta?.recorrente ?? false);
  const [periodicidade, setPeriodicidade] = useState<'' | Periodicidade>(conta?.periodicidade ?? 'MENSAL');
  const [observacoes, setObservacoes] = useState(conta?.observacoes ?? '');

  const [erros, setErros] = useState<Partial<Record<CampoConta, string>>>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const limparErro = (c: CampoConta) => setErros((e) => (e[c] ? { ...e, [c]: undefined } : e));

  function mudarTipo(novo: TipoConta) {
    if (novo === tipo || paga) return;
    setTipo(novo);
    const atual = categorias.find((c) => String(c.id) === categoriaId);
    if (atual && atual.tipo !== TIPO_MOVIMENTACAO_DA_CONTA[novo]) setCategoriaId('');
  }

  function validar() {
    const e: Partial<Record<CampoConta, string>> = {};
    if (!descricao.trim()) e.descricao = 'Informe a descrição.';
    if (!contraparte.trim()) e.contraparte = 'Informe o fornecedor ou cliente.';
    if (!mascaraParaDecimal(valor)) e.valor = 'Informe um valor maior que zero.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) e.vencimento = 'Informe uma data de vencimento válida.';
    if (!categoriaId) e.categoriaId = 'Selecione uma categoria.';
    if (recorrente && !periodicidade) e.periodicidade = 'Selecione a periodicidade.';
    return e;
  }

  function focarPrimeiroErro(e: Partial<Record<CampoConta, string>>) {
    const campo = CAMPOS_CONTA.find((c) => e[c]);
    if (campo) document.getElementById(idCampo(campo))?.focus();
  }

  async function salvar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (salvando) return;
    const e = validar();
    setErros(e);
    setErroGeral(null);
    if (Object.values(e).some(Boolean)) {
      focarPrimeiroErro(e);
      return;
    }

    const payload: ContaPayload = {
      tipo,
      descricao: descricao.trim(),
      contraparte: contraparte.trim(),
      valor: mascaraParaDecimal(valor) ?? '0',
      vencimento,
      categoriaId: Number(categoriaId),
      recorrente,
      periodicidade: recorrente && periodicidade ? periodicidade : null,
      observacoes: observacoes.trim() || null,
    };

    setSalvando(true);
    try {
      const salva = conta ? await accountsApi.atualizar(conta.id, payload) : await accountsApi.criar(payload);
      onSalva(salva, !conta);
    } catch (err) {
      const porCampo = errosPorCampo(err) as Partial<Record<CampoConta, string>>;
      setErros(porCampo);
      const temCampo = CAMPOS_CONTA.some((c) => porCampo[c]);
      setErroGeral(temCampo ? 'Revise os campos destacados.' : mensagemDeErro(err, 'Não foi possível salvar a conta.'));
      if (temCampo) focarPrimeiroErro(porCampo);
      setSalvando(false);
    }
  }

  const tipoMov = TIPO_MOVIMENTACAO_DA_CONTA[tipo];
  const opcoesCategoria = categorias
    .filter((c) => c.tipo === tipoMov && (c.ativa || String(c.id) === categoriaId))
    .map((c) => ({ value: String(c.id), label: c.ativa ? c.nome : `${c.nome} (desativada)` }));

  const titulo = conta ? (paga ? 'Editar observações' : 'Editar conta') : 'Nova conta';

  return (
    <Modal
      open
      size="lg"
      title={titulo}
      description={paga ? undefined : 'Campos com * são obrigatórios'}
      busy={salvando}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={salvando}>
            {salvando ? 'Salvando…' : conta ? 'Salvar alterações' : 'Salvar conta'}
          </Button>
        </>
      }
    >
      <form id={formId} className="ct-form" onSubmit={salvar} noValidate aria-label={titulo}>
        {paga && (
          <Alert variant="info">
            Esta conta já foi baixada: só as observações podem ser alteradas. Para corrigir valor, vencimento ou categoria, estorne o
            pagamento primeiro.
          </Alert>
        )}

        <fieldset className="tx-tipo" disabled={paga}>
          <legend className="field__label">
            Tipo<span aria-hidden="true"> *</span>
          </legend>
          <div className="tx-tipo__opcoes">
            {TIPOS.map((t) => (
              <button
                key={t}
                type="button"
                className={['tx-tipo__botao', tipo === t && 'tx-tipo__botao--ativo'].filter(Boolean).join(' ')}
                aria-pressed={tipo === t}
                onClick={() => mudarTipo(t)}
              >
                {ROTULOS[t].aba}
              </button>
            ))}
          </div>
        </fieldset>

        <Input
          id={idCampo('descricao')}
          label="Descrição"
          required
          maxLength={255}
          autoComplete="off"
          placeholder={tipo === 'PAGAR' ? 'Ex.: Aluguel do escritório' : 'Ex.: Venda – Pedido #1052'}
          value={descricao}
          disabled={paga}
          onChange={(e) => {
            setDescricao(e.target.value);
            limparErro('descricao');
          }}
          error={erros.descricao}
        />

        <div className="tx-form__linha">
          <Input
            id={idCampo('contraparte')}
            label={ROTULOS[tipo].contraparte}
            required
            maxLength={150}
            autoComplete="off"
            value={contraparte}
            disabled={paga}
            onChange={(e) => {
              setContraparte(e.target.value);
              limparErro('contraparte');
            }}
            error={erros.contraparte}
          />
          <Select
            id={idCampo('categoriaId')}
            label="Categoria"
            required
            placeholder="Selecione"
            options={opcoesCategoria}
            value={categoriaId}
            disabled={paga}
            onChange={(e) => {
              setCategoriaId(e.target.value);
              limparErro('categoriaId');
            }}
            hint={erroCategorias ?? undefined}
            error={erros.categoriaId}
          />
        </div>

        <div className="tx-form__linha">
          <Input
            id={idCampo('valor')}
            label="Valor (R$)"
            required
            inputMode="numeric"
            autoComplete="off"
            placeholder="0,00"
            className="tx-form__valor"
            value={valor}
            disabled={paga}
            onChange={(e) => {
              setValor(mascararValor(e.target.value));
              limparErro('valor');
            }}
            error={erros.valor}
          />
          <Input
            id={idCampo('vencimento')}
            label="Vencimento"
            required
            type="date"
            min="2000-01-01"
            max="2100-12-31"
            value={vencimento}
            disabled={paga}
            onChange={(e) => {
              setVencimento(e.target.value);
              limparErro('vencimento');
            }}
            error={erros.vencimento}
          />
        </div>

        <div className="tx-form__linha ct-form__recorrencia">
          <label className="ct-check">
            <input
              type="checkbox"
              checked={recorrente}
              disabled={paga}
              onChange={(e) => {
                setRecorrente(e.target.checked);
                limparErro('periodicidade');
              }}
            />
            <span>
              <span className="ct-check__titulo">Conta recorrente</span>
              <span className="ct-check__ajuda">Ao registrar o pagamento, a próxima ocorrência é criada automaticamente.</span>
            </span>
          </label>
          {recorrente && (
            <Select
              id={idCampo('periodicidade')}
              label="Periodicidade"
              required
              placeholder="Selecione"
              options={OPCOES_PERIODICIDADE}
              value={periodicidade}
              disabled={paga}
              onChange={(e) => {
                setPeriodicidade(e.target.value as '' | Periodicidade);
                limparErro('periodicidade');
              }}
              error={erros.periodicidade}
            />
          )}
        </div>

        <Textarea
          id={idCampo('observacoes')}
          label="Observações"
          placeholder="Opcional"
          maxLength={1000}
          rows={3}
          value={observacoes}
          onChange={(e) => {
            setObservacoes(e.target.value);
            limparErro('observacoes');
          }}
          error={erros.observacoes}
        />

        {erroGeral && <Alert variant="danger">{erroGeral}</Alert>}
      </form>
    </Modal>
  );
}

type CampoBaixa = 'dataPagamento' | 'valorPago' | 'formaPagamento' | 'observacoes';
const CAMPOS_BAIXA: CampoBaixa[] = ['dataPagamento', 'valorPago', 'formaPagamento', 'observacoes'];

function BaixaModal({ conta, onClose, onBaixada }: { conta: Conta; onClose: () => void; onBaixada: (mensagem: string) => void }) {
  const formId = useId();
  const idCampo = (c: CampoBaixa) => `${formId}-${c}`;
  const rotulos = ROTULOS[conta.tipo];
  const hoje = hojeIso();

  const [dataPagamento, setDataPagamento] = useState(hoje);
  const [valorPago, setValorPago] = useState(decimalParaMascara(conta.valor));
  const [formaPagamento, setFormaPagamento] = useState<'' | FormaPagamento>('');
  const [observacoes, setObservacoes] = useState('');
  const [erros, setErros] = useState<Partial<Record<CampoBaixa, string>>>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const limparErro = (c: CampoBaixa) => setErros((e) => (e[c] ? { ...e, [c]: undefined } : e));

  async function confirmar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (salvando) return;
    const e: Partial<Record<CampoBaixa, string>> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataPagamento)) e.dataPagamento = 'Informe a data do pagamento.';
    else if (dataPagamento > hoje) e.dataPagamento = 'A data do pagamento não pode ser futura.';
    if (!mascaraParaDecimal(valorPago)) e.valorPago = 'Informe um valor maior que zero.';
    setErros(e);
    setErroGeral(null);
    const primeiro = CAMPOS_BAIXA.find((c) => e[c]);
    if (primeiro) {
      document.getElementById(idCampo(primeiro))?.focus();
      return;
    }

    setSalvando(true);
    try {
      const res = await accountsApi.baixar(conta.id, {
        dataPagamento,
        valorPago: mascaraParaDecimal(valorPago) ?? '0',
        formaPagamento: formaPagamento || null,
        observacoes: observacoes.trim() || null,
      });
      const acao = conta.tipo === 'PAGAR' ? 'Pagamento registrado' : 'Recebimento registrado';
      const transacao = res.conta.pagamento?.transacaoId ? ` e lançado em Transações (#${res.conta.pagamento.transacaoId})` : '';
      const proxima = res.proximaOcorrencia ? ` Próxima ocorrência criada para ${formatarData(res.proximaOcorrencia.vencimento)}.` : '';
      onBaixada(`${acao}${transacao}.${proxima}`);
    } catch (err) {
      const porCampo = errosPorCampo(err) as Partial<Record<CampoBaixa, string>>;
      setErros(porCampo);
      const temCampo = CAMPOS_BAIXA.some((c) => porCampo[c]);
      setErroGeral(temCampo ? 'Revise os campos destacados.' : mensagemDeErro(err, 'Não foi possível registrar o pagamento.'));
      setSalvando(false);
    }
  }

  return (
    <Modal
      open
      title={rotulos.tituloBaixa}
      description={
        <>
          <strong className="dialog__destaque">{conta.descricao}</strong> · {conta.contraparte}
          <br />
          Vencimento {formatarData(conta.vencimento)} · {formatarMoeda(conta.valor)}
        </>
      }
      busy={salvando}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={salvando}>
            <CircleCheck size={18} aria-hidden="true" />
            {rotulos.confirmarBaixa}
          </Button>
        </>
      }
    >
      <form id={formId} className="ct-form" onSubmit={confirmar} noValidate aria-label={rotulos.tituloBaixa}>
        <div className="tx-form__linha">
          <Input
            id={idCampo('dataPagamento')}
            label={rotulos.dataBaixa}
            required
            type="date"
            min="2000-01-01"
            max={hoje}
            value={dataPagamento}
            onChange={(e) => {
              setDataPagamento(e.target.value);
              limparErro('dataPagamento');
            }}
            error={erros.dataPagamento}
          />
          <Input
            id={idCampo('valorPago')}
            label={rotulos.valorBaixa}
            required
            inputMode="numeric"
            autoComplete="off"
            className="tx-form__valor"
            value={valorPago}
            onChange={(e) => {
              setValorPago(mascararValor(e.target.value));
              limparErro('valorPago');
            }}
            hint={mascaraParaDecimal(valorPago) !== conta.valor && valorPago ? 'Diferente do valor da conta (juros, multa ou desconto).' : undefined}
            error={erros.valorPago}
          />
        </div>
        <Select
          id={idCampo('formaPagamento')}
          label="Forma de pagamento"
          placeholder="Selecione"
          options={OPCOES_FORMA}
          value={formaPagamento}
          onChange={(e) => {
            setFormaPagamento(e.target.value as '' | FormaPagamento);
            limparErro('formaPagamento');
          }}
          error={erros.formaPagamento}
        />
        <Textarea
          id={idCampo('observacoes')}
          label="Observações da transação"
          placeholder="Opcional"
          maxLength={1000}
          rows={2}
          value={observacoes}
          onChange={(e) => {
            setObservacoes(e.target.value);
            limparErro('observacoes');
          }}
          error={erros.observacoes}
        />
        <p className="ct-nota">
          Será criada uma {conta.tipo === 'PAGAR' ? 'despesa' : 'receita'} em Transações
          {conta.categoria ? ` na categoria “${conta.categoria.nome}”` : ''}.
          {conta.recorrente && conta.periodicidade && ` Por ser ${PERIODICIDADE_LABEL[conta.periodicidade].toLowerCase()}, a próxima ocorrência será gerada.`}
        </p>
        {erroGeral && <Alert variant="danger">{erroGeral}</Alert>}
      </form>
    </Modal>
  );
}

type Pendente = { acao: 'estornar' | 'excluir'; conta: Conta };

export function ContasPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filtros = useMemo(() => lerFiltros(searchParams), [searchParams]);
  const rotulos = ROTULOS[filtros.tipo];
  const tabsId = useId();

  const [rascunho, setRascunho] = useState<Rascunho>(() => rascunhoDe(filtros));
  const [erroFiltro, setErroFiltro] = useState<string | null>(null);

  const [dados, setDados] = useState<ListaContas | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [erroCategorias, setErroCategorias] = useState<string | null>(null);

  const [aviso, setAviso] = useState<string | null>(null);
  const [formulario, setFormulario] = useState<{ conta: Conta | null } | null>(null);
  const [paraBaixar, setParaBaixar] = useState<Conta | null>(null);
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const [executando, setExecutando] = useState(false);
  const [erroPendente, setErroPendente] = useState<string | null>(null);

  useEffect(() => {
    setRascunho(rascunhoDe(filtros));
    setErroFiltro(null);
  }, [filtros]);

  useEffect(() => {
    const controller = new AbortController();
    categoriesApi
      .listar({ incluirInativas: true }, controller.signal)
      .then((res) => setCategorias(res.itens))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErroCategorias(mensagemDeErro(err, 'Não foi possível carregar as categorias.'));
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setCarregando(true);
    setErro(null);
    accountsApi
      .listar(
        {
          tipo: filtros.tipo,
          status: filtros.status,
          de: filtros.de,
          ate: filtros.ate,
          categoriaId: filtros.categoriaId,
          busca: filtros.busca,
          pagina: filtros.pagina,
          porPagina: POR_PAGINA,
        },
        controller.signal,
      )
      .then((res) => setDados(res))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar as contas.'));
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

  function trocarAba(tipo: TipoConta) {
    if (tipo === filtros.tipo) return;
    // A categoria depende do tipo, então não se mantém ao trocar de aba.
    atualizarUrl({ tipo: tipo === 'PAGAR' ? null : tipo, categoriaId: null, pagina: null });
  }

  function onTabKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const outro: TipoConta = e.key === 'Home' ? 'PAGAR' : e.key === 'End' ? 'RECEBER' : filtros.tipo === 'PAGAR' ? 'RECEBER' : 'PAGAR';
    trocarAba(outro);
    document.getElementById(`${tabsId}-${outro}`)?.focus();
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
    if (filtros.tipo !== 'PAGAR') p.set('tipo', filtros.tipo);
    if (r.busca.trim()) p.set('busca', r.busca.trim());
    if (r.status) p.set('status', r.status);
    if (r.periodo !== PERIODO_PADRAO_CONTAS) p.set('periodo', r.periodo);
    if (r.periodo === 'personalizado') {
      p.set('de', r.de);
      p.set('ate', r.ate);
    }
    if (r.categoriaId) p.set('categoriaId', r.categoriaId);
    setSearchParams(p);
    setRecarga((n) => n + 1);
  }

  function limparFiltros() {
    setSearchParams(new URLSearchParams(filtros.tipo === 'PAGAR' ? {} : { tipo: filtros.tipo }));
  }

  function irParaPagina(pagina: number) {
    atualizarUrl({ pagina: pagina > 1 ? String(pagina) : null });
  }

  function mudarPeriodo(periodo: PeriodoPreset) {
    setRascunho((r) => {
      if (periodo === 'personalizado' && (!r.de || !r.ate)) {
        const base = intervaloDoPreset('mes-atual');
        return { ...r, periodo, de: base.de ?? '', ate: base.ate ?? '' };
      }
      return { ...r, periodo };
    });
  }

  function aposAlterar(mensagem: string) {
    setAviso(mensagem);
    setRecarga((n) => n + 1);
    avisarContasAlteradas();
  }

  async function confirmarPendente() {
    if (!pendente) return;
    setExecutando(true);
    setErroPendente(null);
    try {
      if (pendente.acao === 'estornar') {
        await accountsApi.estornar(pendente.conta.id);
        setPendente(null);
        aposAlterar(
          pendente.conta.tipo === 'PAGAR'
            ? 'Pagamento estornado. A conta voltou para em aberto.'
            : 'Recebimento estornado. A conta voltou para em aberto.',
        );
      } else {
        await accountsApi.excluir(pendente.conta.id);
        setPendente(null);
        if (dados && dados.itens.length === 1 && filtros.pagina > 1) {
          setAviso('Conta excluída.');
          avisarContasAlteradas();
          irParaPagina(filtros.pagina - 1);
        } else {
          aposAlterar('Conta excluída.');
        }
      }
    } catch (err) {
      setErroPendente(mensagemDeErro(err, 'Não foi possível concluir a operação.'));
      if (err instanceof ApiError && err.status === 404) setRecarga((n) => n + 1);
    } finally {
      setExecutando(false);
    }
  }

  function itensMenu(c: Conta): ItemMenu[] {
    if (c.status === 'PAGO') {
      return [
        { chave: 'editar', label: 'Editar observações', icone: Pencil, onSelect: () => setFormulario({ conta: c }) },
        {
          chave: 'estornar',
          label: c.tipo === 'PAGAR' ? 'Estornar pagamento' : 'Estornar recebimento',
          icone: RotateCcw,
          perigo: true,
          onSelect: () => {
            setErroPendente(null);
            setPendente({ acao: 'estornar', conta: c });
          },
        },
      ];
    }
    return [
      { chave: 'editar', label: 'Editar', icone: Pencil, onSelect: () => setFormulario({ conta: c }) },
      {
        chave: 'excluir',
        label: 'Excluir',
        icone: Trash2,
        perigo: true,
        onSelect: () => {
          setErroPendente(null);
          setPendente({ acao: 'excluir', conta: c });
        },
      },
    ];
  }

  const tipoMov = TIPO_MOVIMENTACAO_DA_CONTA[filtros.tipo];
  const opcoesCategoriaFiltro = categorias
    .filter((c) => c.tipo === tipoMov)
    .map((c) => ({ value: String(c.id), label: c.ativa ? c.nome : `${c.nome} (desativada)` }));

  const itens = dados?.itens ?? [];
  const resumo = dados?.resumo;
  const paginaForaDoIntervalo = !!dados && dados.total > 0 && itens.length === 0;
  const temFiltro = !!(filtros.status || filtros.busca || filtros.categoriaId || filtros.de || filtros.ate);
  const COLUNAS = 6;

  return (
    <>
      <PageHeader
        title="Contas a pagar e a receber"
        subtitle="Acompanhe vencimentos e o status de cada título"
        actions={
          <Button onClick={() => setFormulario({ conta: null })}>
            <Plus size={20} aria-hidden="true" />
            Nova conta
          </Button>
        }
      />

      <div className="page-stack">
        <div className="ct-abas" role="tablist" aria-label="Tipo de conta">
          {TIPOS.map((t) => (
            <button
              key={t}
              id={`${tabsId}-${t}`}
              type="button"
              role="tab"
              aria-selected={filtros.tipo === t}
              aria-controls={`${tabsId}-painel`}
              tabIndex={filtros.tipo === t ? 0 : -1}
              className={['ct-aba', filtros.tipo === t && 'ct-aba--ativa'].filter(Boolean).join(' ')}
              onClick={() => trocarAba(t)}
              onKeyDown={onTabKeyDown}
            >
              {ROTULOS[t].aba}
            </button>
          ))}
        </div>

        <div id={`${tabsId}-painel`} role="tabpanel" aria-labelledby={`${tabsId}-${filtros.tipo}`} className="page-stack">
          {aviso && (
            <div className="tx-aviso">
              <Alert variant="success">{aviso}</Alert>
              <button type="button" className="link-button" onClick={() => setAviso(null)}>
                Fechar aviso
              </button>
            </div>
          )}

          {resumo && !erro && (
            <section className="ct-resumo" aria-label={`Resumo (${descreverPeriodo(filtros)})`} aria-live="polite">
              <div className="ct-card">
                <span className="ct-card__label">Total em aberto</span>
                <strong className="ct-card__valor">{formatarMoeda(resumo.emAberto.valor)}</strong>
              </div>
              <div className="ct-card">
                <span className="ct-card__label">Vencidas</span>
                <strong className={['ct-card__valor', resumo.vencidas.quantidade > 0 && 'text-expense'].filter(Boolean).join(' ')}>
                  {quantidadeEValor(resumo.vencidas.quantidade, resumo.vencidas.valor)}
                </strong>
              </div>
              <div className="ct-card">
                <span className="ct-card__label">A vencer em 7 dias</span>
                <strong className="ct-card__valor">{quantidadeEValor(resumo.aVencer7Dias.quantidade, resumo.aVencer7Dias.valor)}</strong>
              </div>
              <p className="ct-resumo__nota text-muted">
                {rotulos.pagas} {filtros.de || filtros.ate ? 'no período' : 'no total'}:{' '}
                {quantidadeEValor(resumo.pagas.quantidade, resumo.pagas.valor)} · Filtro: {descreverPeriodo(filtros)}
              </p>
            </section>
          )}

          <Card className="tx-filtros">
            <form className="tx-filtros__form" onSubmit={aplicarFiltros} role="search" aria-label="Filtrar contas" noValidate>
              <Input
                label="Buscar"
                type="search"
                placeholder={`Descrição, ${rotulos.contraparte.toLowerCase()} ou valor`}
                value={rascunho.busca}
                maxLength={100}
                onChange={(e) => setRascunho((r) => ({ ...r, busca: e.target.value }))}
              />
              <Select
                label="Status"
                placeholder="Todos"
                options={opcoesStatus(filtros.tipo)}
                value={rascunho.status}
                onChange={(e) => setRascunho((r) => ({ ...r, status: e.target.value as Rascunho['status'] }))}
              />
              <Select
                label="Vencimento"
                options={PERIODO_OPCOES}
                value={rascunho.periodo}
                onChange={(e) => mudarPeriodo(e.target.value as PeriodoPreset)}
              />
              <Select
                label="Categoria"
                placeholder="Todas"
                options={opcoesCategoriaFiltro}
                value={rascunho.categoriaId}
                onChange={(e) => setRascunho((r) => ({ ...r, categoriaId: e.target.value }))}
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
                <table className={['tx-tabela', 'ct-tabela', carregando && dados && 'tx-tabela--recarregando'].filter(Boolean).join(' ')} aria-busy={carregando}>
                  <caption className="sr-only">
                    Contas {rotulos.aba.toLowerCase()} ({descreverPeriodo(filtros)})
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Vencimento</th>
                      <th scope="col">{rotulos.contraparte}</th>
                      <th scope="col">Descrição</th>
                      <th scope="col">Status</th>
                      <th scope="col" className="tx-num">
                        Valor
                      </th>
                      <th scope="col" className="tx-col-acoes">
                        Ação
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {!dados && carregando && (
                      <tr className="tx-linha-estado">
                        <td colSpan={COLUNAS}>
                          <div className="tx-estado" role="status">
                            <span className="full-status__spinner" aria-hidden="true" />
                            Carregando contas…
                          </div>
                        </td>
                      </tr>
                    )}

                    {dados && dados.total === 0 && (
                      <tr className="tx-linha-estado">
                        <td colSpan={COLUNAS}>
                          <div className="tx-estado">
                            <Inbox size={40} aria-hidden="true" className="tx-estado__icone" />
                            <p className="tx-estado__titulo">{rotulos.vazio}</p>
                            <p className="text-muted">
                              {temFiltro ? 'Ajuste os filtros ou cadastre uma nova conta.' : 'Cadastre a primeira conta para acompanhar os vencimentos.'}
                            </p>
                            <div className="tx-estado__acoes">
                              {temFiltro && (
                                <Button variant="secondary" onClick={limparFiltros}>
                                  Limpar filtros
                                </Button>
                              )}
                              <Button onClick={() => setFormulario({ conta: null })}>
                                <Plus size={20} aria-hidden="true" />
                                Nova conta
                              </Button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}

                    {paginaForaDoIntervalo && (
                      <tr className="tx-linha-estado">
                        <td colSpan={COLUNAS}>
                          <div className="tx-estado">
                            <p className="text-muted">Esta página não existe mais.</p>
                            <Button variant="secondary" onClick={() => irParaPagina(1)}>
                              Ir para a primeira página
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )}

                    {itens.map((c) => {
                      const prazoProximo = c.diasParaVencer !== null && c.diasParaVencer >= 0 && c.diasParaVencer <= 7;
                      return (
                        <tr key={c.id}>
                          <td data-label="Vencimento" className="tx-data">
                            {formatarData(c.vencimento)}
                            {c.status === 'VENCIDO' && c.diasParaVencer !== null && (
                              <span className="ct-prazo ct-prazo--vencida">{descreverPrazo(c.diasParaVencer)}</span>
                            )}
                            {prazoProximo && c.diasParaVencer !== null && <span className="ct-prazo">{descreverPrazo(c.diasParaVencer)}</span>}
                          </td>
                          <td data-label={rotulos.contraparte} className="ct-contraparte">
                            {c.contraparte}
                          </td>
                          <td data-label="Descrição" className="tx-descricao ct-descricao">
                            {c.descricao}
                            {c.recorrente && c.periodicidade && (
                              <span className="ct-recorrente" title="Conta recorrente">
                                <Repeat size={14} aria-hidden="true" />
                                {PERIODICIDADE_LABEL[c.periodicidade]}
                              </span>
                            )}
                          </td>
                          <td data-label="Status">
                            <Badge variant={VARIANTE_STATUS[c.status]}>{rotuloStatusConta(c.status, c.tipo)}</Badge>
                          </td>
                          <td data-label="Valor" className="tx-num tx-valor">
                            {formatarMoeda(c.valor)}
                          </td>
                          <td data-label="Ação" className="tx-col-acoes">
                            <div className="ct-acoes">
                              {c.status === 'PAGO' ? (
                                <span className="ct-pago-em">
                                  {rotulos.pagoEm} {c.pagamento ? formatarData(c.pagamento.data) : '–'}
                                  {c.pagamento && c.pagamento.valor !== c.valor && (
                                    <span className="ct-pago-em__valor">{formatarMoeda(c.pagamento.valor)}</span>
                                  )}
                                </span>
                              ) : (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  className="ct-baixar"
                                  aria-label={`${rotulos.acaoBaixa}: ${c.descricao} (${c.contraparte})`}
                                  onClick={() => setParaBaixar(c)}
                                >
                                  {rotulos.acaoBaixa}
                                </Button>
                              )}
                              <MenuAcoes rotulo={`Mais ações para ${c.descricao}`} itens={itensMenu(c)} />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {dados && dados.total > 0 && (
                <footer className="tx-rodape">
                  <p className="text-muted" aria-live="polite">
                    Mostrando {itens.length} de {dados.total} {dados.total === 1 ? 'conta' : 'contas'}
                    {dados.totalPaginas > 1 && ` · Página ${dados.pagina} de ${dados.totalPaginas}`}
                  </p>
                  {dados.totalPaginas > 1 && (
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
                  )}
                </footer>
              )}
            </Card>
          )}
        </div>
      </div>

      {formulario && (
        <ContaFormModal
          key={formulario.conta?.id ?? 'nova'}
          conta={formulario.conta}
          tipoInicial={filtros.tipo}
          categorias={categorias}
          erroCategorias={erroCategorias}
          onClose={() => setFormulario(null)}
          onSalva={(conta, nova) => {
            setFormulario(null);
            if (nova && conta.tipo !== filtros.tipo) trocarAba(conta.tipo);
            aposAlterar(nova ? 'Conta cadastrada com sucesso.' : 'Conta atualizada com sucesso.');
          }}
        />
      )}

      {paraBaixar && (
        <BaixaModal
          key={paraBaixar.id}
          conta={paraBaixar}
          onClose={() => setParaBaixar(null)}
          onBaixada={(mensagem) => {
            setParaBaixar(null);
            aposAlterar(mensagem);
          }}
        />
      )}

      <ConfirmDialog
        open={pendente !== null}
        title={
          pendente?.acao === 'estornar'
            ? pendente.conta.tipo === 'PAGAR'
              ? 'Estornar pagamento?'
              : 'Estornar recebimento?'
            : 'Excluir conta?'
        }
        confirmLabel={pendente?.acao === 'estornar' ? 'Estornar' : 'Excluir conta'}
        loading={executando}
        error={erroPendente}
        onConfirm={() => void confirmarPendente()}
        onCancel={() => setPendente(null)}
      >
        {pendente?.acao === 'estornar' && (
          <p>
            A baixa de <strong className="dialog__destaque">{pendente.conta.descricao}</strong>
            {pendente.conta.pagamento &&
              ` (${formatarMoeda(pendente.conta.pagamento.valor)} em ${formatarData(pendente.conta.pagamento.data)})`}{' '}
            será desfeita: a transação gerada deixa de valer e a conta volta para em aberto.
            {pendente.conta.proximaOcorrencia && ' A próxima ocorrência já criada é mantida.'} O estorno fica registrado na auditoria.
          </p>
        )}
        {pendente?.acao === 'excluir' && (
          <p>
            <strong className="dialog__destaque">{pendente.conta.descricao}</strong> ({pendente.conta.contraparte}, vencimento{' '}
            {formatarData(pendente.conta.vencimento)}, {formatarMoeda(pendente.conta.valor)}) deixará de aparecer nas consultas e
            alertas. A exclusão fica registrada na auditoria.
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
