import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Button, Card, Input, Select, Textarea } from '../components/ui';
import { ApiError, errosPorCampo, mensagemDeErro } from '../lib/api';
import { categoriesApi, type Categoria } from '../lib/categories';
import { decimalParaMascara, hojeIso, mascaraParaDecimal, mascararValor } from '../lib/format';
import { transactionsApi, type SugestaoCategoria, type TransacaoPayload } from '../lib/transactions';
import { FORMA_PAGAMENTO_LABEL, TIPO_LABEL, type FormaPagamento, type TipoMovimentacao } from '../types/domain';
import type { TransacoesLocationState } from './TransacoesPage';
import './transacoes.css';

interface FormLocationState {
  voltarPara?: string;
}

type Campo = 'tipo' | 'valor' | 'data' | 'descricao' | 'categoriaId' | 'formaPagamento' | 'observacoes';
type Erros = Partial<Record<Campo, string>>;

const CAMPOS_EM_ORDEM: Campo[] = ['valor', 'data', 'descricao', 'categoriaId', 'formaPagamento', 'observacoes'];
const SUGESTAO_DEBOUNCE_MS = 400;

const OPCOES_FORMA = (Object.keys(FORMA_PAGAMENTO_LABEL) as FormaPagamento[]).map((f) => ({
  value: f,
  label: FORMA_PAGAMENTO_LABEL[f],
}));

const idCampo = (campo: Campo) => `tx-${campo}`;

export function NovaTransacaoPage() {
  const params = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const voltarPara = (location.state as FormLocationState | null)?.voltarPara ?? '';
  const destinoVoltar = `/transacoes${voltarPara.startsWith('?') ? voltarPara : ''}`;

  const editId = params.id !== undefined ? Number(params.id) : null;
  const modoEdicao = editId !== null;
  const idInvalido = modoEdicao && !(Number.isInteger(editId) && (editId ?? 0) > 0);

  const [tipo, setTipo] = useState<TipoMovimentacao>('DESPESA');
  const [valor, setValor] = useState('');
  const [data, setData] = useState(hojeIso);
  const [descricao, setDescricao] = useState('');
  const [categoriaId, setCategoriaId] = useState('');
  const [formaPagamento, setFormaPagamento] = useState<'' | FormaPagamento>('');
  const [observacoes, setObservacoes] = useState('');

  // Depois que o usuário escolhe a categoria à mão, a sugestão não a sobrescreve mais.
  const [categoriaManual, setCategoriaManual] = useState(modoEdicao);
  const [sugestao, setSugestao] = useState<SugestaoCategoria | null>(null);

  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [erroCategorias, setErroCategorias] = useState<string | null>(null);
  const [carregandoTransacao, setCarregandoTransacao] = useState(modoEdicao && !idInvalido);
  const [erroCarga, setErroCarga] = useState<{ mensagem: string; naoEncontrada: boolean } | null>(
    idInvalido ? { mensagem: 'Transação não encontrada.', naoEncontrada: true } : null,
  );
  const [recarga, setRecarga] = useState(0);

  const [erros, setErros] = useState<Erros>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  // Inclui desativadas para exibir a categoria de uma transação antiga na edição.
  useEffect(() => {
    const controller = new AbortController();
    setErroCategorias(null);
    categoriesApi
      .listar({ incluirInativas: true }, controller.signal)
      .then((res) => setCategorias(res.itens))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErroCategorias(mensagemDeErro(err, 'Não foi possível carregar as categorias.'));
      });
    return () => controller.abort();
  }, [recarga]);

  useEffect(() => {
    if (!modoEdicao || idInvalido || editId === null) return;
    const controller = new AbortController();
    setCarregandoTransacao(true);
    setErroCarga(null);
    transactionsApi
      .obter(editId, controller.signal)
      .then((t) => {
        setTipo(t.tipo);
        setValor(decimalParaMascara(t.valor));
        setData(t.data);
        setDescricao(t.descricao);
        setCategoriaId(String(t.categoria.id));
        setFormaPagamento(t.formaPagamento ?? '');
        setObservacoes(t.observacoes ?? '');
        setCategoriaManual(true);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const naoEncontrada = err instanceof ApiError && err.status === 404;
        setErroCarga({
          mensagem: naoEncontrada ? 'Transação não encontrada. Ela pode ter sido excluída.' : mensagemDeErro(err, 'Não foi possível carregar a transação.'),
          naoEncontrada,
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregandoTransacao(false);
      });
    return () => controller.abort();
  }, [editId, modoEdicao, idInvalido, recarga]);

  useEffect(() => {
    const texto = descricao.trim();
    if (texto.length < 3) {
      setSugestao(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      transactionsApi
        .sugerirCategoria(texto, tipo, controller.signal)
        .then((res) => setSugestao(res.sugestao))
        .catch(() => {
          if (!controller.signal.aborted) setSugestao(null);
        });
    }, SUGESTAO_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [descricao, tipo]);

  useEffect(() => {
    if (categoriaManual) return;
    setCategoriaId(sugestao ? String(sugestao.categoria.id) : '');
  }, [sugestao, categoriaManual]);

  function limparErro(campo: Campo) {
    setErros((e) => (e[campo] ? { ...e, [campo]: undefined } : e));
  }

  function mudarTipo(novo: TipoMovimentacao) {
    if (novo === tipo) return;
    setTipo(novo);
    const atual = categorias.find((c) => String(c.id) === categoriaId);
    if (atual && atual.tipo !== novo) {
      setCategoriaId('');
      setCategoriaManual(false);
    }
  }

  function validar(): Erros {
    const e: Erros = {};
    if (!mascaraParaDecimal(valor)) e.valor = 'Informe um valor maior que zero.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) e.data = 'Informe uma data válida.';
    if (!descricao.trim()) e.descricao = 'Informe a descrição.';
    if (!categoriaId) e.categoriaId = 'Selecione uma categoria.';
    return e;
  }

  function focarPrimeiroErro(e: Erros) {
    const campo = CAMPOS_EM_ORDEM.find((c) => e[c]);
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

    const payload: TransacaoPayload = {
      tipo,
      valor: mascaraParaDecimal(valor) ?? '0',
      data,
      descricao: descricao.trim(),
      categoriaId: Number(categoriaId),
      formaPagamento: formaPagamento || null,
      observacoes: observacoes.trim() || null,
    };

    setSalvando(true);
    try {
      if (modoEdicao && editId !== null) await transactionsApi.atualizar(editId, payload);
      else await transactionsApi.criar(payload);
      const aviso = modoEdicao ? 'Transação atualizada com sucesso.' : 'Transação registrada com sucesso.';
      navigate(destinoVoltar, { state: { aviso } satisfies TransacoesLocationState });
    } catch (err) {
      const porCampo = errosPorCampo(err) as Erros;
      setErros(porCampo);
      const temCampo = CAMPOS_EM_ORDEM.some((c) => porCampo[c]);
      setErroGeral(temCampo ? 'Revise os campos destacados.' : mensagemDeErro(err, 'Não foi possível salvar a transação.'));
      if (temCampo) focarPrimeiroErro(porCampo);
      setSalvando(false);
    }
  }

  const opcoesCategoria = categorias
    .filter((c) => c.tipo === tipo && (c.ativa || String(c.id) === categoriaId))
    .map((c) => ({ value: String(c.id), label: c.ativa ? c.nome : `${c.nome} (desativada)` }));

  const dicaCategoria =
    sugestao && String(sugestao.categoria.id) === categoriaId
      ? `Sugerida automaticamente pela regra “${sugestao.regra.palavraChave}”`
      : erroCategorias ?? undefined;

  const titulo = modoEdicao ? 'Editar transação' : 'Nova transação';
  const back = (
    <Link to={destinoVoltar} className="icon-link">
      <ArrowLeft size={16} aria-hidden="true" />
      Voltar para Transações
    </Link>
  );

  if (carregandoTransacao || erroCarga) {
    return (
      <>
        <PageHeader title={titulo} back={back} />
        <Card className="tx-form-card">
          {carregandoTransacao ? (
            <div className="tx-estado" role="status">
              <span className="full-status__spinner" aria-hidden="true" />
              Carregando transação…
            </div>
          ) : (
            <div className="tx-estado">
              <Alert variant="danger">{erroCarga?.mensagem}</Alert>
              {!erroCarga?.naoEncontrada && (
                <Button variant="secondary" onClick={() => setRecarga((n) => n + 1)}>
                  <RefreshCw size={18} aria-hidden="true" />
                  Tentar novamente
                </Button>
              )}
            </div>
          )}
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title={titulo} subtitle="Campos com * são obrigatórios" back={back} />

      <Card className="tx-form-card">
        <form className="tx-form" onSubmit={salvar} noValidate aria-label={titulo}>
          <fieldset className="tx-tipo">
            <legend className="field__label">
              Tipo de movimentação<span aria-hidden="true"> *</span>
            </legend>
            <div className="tx-tipo__opcoes">
              {(['RECEITA', 'DESPESA'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={['tx-tipo__botao', tipo === t && 'tx-tipo__botao--ativo'].filter(Boolean).join(' ')}
                  aria-pressed={tipo === t}
                  onClick={() => mudarTipo(t)}
                >
                  {TIPO_LABEL[t]}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="tx-form__linha">
            <Input
              id={idCampo('valor')}
              label="Valor (R$)"
              required
              inputMode="numeric"
              autoComplete="off"
              placeholder="0,00"
              value={valor}
              onChange={(e) => {
                setValor(mascararValor(e.target.value));
                limparErro('valor');
              }}
              error={erros.valor}
              className="tx-form__valor"
            />
            <Input
              id={idCampo('data')}
              label="Data"
              required
              type="date"
              min="2000-01-01"
              max="2100-12-31"
              value={data}
              onChange={(e) => {
                setData(e.target.value);
                limparErro('data');
              }}
              error={erros.data}
            />
          </div>

          <Input
            id={idCampo('descricao')}
            label="Descrição"
            required
            maxLength={255}
            autoComplete="off"
            placeholder="Ex.: Pagamento fornecedor Papelaria Central"
            value={descricao}
            onChange={(e) => {
              setDescricao(e.target.value);
              limparErro('descricao');
            }}
            error={erros.descricao}
          />

          <div className="tx-form__linha">
            <Select
              id={idCampo('categoriaId')}
              label="Categoria"
              required
              placeholder="Selecione"
              options={opcoesCategoria}
              value={categoriaId}
              onChange={(e) => {
                setCategoriaId(e.target.value);
                setCategoriaManual(true);
                limparErro('categoriaId');
              }}
              hint={dicaCategoria}
              error={erros.categoriaId}
            />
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
          </div>

          <Textarea
            id={idCampo('observacoes')}
            label="Observações"
            placeholder="Opcional"
            maxLength={1000}
            value={observacoes}
            onChange={(e) => {
              setObservacoes(e.target.value);
              limparErro('observacoes');
            }}
            error={erros.observacoes}
          />

          {erroGeral && <Alert variant="danger">{erroGeral}</Alert>}

          <div className="tx-form__acoes">
            <Link to={destinoVoltar} className="btn btn--secondary">
              Cancelar
            </Link>
            <Button type="submit" loading={salvando}>
              {salvando ? 'Salvando…' : modoEdicao ? 'Salvar alterações' : 'Salvar transação'}
            </Button>
          </div>
        </form>
      </Card>
    </>
  );
}
