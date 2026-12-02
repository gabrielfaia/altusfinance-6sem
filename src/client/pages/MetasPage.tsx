import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  Ban,
  Pencil,
  Percent,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  Tag,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Button, Card, ConfirmDialog, Input, MenuAcoes, Modal, Select, Textarea, type ItemMenu } from '../components/ui';
import { BadgeSituacao, BarraProgresso } from '../components/metas/MetaProgresso';
import { useAuth } from '../auth/AuthContext';
import { ApiError, errosPorCampo, mensagemDeErro } from '../lib/api';
import { categoriesApi, type Categoria } from '../lib/categories';
import { decimalParaMascara, formatarData, formatarMoeda, mascaraParaDecimal, mascararValor } from '../lib/format';
import { formatarPercentual, mesAtual, rotuloMes, ultimosMeses, useAtualizacaoAutomatica } from '../lib/dashboard';
import {
  INFO_TIPO,
  SITUACAO_INFO,
  SITUACOES,
  TIPOS_META,
  descreverAlvo,
  descreverPercentual,
  explicarProgresso,
  formatarValorMeta,
  goalsApi,
  isTipoSuportado,
  type Indicadores,
  type ListaMetas,
  type Meta,
  type MetaPayload,
  type SituacaoMeta,
  type StatusLista,
  type TipoMetaSuportado,
  type TipoPeriodo,
} from '../lib/goals';
import './transacoes.css';
import './dashboard.css';

const INTERVALO_ATUALIZACAO_MS = 120_000;

const NOMES_MES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MAX_DIAS_META = 366;

interface MetaCardProps {
  meta: Meta;
  podeGerenciar: boolean;
  onEditar: (m: Meta) => void;
  onArquivar: (m: Meta) => void;
  onReativar: (m: Meta) => void;
}

function MetaCard({ meta, podeGerenciar, onEditar, onArquivar, onReativar }: MetaCardProps) {
  const p = meta.progresso;
  const tituloId = useId();
  const percentual = descreverPercentual(p);

  const itens: ItemMenu[] = !podeGerenciar
    ? []
    : meta.ativa
      ? [
          ...(isTipoSuportado(meta.tipo) ? [{ chave: 'editar', label: 'Editar', icone: Pencil, onSelect: () => onEditar(meta) }] : []),
          { chave: 'arquivar', label: 'Arquivar', icone: Archive, perigo: true, onSelect: () => onArquivar(meta) },
        ]
      : [{ chave: 'reativar', label: 'Reativar', icone: ArchiveRestore, onSelect: () => onReativar(meta) }];

  return (
    <article className={['card', 'mt-card', !meta.ativa && 'mt-card--arquivada'].filter(Boolean).join(' ')} aria-labelledby={tituloId}>
      <header className="mt-card__topo">
        <div>
          <h3 id={tituloId} className="mt-card__titulo">
            {meta.titulo}
          </h3>
          <p className="mt-card__periodo">
            {meta.periodo.rotulo}
            {!meta.ativa && ' · arquivada'}
          </p>
        </div>
        <div className="mt-card__lado">
          <BadgeSituacao situacao={p.situacao} />
          <MenuAcoes rotulo={`Mais ações para a meta ${meta.titulo}`} itens={itens} />
        </div>
      </header>

      {meta.categoria && (
        <p className="mt-card__escopo">
          <Tag size={14} aria-hidden="true" />
          Categoria: {meta.categoria.nome}
        </p>
      )}

      <div className="mt-card__valores">
        <p className="mt-card__realizado">
          <span className="sr-only">Realizado: </span>
          {p.realizado === null ? '–' : formatarValorMeta(p.realizado, meta.unidade)}
        </p>
        <p className="mt-card__alvo">{descreverAlvo(meta)}</p>
      </div>

      <BarraProgresso progresso={p} rotulo={`Progresso da meta ${meta.titulo}`} />

      <div className="mt-card__rodape">
        <p className="mt-card__percentual">{percentual ?? SITUACAO_INFO[p.situacao].label}</p>
        <p className="mt-card__nota">{explicarProgresso(meta)}</p>
        {p.componentes.length > 0 && (
          <dl className="mt-card__componentes" aria-label="Parcelas do cálculo">
            {p.componentes.map((c) => (
              <div key={c.rotulo}>
                <dt>{c.rotulo}:</dt>
                <dd>{formatarValorMeta(c.valor, c.unidade)}</dd>
              </div>
            ))}
          </dl>
        )}
        {meta.descricao && <p className="mt-card__nota">{meta.descricao}</p>}
      </div>
    </article>
  );
}

type Campo = 'tipo' | 'titulo' | 'valorAlvo' | 'periodoInicio' | 'periodoFim' | 'categoriaId' | 'descricao';
const CAMPOS: Campo[] = ['tipo', 'titulo', 'valorAlvo', 'periodoInicio', 'periodoFim', 'categoriaId', 'descricao'];

const OPCOES_TIPO = TIPOS_META.map((t) => ({ value: t, label: INFO_TIPO[t].label }));
const OPCOES_MODO: Array<{ value: TipoPeriodo; label: string }> = [
  { value: 'MENSAL', label: 'Mensal' },
  { value: 'TRIMESTRAL', label: 'Trimestral' },
  { value: 'ANUAL', label: 'Anual' },
  { value: 'PERSONALIZADO', label: 'Personalizado (de/até)' },
];
const OPCOES_MES = NOMES_MES.map((nome, i) => ({ value: String(i + 1), label: nome }));
const OPCOES_TRIMESTRE = [1, 2, 3, 4].map((t) => ({ value: String(t), label: `${t}º trimestre` }));

interface PeriodoForm {
  modo: TipoPeriodo;
  ano: number;
  mes: number;
  trimestre: number;
  de: string;
  ate: string;
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');
const ultimoDia = (ano: number, mes: number) => new Date(ano, mes, 0).getDate();

function calcularPeriodo(p: PeriodoForm): { de: string; ate: string } {
  switch (p.modo) {
    case 'MENSAL':
      return { de: `${p.ano}-${doisDigitos(p.mes)}-01`, ate: `${p.ano}-${doisDigitos(p.mes)}-${doisDigitos(ultimoDia(p.ano, p.mes))}` };
    case 'TRIMESTRAL': {
      const inicio = (p.trimestre - 1) * 3 + 1;
      const fim = inicio + 2;
      return { de: `${p.ano}-${doisDigitos(inicio)}-01`, ate: `${p.ano}-${doisDigitos(fim)}-${doisDigitos(ultimoDia(p.ano, fim))}` };
    }
    case 'ANUAL':
      return { de: `${p.ano}-01-01`, ate: `${p.ano}-12-31` };
    default:
      return { de: p.de, ate: p.ate };
  }
}

function periodoInicial(meta: Meta | null): PeriodoForm {
  const hoje = new Date();
  if (!meta) {
    const mes = hoje.getMonth() + 1;
    return { modo: 'MENSAL', ano: hoje.getFullYear(), mes, trimestre: Math.floor((mes - 1) / 3) + 1, de: '', ate: '' };
  }
  const ano = Number(meta.periodo.de.slice(0, 4));
  const mes = Number(meta.periodo.de.slice(5, 7));
  return { modo: meta.periodo.tipo, ano, mes, trimestre: Math.floor((mes - 1) / 3) + 1, de: meta.periodo.de, ate: meta.periodo.ate };
}

function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000) + 1;
}

function percentualParaDecimal(texto: string): string | null {
  const t = texto.trim();
  if (!/^\d{1,4}(,\d{1,2})?$/.test(t)) return null;
  return t.replace(',', '.');
}

function decimalParaPercentual(valor: string): string {
  return String(Number(valor)).replace('.', ',');
}

interface MetaFormModalProps {
  meta: Meta | null;
  categorias: Categoria[];
  erroCategorias: string | null;
  onClose: () => void;
  onSalva: (meta: Meta, nova: boolean) => void;
}

function MetaFormModal({ meta, categorias, erroCategorias, onClose, onSalva }: MetaFormModalProps) {
  const formId = useId();
  const idCampo = (c: Campo) => `${formId}-${c}`;

  const tipoInicial: TipoMetaSuportado = meta && isTipoSuportado(meta.tipo) ? meta.tipo : 'FATURAMENTO';
  const [tipo, setTipo] = useState<TipoMetaSuportado>(tipoInicial);
  const [titulo, setTitulo] = useState(meta?.titulo ?? INFO_TIPO[tipoInicial].sugestao);
  const [valor, setValor] = useState(() => {
    if (!meta) return '';
    return meta.unidade === 'MOEDA' ? decimalParaMascara(meta.valorAlvo) : decimalParaPercentual(meta.valorAlvo);
  });
  const [periodo, setPeriodo] = useState<PeriodoForm>(() => periodoInicial(meta));
  const [categoriaId, setCategoriaId] = useState(meta?.categoria ? String(meta.categoria.id) : '');
  const [descricao, setDescricao] = useState(meta?.descricao ?? '');

  const [erros, setErros] = useState<Partial<Record<Campo, string>>>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const info = INFO_TIPO[tipo];
  const moeda = info.unidade === 'MOEDA';
  const limparErro = (c: Campo) => setErros((e) => (e[c] ? { ...e, [c]: undefined } : e));

  function mudarTipo(novo: TipoMetaSuportado) {
    if (novo === tipo) return;
    const novoInfo = INFO_TIPO[novo];
    // O título sugerido acompanha o tipo enquanto o usuário não o personalizou.
    if (!titulo.trim() || titulo === info.sugestao) setTitulo(novoInfo.sugestao);
    if (novoInfo.unidade !== info.unidade) setValor('');
    const cat = categorias.find((c) => String(c.id) === categoriaId);
    if (!novoInfo.categoria || (cat && cat.tipo !== novoInfo.categoria)) setCategoriaId('');
    setTipo(novo);
    setErros({});
  }

  const { de, ate } = calcularPeriodo(periodo);
  const anoAtual = new Date().getFullYear();
  const anos = Array.from(new Set([anoAtual - 2, anoAtual - 1, anoAtual, anoAtual + 1, anoAtual + 2, periodo.ano])).sort((a, b) => a - b);
  const opcoesAno = anos.map((a) => ({ value: String(a), label: String(a) }));

  function validar(): Partial<Record<Campo, string>> {
    const e: Partial<Record<Campo, string>> = {};
    if (!titulo.trim()) e.titulo = 'Informe o título da meta.';
    if (moeda) {
      if (!mascaraParaDecimal(valor)) e.valorAlvo = 'Informe um valor maior que zero.';
    } else {
      const d = percentualParaDecimal(valor);
      if (!d || Number(d) <= 0) e.valorAlvo = 'Informe um percentual maior que zero (ex.: 35 ou 7,5).';
      else if (info.maximoPercentual !== null && Number(d) > info.maximoPercentual) {
        e.valorAlvo = `Informe um percentual entre 0,01% e ${info.maximoPercentual.toLocaleString('pt-BR')}%.`;
      }
    }
    if (periodo.modo === 'PERSONALIZADO') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(de)) e.periodoInicio = 'Informe a data inicial.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ate)) e.periodoFim = 'Informe a data final.';
      else if (!e.periodoInicio && de > ate) e.periodoFim = 'A data final deve ser igual ou posterior à data inicial.';
      else if (!e.periodoInicio && diasEntre(de, ate) > MAX_DIAS_META) e.periodoFim = `O período da meta pode ter no máximo ${MAX_DIAS_META} dias.`;
    }
    return e;
  }

  function focarPrimeiroErro(e: Partial<Record<Campo, string>>) {
    const campo = CAMPOS.find((c) => e[c]);
    if (!campo) return;
    const alvo =
      (campo === 'periodoInicio' || campo === 'periodoFim') && periodo.modo !== 'PERSONALIZADO' ? `${formId}-modo` : idCampo(campo);
    document.getElementById(alvo)?.focus();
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

    const payload: MetaPayload = {
      titulo: titulo.trim(),
      tipo,
      valorAlvo: (moeda ? mascaraParaDecimal(valor) : percentualParaDecimal(valor)) ?? '0',
      periodoInicio: de,
      periodoFim: ate,
      categoriaId: info.categoria && categoriaId ? Number(categoriaId) : null,
      descricao: descricao.trim() || null,
    };

    setSalvando(true);
    try {
      const salva = meta ? await goalsApi.atualizar(meta.id, payload) : await goalsApi.criar(payload);
      onSalva(salva, !meta);
    } catch (err) {
      const porCampo = errosPorCampo(err) as Partial<Record<Campo, string>>;
      setErros(porCampo);
      const temCampo = CAMPOS.some((c) => porCampo[c]);
      setErroGeral(temCampo ? 'Revise os campos destacados.' : mensagemDeErro(err, 'Não foi possível salvar a meta.'));
      if (temCampo) focarPrimeiroErro(porCampo);
      setSalvando(false);
    }
  }

  const opcoesCategoria = info.categoria
    ? categorias
        .filter((c) => c.tipo === info.categoria && (c.ativa || String(c.id) === categoriaId))
        .map((c) => ({ value: String(c.id), label: c.ativa ? c.nome : `${c.nome} (desativada)` }))
    : [];

  const rotuloValor = moeda
    ? info.sentido === 'MAIOR_MELHOR'
      ? 'Valor-alvo (R$)'
      : 'Teto (R$)'
    : info.sentido === 'MAIOR_MELHOR'
      ? 'Percentual mínimo (%)'
      : 'Limite máximo (%)';
  const erroPeriodo = periodo.modo !== 'PERSONALIZADO' ? (erros.periodoInicio ?? erros.periodoFim) : undefined;
  const tituloModal = meta ? 'Editar meta' : 'Nova meta';

  function mudarPeriodo(parcial: Partial<PeriodoForm>) {
    setPeriodo((p) => {
      const novo = { ...p, ...parcial };
      if (parcial.modo === 'PERSONALIZADO' && p.modo !== 'PERSONALIZADO') {
        const atual = calcularPeriodo(p);
        novo.de = atual.de;
        novo.ate = atual.ate;
      }
      return novo;
    });
    limparErro('periodoInicio');
    limparErro('periodoFim');
  }

  return (
    <Modal
      open
      size="lg"
      title={tituloModal}
      description="Campos com * são obrigatórios"
      busy={salvando}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={salvando}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={salvando}>
            {salvando ? 'Salvando…' : meta ? 'Salvar alterações' : 'Salvar meta'}
          </Button>
        </>
      }
    >
      <form id={formId} className="mt-form" onSubmit={salvar} noValidate aria-label={tituloModal}>
        <div className="tx-form__linha">
          <Select
            id={idCampo('tipo')}
            label="Tipo de meta"
            required
            options={OPCOES_TIPO}
            value={tipo}
            onChange={(e) => mudarTipo(e.target.value as TipoMetaSuportado)}
            error={erros.tipo}
          />
          <Input
            id={idCampo('titulo')}
            label="Título"
            required
            maxLength={120}
            autoComplete="off"
            value={titulo}
            onChange={(e) => {
              setTitulo(e.target.value);
              limparErro('titulo');
            }}
            error={erros.titulo}
          />
        </div>
        <p className="mt-form__ajuda">
          {info.ajuda} Unidade: {moeda ? 'R$' : '%'} · {info.sentido === 'MAIOR_MELHOR' ? 'acima de' : 'abaixo de'}.
        </p>

        <div className="tx-form__linha">
          <Input
            id={idCampo('valorAlvo')}
            label={rotuloValor}
            required
            inputMode={moeda ? 'numeric' : 'decimal'}
            autoComplete="off"
            placeholder={moeda ? '0,00' : 'Ex.: 35 ou 7,5'}
            className="tx-form__valor"
            value={valor}
            onChange={(e) => {
              setValor(moeda ? mascararValor(e.target.value) : e.target.value.replace(/[^\d,]/g, '').slice(0, 7));
              limparErro('valorAlvo');
            }}
            hint={info.maximoPercentual !== null ? `Entre 0,01% e ${info.maximoPercentual.toLocaleString('pt-BR')}%.` : undefined}
            error={erros.valorAlvo}
          />
          {info.categoria ? (
            <Select
              id={idCampo('categoriaId')}
              label="Categoria"
              placeholder={info.categoria === 'RECEITA' ? 'Todas as receitas' : 'Todas as despesas'}
              options={opcoesCategoria}
              value={categoriaId}
              onChange={(e) => {
                setCategoriaId(e.target.value);
                limparErro('categoriaId');
              }}
              hint={erroCategorias ?? 'Opcional: limite a meta a uma categoria.'}
              error={erros.categoriaId}
            />
          ) : (
            <div aria-hidden="true" />
          )}
        </div>

        <fieldset className="mt-form__periodo">
          <legend className="field__label">
            Período<span aria-hidden="true"> *</span>
          </legend>
          <div className="mt-form__periodo-campos">
            <Select
              id={`${formId}-modo`}
              label="Periodicidade"
              options={OPCOES_MODO}
              value={periodo.modo}
              onChange={(e) => mudarPeriodo({ modo: e.target.value as TipoPeriodo })}
              error={erroPeriodo}
            />
            {periodo.modo === 'MENSAL' && (
              <Select label="Mês" options={OPCOES_MES} value={String(periodo.mes)} onChange={(e) => mudarPeriodo({ mes: Number(e.target.value) })} />
            )}
            {periodo.modo === 'TRIMESTRAL' && (
              <Select
                label="Trimestre"
                options={OPCOES_TRIMESTRE}
                value={String(periodo.trimestre)}
                onChange={(e) => mudarPeriodo({ trimestre: Number(e.target.value) })}
              />
            )}
            {periodo.modo !== 'PERSONALIZADO' && (
              <Select label="Ano" options={opcoesAno} value={String(periodo.ano)} onChange={(e) => mudarPeriodo({ ano: Number(e.target.value) })} />
            )}
            {periodo.modo === 'PERSONALIZADO' && (
              <>
                <Input
                  id={idCampo('periodoInicio')}
                  label="De"
                  type="date"
                  min="2000-01-01"
                  max="2100-12-31"
                  value={periodo.de}
                  onChange={(e) => mudarPeriodo({ de: e.target.value })}
                  error={erros.periodoInicio}
                />
                <Input
                  id={idCampo('periodoFim')}
                  label="Até"
                  type="date"
                  min={periodo.de || '2000-01-01'}
                  max="2100-12-31"
                  value={periodo.ate}
                  onChange={(e) => mudarPeriodo({ ate: e.target.value })}
                  error={erros.periodoFim}
                />
              </>
            )}
          </div>
          {de && ate && de <= ate && (
            <p className="mt-form__resumo-periodo" aria-live="polite">
              De {formatarData(de)} a {formatarData(ate)} ({diasEntre(de, ate)} dias).
            </p>
          )}
        </fieldset>

        <Textarea
          id={idCampo('descricao')}
          label="Observação"
          placeholder="Opcional (ex.: plano de ação)"
          maxLength={500}
          rows={2}
          value={descricao}
          onChange={(e) => {
            setDescricao(e.target.value);
            limparErro('descricao');
          }}
          error={erros.descricao}
        />

        {erroGeral && <Alert variant="danger">{erroGeral}</Alert>}
      </form>
    </Modal>
  );
}

function Indicador({ icone: Icone, rotulo, valor, classeValor, nota, indisponivel = false }: {
  icone: LucideIcon;
  rotulo: string;
  valor: string;
  classeValor?: string;
  nota: string;
  indisponivel?: boolean;
}) {
  return (
    <div className="mt-indicador">
      <dt>
        <Icone size={18} aria-hidden="true" />
        {rotulo}
      </dt>
      <dd className={['mt-indicador__valor', indisponivel && 'mt-indicador__valor--indisponivel', classeValor].filter(Boolean).join(' ')}>{valor}</dd>
      <dd className="mt-indicador__nota">{nota}</dd>
    </div>
  );
}

function variacao(v: number | null): string {
  return v === null ? '–' : formatarPercentual(v, true);
}

function IndicadoresCard() {
  const meses = useMemo(() => ultimosMeses(12), []);
  const [mes, setMes] = useState(mesAtual());
  const seletorId = useId();
  const [dados, setDados] = useState<Indicadores | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setCarregando(true);
    setErro(null);
    goalsApi
      .indicadores(mes, controller.signal)
      .then(setDados)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar os indicadores.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
    return () => controller.abort();
  }, [mes, recarga]);

  const d = dados && dados.mes === mes ? dados : null;
  const comparacao = d ? `${formatarData(d.comparacao.de).slice(0, 5)} a ${formatarData(d.comparacao.ate)}` : '';

  return (
    <Card
      title="Indicadores de desempenho"
      actions={
        <div className="db-periodo">
          <label htmlFor={seletorId} className="db-periodo__rotulo">
            Mês
          </label>
          <select id={seletorId} className="field__control db-periodo__select" value={mes} onChange={(e) => setMes(e.target.value)}>
            {meses.map((m) => (
              <option key={m} value={m}>
                {rotuloMes(m)}
              </option>
            ))}
          </select>
        </div>
      }
    >
      {erro && !d ? (
        <div className="tx-estado">
          <Alert variant="danger">{erro}</Alert>
          <Button variant="secondary" onClick={() => setRecarga((n) => n + 1)}>
            <RefreshCw size={18} aria-hidden="true" />
            Tentar novamente
          </Button>
        </div>
      ) : !d ? (
        <div className="mt-indicadores" role="status" aria-label="Carregando indicadores">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="mt-indicador">
              <span className="db-skeleton db-skeleton--rotulo" />
              <span className="db-skeleton db-skeleton--valor" />
            </div>
          ))}
        </div>
      ) : (
        <div aria-busy={carregando}>
          <dl className="mt-indicadores">
            <Indicador
              icone={Percent}
              rotulo="Lucratividade"
              valor={d.lucratividade === null ? '–' : formatarPercentual(d.lucratividade)}
              classeValor={d.lucratividade !== null && d.lucratividade < 0 ? 'text-expense' : undefined}
              nota={d.lucratividade === null ? 'Sem receitas no mês.' : `${Number(d.resultado) < 0 ? 'Prejuízo' : 'Lucro'} de ${formatarMoeda(d.resultado)} ÷ receitas de ${formatarMoeda(d.receitas.valor)}.`}
            />
            <Indicador
              icone={d.crescimentoReceita !== null && d.crescimentoReceita < 0 ? TrendingDown : TrendingUp}
              rotulo="Crescimento da receita"
              valor={variacao(d.crescimentoReceita)}
              classeValor={d.crescimentoReceita === null ? undefined : d.crescimentoReceita < 0 ? 'text-expense' : 'text-income'}
              nota={
                d.crescimentoReceita === null
                  ? `Sem receitas em ${comparacao} para comparar.`
                  : `${formatarMoeda(d.receitas.valor)} vs. ${formatarMoeda(d.anterior.receitas)} (${comparacao}).`
              }
            />
            <Indicador
              icone={d.variacaoDespesas !== null && d.variacaoDespesas < 0 ? TrendingDown : TrendingUp}
              rotulo="Variação das despesas"
              valor={variacao(d.variacaoDespesas)}
              classeValor={d.variacaoDespesas === null ? undefined : d.variacaoDespesas > 0 ? 'text-expense' : 'text-income'}
              nota={
                d.variacaoDespesas === null
                  ? `Sem despesas em ${comparacao} para comparar.`
                  : `${formatarMoeda(d.despesas.valor)} vs. ${formatarMoeda(d.anterior.despesas)} (${comparacao}).`
              }
            />
            <Indicador
              icone={Scale}
              rotulo="Ponto de equilíbrio"
              valor={d.pontoEquilibrio.valor === null ? '–' : formatarMoeda(d.pontoEquilibrio.valor)}
              nota={
                d.pontoEquilibrio.valor === null
                  ? 'Não calculável: sem receitas ou com custos variáveis maiores que as receitas.'
                  : `Margem de segurança: ${d.pontoEquilibrio.margemSeguranca === null ? '–' : formatarPercentual(d.pontoEquilibrio.margemSeguranca)} · custos fixos ${formatarMoeda(d.pontoEquilibrio.custosFixos)} · variáveis ${formatarMoeda(d.pontoEquilibrio.custosVariaveis)}.`
              }
            />
            <Indicador
              icone={Receipt}
              rotulo="Ticket médio"
              valor={d.ticketMedio === null ? '–' : formatarMoeda(d.ticketMedio)}
              nota={
                d.ticketMedio === null
                  ? 'Nenhuma receita lançada no mês.'
                  : `${formatarMoeda(d.receitas.valor)} ÷ ${d.receitas.quantidade} ${d.receitas.quantidade === 1 ? 'lançamento' : 'lançamentos'} de receita.`
              }
            />
            <Indicador icone={Ban} rotulo="Rentabilidade" valor="Não disponível" indisponivel nota={d.rentabilidade.motivo} />
          </dl>

          <p className="mt-card__nota db-nota">
            {d.parcial
              ? `Mês em andamento (até ${formatarData(d.referencia)}): as comparações usam o mesmo trecho do mês anterior (${comparacao}).`
              : `${rotuloMes(d.mes)} comparado a ${comparacao}.`}
          </p>
          <details className="mt-metodologia">
            <summary>Como os indicadores são calculados</summary>
            <ul>
              <li>Lucratividade = lucro ÷ receitas do mês (a mesma margem do Dashboard).</li>
              <li>Crescimento da receita e variação das despesas = (mês − mês anterior) ÷ mês anterior; vazio quando o mês anterior é zero.</li>
              <li>
                Ponto de equilíbrio = custos fixos ÷ margem de contribuição, com a classificação do DRE: impostos sobre a receita e
                fornecedores/mercadorias são custos variáveis; pessoal, administrativas, comerciais e outras despesas são fixos.
              </li>
              <li>Ticket médio = receitas ÷ número de lançamentos de receita.</li>
              <li>Rentabilidade exige o capital investido, que o sistema não registra.</li>
            </ul>
          </details>
        </div>
      )}
    </Card>
  );
}

function Esqueleto() {
  return (
    <ul className="mt-grade" role="status" aria-label="Carregando metas">
      {[0, 1, 2].map((i) => (
        <li key={i} className="card mt-card mt-skeleton-card">
          <span className="db-skeleton db-skeleton--rotulo" />
          <span className="db-skeleton db-skeleton--valor" />
          <span className="db-skeleton db-skeleton--nota" />
        </li>
      ))}
    </ul>
  );
}

const OPCOES_STATUS: Array<{ value: StatusLista; label: string }> = [
  { value: 'ATIVAS', label: 'Ativas' },
  { value: 'ARQUIVADAS', label: 'Arquivadas' },
  { value: 'TODAS', label: 'Todas' },
];
const OPCOES_SITUACAO = SITUACOES.map((s) => ({ value: s, label: SITUACAO_INFO[s].label }));

export function MetasPage() {
  const { hasPermission } = useAuth();
  const podeGerenciar = hasPermission('metas:gerenciar');

  const [status, setStatus] = useState<StatusLista>('ATIVAS');
  const [situacao, setSituacao] = useState<'' | SituacaoMeta>('');
  const [dados, setDados] = useState<ListaMetas | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const controllerRef = useRef<AbortController | null>(null);

  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [erroCategorias, setErroCategorias] = useState<string | null>(null);

  const [aviso, setAviso] = useState<string | null>(null);
  const [formulario, setFormulario] = useState<{ meta: Meta | null } | null>(null);
  const [paraArquivar, setParaArquivar] = useState<Meta | null>(null);
  const [executando, setExecutando] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  const carregar = useCallback(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setCarregando(true);
    goalsApi
      .listar({ status, situacao: situacao || undefined }, controller.signal)
      .then((res) => {
        setDados(res);
        setErro(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar as metas.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
  }, [status, situacao]);

  useEffect(() => {
    carregar();
    return () => controllerRef.current?.abort();
  }, [carregar]);

  useAtualizacaoAutomatica(carregar, INTERVALO_ATUALIZACAO_MS);

  useEffect(() => {
    if (!podeGerenciar) return;
    const controller = new AbortController();
    categoriesApi
      .listar({ incluirInativas: true }, controller.signal)
      .then((res) => setCategorias(res.itens))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErroCategorias(mensagemDeErro(err, 'Não foi possível carregar as categorias.'));
      });
    return () => controller.abort();
  }, [podeGerenciar]);

  async function confirmarArquivar() {
    if (!paraArquivar) return;
    setExecutando(true);
    setErroAcao(null);
    try {
      await goalsApi.arquivar(paraArquivar.id);
      setAviso(`Meta “${paraArquivar.titulo}” arquivada. Ela continua disponível em “Arquivadas”.`);
      setParaArquivar(null);
      carregar();
    } catch (err) {
      setErroAcao(mensagemDeErro(err, 'Não foi possível arquivar a meta.'));
      if (err instanceof ApiError && err.status === 404) carregar();
    } finally {
      setExecutando(false);
    }
  }

  async function reativar(m: Meta) {
    setErro(null);
    try {
      await goalsApi.reativar(m.id);
      setAviso(`Meta “${m.titulo}” reativada.`);
      carregar();
    } catch (err) {
      setAviso(null);
      setErro(mensagemDeErro(err, 'Não foi possível reativar a meta.'));
    }
  }

  const itens = dados?.itens ?? [];
  const filtrando = status !== 'ATIVAS' || situacao !== '';
  const novaMeta = podeGerenciar ? (
    <Button onClick={() => setFormulario({ meta: null })}>
      <Plus size={20} aria-hidden="true" />
      Nova meta
    </Button>
  ) : undefined;

  return (
    <>
      <PageHeader
        title="Metas financeiras"
        subtitle={
          podeGerenciar
            ? 'Defina e acompanhe metas da empresa · disponível para o perfil Gestor'
            : 'Acompanhe as metas da empresa · somente leitura (definidas pelo Gestor)'
        }
        actions={novaMeta}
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

        <h2 className="sr-only">Metas</h2>
        <div className="mt-filtros">
          <Select label="Mostrar" options={OPCOES_STATUS} value={status} onChange={(e) => setStatus(e.target.value as StatusLista)} />
          <Select
            label="Situação"
            placeholder="Todas"
            options={OPCOES_SITUACAO}
            value={situacao}
            onChange={(e) => setSituacao(e.target.value as '' | SituacaoMeta)}
          />
          {dados && (
            <p className="mt-filtros__resumo" aria-live="polite">
              {dados.total === 1 ? '1 meta' : `${dados.total} metas`}
              {SITUACOES.filter((s) => dados.resumo[s] > 0)
                .map((s) => ` · ${dados.resumo[s]} ${SITUACAO_INFO[s].label.toLowerCase()}`)
                .join('')}
              {carregando && ' · atualizando…'}
            </p>
          )}
        </div>

        {erro && dados && <Alert variant="warning">{erro}</Alert>}

        {!dados && erro ? (
          <Card>
            <div className="tx-estado">
              <Alert variant="danger" title="Não foi possível carregar as metas">
                {erro}
              </Alert>
              <Button variant="secondary" onClick={carregar} disabled={carregando}>
                <RefreshCw size={18} aria-hidden="true" />
                Tentar novamente
              </Button>
            </div>
          </Card>
        ) : !dados ? (
          <Esqueleto />
        ) : itens.length === 0 ? (
          <Card>
            <div className="tx-estado">
              <Target size={40} aria-hidden="true" className="tx-estado__icone" />
              <p className="tx-estado__titulo">{filtrando ? 'Nenhuma meta encontrada' : 'Nenhuma meta cadastrada'}</p>
              <p className="text-muted">
                {filtrando
                  ? 'Ajuste os filtros para ver outras metas.'
                  : podeGerenciar
                    ? 'Defina metas de receita, despesas, lucro, margem, crescimento ou inadimplência para acompanhar o desempenho.'
                    : 'O Gestor ainda não definiu metas.'}
              </p>
              <div className="tx-estado__acoes">
                {filtrando && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStatus('ATIVAS');
                      setSituacao('');
                    }}
                  >
                    Limpar filtros
                  </Button>
                )}
                {novaMeta}
              </div>
            </div>
          </Card>
        ) : (
          <ul className="mt-grade" aria-busy={carregando} aria-label="Metas">
            {itens.map((m) => (
              <li key={m.id}>
                <MetaCard
                  meta={m}
                  podeGerenciar={podeGerenciar}
                  onEditar={(meta) => setFormulario({ meta })}
                  onArquivar={(meta) => {
                    setErroAcao(null);
                    setParaArquivar(meta);
                  }}
                  onReativar={(meta) => void reativar(meta)}
                />
              </li>
            ))}
          </ul>
        )}

        {dados?.truncado && <Alert variant="info">Há muitas metas neste filtro; apenas as 200 mais recentes foram calculadas.</Alert>}

        <IndicadoresCard />

        {dados && (
          <p className="text-muted db-nota">
            <Wallet size={14} aria-hidden="true" /> Realizado calculado agora a partir das transações e contas (dia de referência{' '}
            {formatarData(dados.hoje)}). “No ritmo”: metas de valor acumulado comparadas ao alvo proporcional aos dias decorridos (10% de
            folga); taxas comparadas ao alvo.
          </p>
        )}
      </div>

      {formulario && (
        <MetaFormModal
          key={formulario.meta?.id ?? 'nova'}
          meta={formulario.meta}
          categorias={categorias}
          erroCategorias={erroCategorias}
          onClose={() => setFormulario(null)}
          onSalva={(meta, nova) => {
            setFormulario(null);
            setAviso(nova ? `Meta “${meta.titulo}” cadastrada.` : `Meta “${meta.titulo}” atualizada.`);
            carregar();
          }}
        />
      )}

      <ConfirmDialog
        open={paraArquivar !== null}
        title="Arquivar meta?"
        confirmLabel="Arquivar"
        loading={executando}
        error={erroAcao}
        onConfirm={() => void confirmarArquivar()}
        onCancel={() => setParaArquivar(null)}
      >
        {paraArquivar && (
          <p>
            <strong className="dialog__destaque">{paraArquivar.titulo}</strong> ({paraArquivar.periodo.rotulo}) deixará de aparecer entre as
            metas ativas e no Dashboard. Nada é apagado: ela pode ser reativada em “Mostrar: Arquivadas”, e o arquivamento fica registrado na
            auditoria.
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}
