import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Download, Eye, FileSpreadsheet, FileText, Inbox, Info, RefreshCw, X } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Badge, Button, Card, ConfirmDialog, Input, Modal, Select, Textarea, type BadgeVariant } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { errosPorCampo, mensagemDeErro } from '../lib/api';
import { categoriesApi, type Categoria } from '../lib/categories';
import { formatarData, formatarDataHora, formatarMoeda } from '../lib/format';
import { formatarPercentual } from '../lib/dashboard';
import { intervaloDoPreset } from '../lib/periodo';
import {
  FILTROS_POR_TIPO,
  FORMATO_LABEL,
  STATUS_RELATORIO_LABEL,
  TIPOS_RELATORIO,
  reportsApi,
  type FiltrosRelatorio,
  type FormatoRelatorio,
  type LinhaRelatorio,
  type ListaRelatorios,
  type Relatorio,
  type RelatorioDados,
  type SecaoRelatorio,
  type StatusContaFiltro,
  type TipoColuna,
  type TipoRelatorio,
  type ValorCelula,
} from '../lib/reports';
import { TIPO_LABEL, type StatusRelatorio, type TipoMovimentacao } from '../types/domain';
import './transacoes.css';
import './dashboard.css';
import './relatorios.css';

// Mesmo limite do backend (reports.schemas.ts).
const MAX_DIAS = 366;
const MS_DIA = 86_400_000;
const POR_PAGINA = 10;

const STATUS_BADGE: Record<StatusRelatorio, BadgeVariant> = {
  AGUARDANDO_APROVACAO: 'warning',
  APROVADO: 'success',
  REJEITADO: 'danger',
};

const OPCOES_STATUS_HISTORICO = [
  { value: '', label: 'Todos os status' },
  { value: 'AGUARDANDO_APROVACAO', label: 'Aguardando aprovação' },
  { value: 'APROVADO', label: 'Aprovados' },
  { value: 'REJEITADO', label: 'Rejeitados' },
];

const OPCOES_STATUS_CONTA: Array<{ value: '' | StatusContaFiltro; label: string }> = [
  { value: '', label: 'Todos' },
  { value: 'ABERTO', label: 'Em aberto (pendentes e vencidas)' },
  { value: 'PENDENTE', label: 'Pendentes (a vencer)' },
  { value: 'VENCIDO', label: 'Vencidas' },
  { value: 'PAGO', label: 'Pagas / recebidas' },
];

const OPCOES_MOVIMENTACAO = [
  { value: '', label: 'Receitas e despesas' },
  { value: 'RECEITA', label: 'Somente receitas' },
  { value: 'DESPESA', label: 'Somente despesas' },
];

interface Formulario {
  tipo: TipoRelatorio;
  de: string;
  ate: string;
  categoriaId: string;
  contraparte: string;
  tipoMovimentacao: '' | TipoMovimentacao;
  status: '' | StatusContaFiltro;
  formato: FormatoRelatorio;
}

type ErrosFormulario = Partial<Record<'de' | 'ate' | 'categoriaId' | 'contraparte' | 'geral', string>>;

interface Aviso {
  variante: 'success' | 'warning' | 'danger';
  texto: string;
}

function isDataIso(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function diasEntre(de: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / MS_DIA) + 1;
}

function filtrosDoFormulario(f: Formulario): FiltrosRelatorio {
  const aplica = FILTROS_POR_TIPO[f.tipo];
  const filtros: FiltrosRelatorio = { tipo: f.tipo };
  if (aplica.periodo) {
    filtros.de = f.de;
    filtros.ate = f.ate;
  }
  if (aplica.categoria && f.categoriaId) filtros.categoriaId = Number(f.categoriaId);
  if (aplica.contraparte && f.contraparte.trim()) filtros.contraparte = f.contraparte.trim();
  if (aplica.tipoMovimentacao && f.tipoMovimentacao) filtros.tipoMovimentacao = f.tipoMovimentacao;
  if (aplica.status && f.status) filtros.status = f.status;
  return filtros;
}

function validar(f: Formulario): ErrosFormulario {
  if (!FILTROS_POR_TIPO[f.tipo].periodo) return {};
  const erros: ErrosFormulario = {};
  if (!isDataIso(f.de)) erros.de = 'Informe a data inicial.';
  if (!isDataIso(f.ate)) erros.ate = 'Informe a data final.';
  if (erros.de || erros.ate) return erros;
  if (f.de > f.ate) erros.ate = 'A data inicial deve ser anterior ou igual à data final.';
  else if (diasEntre(f.de, f.ate) > MAX_DIAS) erros.ate = `O período pode ter no máximo ${MAX_DIAS} dias.`;
  return erros;
}

const inteiro = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

function celula(valor: ValorCelula | undefined, tipo: TipoColuna): string {
  if (valor === null || valor === undefined || valor === '') return '–';
  switch (tipo) {
    case 'moeda':
      return formatarMoeda(valor);
    case 'data':
      return typeof valor === 'string' ? formatarData(valor) : String(valor);
    case 'inteiro':
      return typeof valor === 'number' ? inteiro.format(valor) : String(valor);
    case 'percentual':
      return typeof valor === 'number' ? formatarPercentual(valor) : String(valor);
    default:
      return String(valor);
  }
}

function classeLinha(l: LinhaRelatorio): string | undefined {
  if (l.nivel === 1) return 'rel-linha--detalhe';
  if (l.estilo && l.estilo !== 'normal') return `rel-linha--${l.estilo}`;
  return undefined;
}

export function RelatoriosPage() {
  const { hasPermission } = useAuth();
  const podeGerar = hasPermission('relatorios:gerar');

  const padrao = useMemo(() => intervaloDoPreset('mes-anterior'), []);
  const [form, setForm] = useState<Formulario>(() => ({
    tipo: 'FLUXO_CAIXA',
    de: padrao.de ?? '',
    ate: padrao.ate ?? '',
    categoriaId: '',
    contraparte: '',
    tipoMovimentacao: '',
    status: '',
    formato: 'PDF',
  }));
  const [erros, setErros] = useState<ErrosFormulario>({});
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [exportando, setExportando] = useState<string | null>(null);

  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [erroCategorias, setErroCategorias] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    categoriesApi
      .listar({ incluirInativas: true }, controller.signal)
      .then((res) => setCategorias(res.itens))
      .catch(() => {
        if (!controller.signal.aborted) setErroCategorias(true);
      });
    return () => controller.abort();
  }, []);

  const aplica = FILTROS_POR_TIPO[form.tipo];
  const tipoCategoria: TipoMovimentacao | undefined = aplica.tipoCategoria ?? (form.tipoMovimentacao || undefined);
  const opcoesCategoria = useMemo(
    () => [
      { value: '', label: 'Todas' },
      ...categorias
        .filter((c) => !tipoCategoria || c.tipo === tipoCategoria)
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
        .map((c) => ({
          value: String(c.id),
          label: `${c.nome}${tipoCategoria ? '' : ` (${TIPO_LABEL[c.tipo]})`}${c.ativa ? '' : ' – desativada'}`,
        })),
    ],
    [categorias, tipoCategoria],
  );

  function alterar<K extends keyof Formulario>(campo: K, valor: Formulario[K]) {
    setForm((f) => {
      const novo = { ...f, [campo]: valor };
      // Categoria que deixou de servir para o tipo escolhido volta para "Todas".
      if (novo.categoriaId) {
        const a = FILTROS_POR_TIPO[novo.tipo];
        const tipoCat = a.tipoCategoria ?? (novo.tipoMovimentacao || undefined);
        const cat = categorias.find((c) => String(c.id) === novo.categoriaId);
        if (!a.categoria || (cat && tipoCat && cat.tipo !== tipoCat)) novo.categoriaId = '';
      }
      return novo;
    });
    if (campo in erros) setErros((e) => ({ ...e, [campo]: undefined }));
  }

  const [preview, setPreview] = useState<{ filtros: FiltrosRelatorio; dados: RelatorioDados } | null>(null);
  const [carregandoPreview, setCarregandoPreview] = useState(false);
  const [erroPreview, setErroPreview] = useState<string | null>(null);
  const previewRef = useRef<AbortController | null>(null);
  const previewSecaoRef = useRef<HTMLElement>(null);

  useEffect(() => () => previewRef.current?.abort(), []);

  function preVisualizar() {
    const e = validar(form);
    setErros(e);
    if (Object.keys(e).length > 0) return;
    const filtros = filtrosDoFormulario(form);
    previewRef.current?.abort();
    const controller = new AbortController();
    previewRef.current = controller;
    setCarregandoPreview(true);
    setErroPreview(null);
    reportsApi
      .dados(filtros, controller.signal)
      .then((dados) => {
        setPreview({ filtros, dados });
        window.requestAnimationFrame(() => previewSecaoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const campos = errosPorCampo(err);
        if (Object.keys(campos).length > 0) setErros(campos);
        setErroPreview(mensagemDeErro(err, 'Não foi possível carregar o relatório.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregandoPreview(false);
      });
  }

  const [statusHistorico, setStatusHistorico] = useState<'' | StatusRelatorio>('');
  const [pagina, setPagina] = useState(1);
  const [lista, setLista] = useState<ListaRelatorios | null>(null);
  const [erroLista, setErroLista] = useState<string | null>(null);
  const [carregandoLista, setCarregandoLista] = useState(true);
  const listaRef = useRef<AbortController | null>(null);

  const carregarHistorico = useCallback(() => {
    listaRef.current?.abort();
    const controller = new AbortController();
    listaRef.current = controller;
    setCarregandoLista(true);
    reportsApi
      .listar({ status: statusHistorico || undefined, pagina, porPagina: POR_PAGINA }, controller.signal)
      .then((res) => {
        setLista(res);
        setErroLista(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErroLista(mensagemDeErro(err, 'Não foi possível carregar o histórico.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregandoLista(false);
      });
  }, [statusHistorico, pagina]);

  useEffect(() => {
    carregarHistorico();
    return () => listaRef.current?.abort();
  }, [carregarHistorico]);

  async function exportar(filtros: FiltrosRelatorio, formato: FormatoRelatorio, origem: 'form' | 'preview') {
    setExportando(`${origem}-${formato}`);
    setAviso(null);
    let criado: Relatorio | null = null;
    try {
      criado = await reportsApi.gerar(filtros, formato);
      await reportsApi.baixar(criado);
      setAviso({
        variante: 'success',
        texto: `Relatório nº ${criado.id} gerado e baixado (${FORMATO_LABEL[formato]}). Ele fica aguardando a aprovação de um gestor.`,
      });
    } catch (err) {
      if (criado) {
        setAviso({
          variante: 'warning',
          texto: `O relatório nº ${criado.id} foi gerado, mas o download falhou (${mensagemDeErro(err)}). Use “Baixar” no histórico.`,
        });
      } else {
        const campos = errosPorCampo(err);
        if (Object.keys(campos).length > 0) setErros(campos);
        setAviso({ variante: 'danger', texto: mensagemDeErro(err, 'Não foi possível gerar o relatório.') });
      }
    } finally {
      setExportando(null);
      if (pagina !== 1) setPagina(1);
      else carregarHistorico();
    }
  }

  function gerarDoFormulario(e: FormEvent) {
    e.preventDefault();
    const v = validar(form);
    setErros(v);
    if (Object.keys(v).length > 0) return;
    void exportar(filtrosDoFormulario(form), form.formato, 'form');
  }

  const [baixando, setBaixando] = useState<number | null>(null);
  async function baixar(r: Relatorio) {
    setBaixando(r.id);
    setAviso(null);
    try {
      await reportsApi.baixar(r);
    } catch (err) {
      setAviso({ variante: 'danger', texto: mensagemDeErro(err, 'Não foi possível baixar o relatório.') });
    } finally {
      setBaixando(null);
    }
  }

  const [aprovando, setAprovando] = useState<Relatorio | null>(null);
  const [rejeitando, setRejeitando] = useState<Relatorio | null>(null);
  const [motivo, setMotivo] = useState('');
  const [erroMotivo, setErroMotivo] = useState<string | null>(null);
  const [erroDecisao, setErroDecisao] = useState<string | null>(null);
  const [decidindo, setDecidindo] = useState(false);

  async function confirmarAprovacao() {
    if (!aprovando) return;
    setDecidindo(true);
    setErroDecisao(null);
    try {
      const r = await reportsApi.aprovar(aprovando.id);
      setAprovando(null);
      setAviso({ variante: 'success', texto: `Relatório nº ${r.id} aprovado.` });
      carregarHistorico();
    } catch (err) {
      setErroDecisao(mensagemDeErro(err, 'Não foi possível aprovar o relatório.'));
    } finally {
      setDecidindo(false);
    }
  }

  async function confirmarRejeicao(e: FormEvent) {
    e.preventDefault();
    if (!rejeitando) return;
    const texto = motivo.trim();
    if (texto.length < 3) {
      setErroMotivo('Informe o motivo da rejeição.');
      return;
    }
    setDecidindo(true);
    setErroDecisao(null);
    try {
      const r = await reportsApi.rejeitar(rejeitando.id, texto);
      setRejeitando(null);
      setAviso({ variante: 'success', texto: `Relatório nº ${r.id} rejeitado.` });
      carregarHistorico();
    } catch (err) {
      const campos = errosPorCampo(err);
      if (campos.motivo) setErroMotivo(campos.motivo);
      else setErroDecisao(mensagemDeErro(err, 'Não foi possível rejeitar o relatório.'));
    } finally {
      setDecidindo(false);
    }
  }

  function abrirRejeicao(r: Relatorio) {
    setRejeitando(r);
    setMotivo('');
    setErroMotivo(null);
    setErroDecisao(null);
  }

  const ocupado = exportando !== null;

  return (
    <>
      <PageHeader title="Relatórios" subtitle="Gere, aprove e exporte relatórios financeiros" />

      <div className="page-stack">
        {aviso && (
          <Alert variant={aviso.variante} className="rel-aviso">
            {aviso.texto}
          </Alert>
        )}

        <div className="rel-topo">
          <Card title="Gerar relatório" className="rel-gerar">
            <form className="rel-form" onSubmit={gerarDoFormulario} noValidate aria-label="Gerar relatório">
              <Select
                label="Tipo de relatório"
                options={TIPOS_RELATORIO}
                value={form.tipo}
                onChange={(e) => alterar('tipo', e.target.value as TipoRelatorio)}
              />

              {aplica.periodo ? (
                <div className="rel-form__datas">
                  <Input
                    label="De"
                    type="date"
                    value={form.de}
                    max={form.ate || undefined}
                    error={erros.de}
                    onChange={(e) => alterar('de', e.target.value)}
                  />
                  <Input
                    label="Até"
                    type="date"
                    value={form.ate}
                    min={form.de || undefined}
                    error={erros.ate}
                    onChange={(e) => alterar('ate', e.target.value)}
                  />
                </div>
              ) : (
                <p className="rel-form__nota">
                  <Info size={16} aria-hidden="true" />
                  A projeção parte de hoje e cobre os próximos 90 dias (marcos de 30, 60 e 90 dias), com base no saldo atual e nas contas em
                  aberto.
                </p>
              )}

              {aplica.tipoMovimentacao && (
                <Select
                  label="Tipo de movimentação"
                  options={OPCOES_MOVIMENTACAO}
                  value={form.tipoMovimentacao}
                  onChange={(e) => alterar('tipoMovimentacao', e.target.value as Formulario['tipoMovimentacao'])}
                />
              )}

              {aplica.categoria && (
                <Select
                  label="Categoria"
                  options={opcoesCategoria}
                  value={form.categoriaId}
                  error={erros.categoriaId}
                  hint={erroCategorias ? 'Não foi possível carregar as categorias.' : undefined}
                  onChange={(e) => alterar('categoriaId', e.target.value)}
                />
              )}

              {aplica.contraparte && (
                <Input
                  label={aplica.rotuloContraparte}
                  value={form.contraparte}
                  maxLength={150}
                  placeholder="Todos"
                  error={erros.contraparte}
                  hint={
                    form.tipo === 'RECEITAS' || form.tipo === 'DESPESAS' || form.tipo === 'CATEGORIAS' || form.tipo === 'COMPARATIVO_MENSAL'
                      ? 'Busca na descrição da transação e no cliente/fornecedor das contas baixadas.'
                      : undefined
                  }
                  onChange={(e) => alterar('contraparte', e.target.value)}
                />
              )}

              {aplica.status && (
                <Select
                  label="Status da conta"
                  options={OPCOES_STATUS_CONTA}
                  value={form.status}
                  onChange={(e) => alterar('status', e.target.value as Formulario['status'])}
                />
              )}

              {!aplica.categoria && !aplica.contraparte && aplica.periodo && (
                <p className="rel-form__nota">
                  <Info size={16} aria-hidden="true" />
                  {form.tipo === 'DRE'
                    ? 'O DRE considera todas as transações do período, agrupadas por categoria.'
                    : 'O fluxo de caixa considera todas as transações; filtros de categoria e cliente/fornecedor não se aplicam.'}
                </p>
              )}

              {podeGerar && (
                <fieldset className="rel-formato">
                  <legend>Formato</legend>
                  {(['PDF', 'XLSX'] as const).map((f) => (
                    <label key={f} className="rel-formato__opcao">
                      <input type="radio" name="formato" value={f} checked={form.formato === f} onChange={() => alterar('formato', f)} />
                      {f === 'PDF' ? 'PDF' : 'Excel (.xlsx)'}
                    </label>
                  ))}
                </fieldset>
              )}

              {erros.geral && <p className="field__error">{erros.geral}</p>}

              <div className="rel-form__acoes">
                {podeGerar && (
                  <Button type="submit" block loading={exportando === `form-${form.formato}`} disabled={ocupado}>
                    Gerar relatório
                  </Button>
                )}
                <Button variant="outline" block onClick={preVisualizar} loading={carregandoPreview}>
                  <Eye size={18} aria-hidden="true" />
                  Pré-visualizar
                </Button>
              </div>
            </form>
          </Card>

          <Card
            flush
            className="rel-hist"
            title="Relatórios gerados"
            actions={
              <Select
                label="Filtrar por status"
                fieldClassName="rel-hist__filtro"
                options={OPCOES_STATUS_HISTORICO}
                value={statusHistorico}
                onChange={(e) => {
                  setStatusHistorico(e.target.value as '' | StatusRelatorio);
                  setPagina(1);
                }}
              />
            }
          >
            <Historico
              lista={lista}
              erro={erroLista}
              carregando={carregandoLista}
              baixando={baixando}
              onRecarregar={carregarHistorico}
              onBaixar={(r) => void baixar(r)}
              onAprovar={(r) => {
                setAprovando(r);
                setErroDecisao(null);
              }}
              onRejeitar={abrirRejeicao}
              onPagina={setPagina}
            />
          </Card>
        </div>

        <section ref={previewSecaoRef} aria-live="polite" aria-busy={carregandoPreview}>
          {erroPreview && !carregandoPreview ? (
            <Card>
              <div className="tx-estado">
                <Alert variant="danger" title="Não foi possível carregar o relatório">
                  {erroPreview}
                </Alert>
                <Button variant="secondary" onClick={preVisualizar}>
                  <RefreshCw size={18} aria-hidden="true" />
                  Tentar novamente
                </Button>
              </div>
            </Card>
          ) : carregandoPreview && !preview ? (
            <Card>
              <div className="tx-estado" role="status">
                <span className="full-status__spinner" aria-hidden="true" />
                Calculando o relatório…
              </div>
            </Card>
          ) : preview ? (
            <PreVisualizacao
              dados={preview.dados}
              podeExportar={podeGerar}
              exportando={exportando}
              ocupado={ocupado}
              onExportar={(formato) => void exportar(preview.filtros, formato, 'preview')}
            />
          ) : null}
        </section>
      </div>

      <ConfirmDialog
        open={aprovando !== null}
        title="Aprovar relatório"
        confirmLabel="Aprovar"
        confirmVariant="primary"
        loading={decidindo}
        error={erroDecisao}
        onConfirm={() => void confirmarAprovacao()}
        onCancel={() => setAprovando(null)}
      >
        <p>
          Aprovar <strong className="dialog__destaque">{aprovando?.titulo}</strong> (nº {aprovando?.id}), gerado por {aprovando?.geradoPor.nome}?
          A decisão não pode ser desfeita.
        </p>
      </ConfirmDialog>

      <Modal
        open={rejeitando !== null}
        title="Rejeitar relatório"
        description={rejeitando ? `${rejeitando.titulo} (nº ${rejeitando.id}), gerado por ${rejeitando.geradoPor.nome}` : undefined}
        busy={decidindo}
        onClose={() => setRejeitando(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejeitando(null)} disabled={decidindo}>
              Cancelar
            </Button>
            <Button variant="danger" type="submit" form="form-rejeicao" loading={decidindo}>
              Rejeitar relatório
            </Button>
          </>
        }
      >
        <form id="form-rejeicao" onSubmit={(e) => void confirmarRejeicao(e)} noValidate>
          <Textarea
            label="Motivo da rejeição"
            required
            maxLength={500}
            value={motivo}
            error={erroMotivo ?? undefined}
            hint="O motivo fica visível no histórico para quem gerou o relatório. A decisão não pode ser desfeita."
            onChange={(e) => {
              setMotivo(e.target.value);
              setErroMotivo(null);
            }}
          />
          {erroDecisao && (
            <Alert variant="danger" className="dialog__error">
              {erroDecisao}
            </Alert>
          )}
        </form>
      </Modal>
    </>
  );
}

interface HistoricoProps {
  lista: ListaRelatorios | null;
  erro: string | null;
  carregando: boolean;
  baixando: number | null;
  onRecarregar: () => void;
  onBaixar: (r: Relatorio) => void;
  onAprovar: (r: Relatorio) => void;
  onRejeitar: (r: Relatorio) => void;
  onPagina: (p: number) => void;
}

function Historico({ lista, erro, carregando, baixando, onRecarregar, onBaixar, onAprovar, onRejeitar, onPagina }: HistoricoProps) {
  const colunas = 4;
  let corpo: ReactNode;

  if (!lista && erro) {
    corpo = (
      <tr className="tx-linha-estado">
        <td colSpan={colunas}>
          <div className="tx-estado">
            <Alert variant="danger">{erro}</Alert>
            <Button variant="secondary" onClick={onRecarregar} disabled={carregando}>
              <RefreshCw size={18} aria-hidden="true" />
              Tentar novamente
            </Button>
          </div>
        </td>
      </tr>
    );
  } else if (!lista) {
    corpo = (
      <tr className="tx-linha-estado">
        <td colSpan={colunas}>
          <div className="tx-estado" role="status">
            <span className="full-status__spinner" aria-hidden="true" />
            Carregando relatórios…
          </div>
        </td>
      </tr>
    );
  } else if (lista.itens.length === 0) {
    corpo = (
      <tr className="tx-linha-estado">
        <td colSpan={colunas}>
          <div className="tx-estado">
            <Inbox size={32} className="tx-estado__icone" aria-hidden="true" />
            <p className="tx-estado__titulo">Nenhum relatório encontrado</p>
            <p>Os relatórios gerados aparecem aqui, com o status de aprovação.</p>
          </div>
        </td>
      </tr>
    );
  } else {
    corpo = lista.itens.map((r) => (
      <tr key={r.id}>
        <td className="tx-descricao">
          <span className="rel-titulo">{r.titulo}</span>
          <span className="rel-meta">
            {r.formato === 'PDF' ? <FileText size={14} aria-hidden="true" /> : <FileSpreadsheet size={14} aria-hidden="true" />}
            {FORMATO_LABEL[r.formato]} · {formatarDataHora(r.criadoEm)} · nº {r.id}
          </span>
        </td>
        <td>{r.geradoPor.nome}</td>
        <td>
          <div className="rel-status">
            <Badge variant={STATUS_BADGE[r.status]}>{STATUS_RELATORIO_LABEL[r.status]}</Badge>
            {r.decididoPor && r.decididoEm && (
              <span className="rel-status__detalhe">
                por {r.decididoPor.nome} em {formatarDataHora(r.decididoEm)}
              </span>
            )}
            {r.status === 'REJEITADO' && r.motivoRejeicao && (
              <span className="rel-status__detalhe rel-status__motivo">Motivo: {r.motivoRejeicao}</span>
            )}
          </div>
        </td>
        <td className="tx-col-acoes">
          <div className="rel-acoes">
            {r.podeDecidir && (
              <>
                <Button size="sm" onClick={() => onAprovar(r)} aria-label={`Aprovar ${r.titulo}`}>
                  <Check size={16} aria-hidden="true" />
                  Aprovar
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onRejeitar(r)} aria-label={`Rejeitar ${r.titulo}`}>
                  <X size={16} aria-hidden="true" />
                  Rejeitar
                </Button>
              </>
            )}
            {r.podeBaixar && (
              <button
                type="button"
                className="tx-acao"
                onClick={() => onBaixar(r)}
                disabled={baixando === r.id}
                aria-label={`Baixar ${r.titulo} (${FORMATO_LABEL[r.formato]})`}
              >
                <Download size={16} aria-hidden="true" />
                {baixando === r.id ? 'Baixando…' : 'Baixar'}
              </button>
            )}
          </div>
        </td>
      </tr>
    ));
  }

  return (
    <>
      {lista && erro && (
        <div className="rel-hist__aviso">
          <Alert variant="warning">Não foi possível atualizar agora ({erro}).</Alert>
        </div>
      )}
      <div className="tx-tabela-wrap">
        <table className={['tx-tabela', carregando && lista && 'tx-tabela--recarregando'].filter(Boolean).join(' ')} aria-busy={carregando}>
          <caption className="sr-only">Relatórios gerados, do mais recente para o mais antigo</caption>
          <thead>
            <tr>
              <th scope="col">Relatório</th>
              <th scope="col">Gerado por</th>
              <th scope="col">Status</th>
              <th scope="col" className="tx-col-acoes">
                Ações
              </th>
            </tr>
          </thead>
          <tbody>{corpo}</tbody>
        </table>
      </div>
      {lista && lista.total > 0 && (
        <div className="tx-rodape">
          <span className="text-muted">
            {lista.total} relatório{lista.total === 1 ? '' : 's'} · página {lista.pagina} de {lista.totalPaginas}
          </span>
          <div className="tx-paginacao">
            <Button variant="secondary" size="sm" disabled={lista.pagina <= 1 || carregando} onClick={() => onPagina(lista.pagina - 1)}>
              <ChevronLeft size={16} aria-hidden="true" />
              Anterior
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={lista.pagina >= lista.totalPaginas || carregando}
              onClick={() => onPagina(lista.pagina + 1)}
            >
              Próxima
              <ChevronRight size={16} aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

interface PreVisualizacaoProps {
  dados: RelatorioDados;
  podeExportar: boolean;
  exportando: string | null;
  ocupado: boolean;
  onExportar: (formato: FormatoRelatorio) => void;
}

function PreVisualizacao({ dados, podeExportar, exportando, ocupado, onExportar }: PreVisualizacaoProps) {
  const vazio = dados.secoes.every((s) => s.linhas.length === 0);
  return (
    <Card>
      <div className="rel-preview__cabecalho">
        <div>
          <h2 className="rel-preview__titulo">{dados.titulo}</h2>
          <ul className="rel-filtros" aria-label="Filtros aplicados">
            {dados.filtros.map((f) => (
              <li key={f.rotulo}>
                {f.rotulo}: {f.valor}
              </li>
            ))}
          </ul>
        </div>
        {podeExportar && (
          <div className="rel-preview__acoes">
            <Button variant="outline" onClick={() => onExportar('PDF')} loading={exportando === 'preview-PDF'} disabled={ocupado}>
              <FileText size={18} aria-hidden="true" />
              Exportar PDF
            </Button>
            <Button variant="outline" onClick={() => onExportar('XLSX')} loading={exportando === 'preview-XLSX'} disabled={ocupado}>
              <FileSpreadsheet size={18} aria-hidden="true" />
              Exportar Excel
            </Button>
          </div>
        )}
      </div>

      {dados.resumo.length > 0 && (
        <section className="rel-resumo" aria-label="Resumo">
          {dados.resumo.map((item) => (
            <article key={item.rotulo} className="db-kpi">
              <h3 className="db-kpi__rotulo">{item.rotulo}</h3>
              <p
                className={[
                  'db-kpi__valor',
                  item.tipo === 'moeda' && typeof item.valor === 'string' && Number(item.valor) < 0 && 'text-expense',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {celula(item.valor, item.tipo)}
              </p>
            </article>
          ))}
        </section>
      )}

      {vazio && (
        <p className="db-vazio db-vazio--inline">
          <Inbox size={20} aria-hidden="true" />
          Nenhum registro encontrado com esses filtros.
        </p>
      )}

      {dados.secoes.map((s) => (
        <TabelaSecao key={s.titulo} secao={s} />
      ))}

      {dados.notas.length > 0 && (
        <ul className="rel-notas">
          {dados.notas.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <p className="db-nota text-muted">
        Calculado em {formatarDataHora(dados.geradoEm)}. Ao gerar, os dados ficam congelados no relatório: o arquivo baixado depois (inclusive
        após a aprovação) terá exatamente estes números.
      </p>
    </Card>
  );
}

function TabelaSecao({ secao }: { secao: SecaoRelatorio }) {
  const alinhar = (tipo: TipoColuna) => (tipo === 'texto' ? undefined : 'tx-num');
  return (
    <section className="rel-secao" aria-label={secao.titulo}>
      <h3 className="rel-secao__titulo">{secao.titulo}</h3>
      {secao.linhas.length === 0 ? (
        <p className="rel-secao__vazio">Nenhum registro.</p>
      ) : (
        <div className="db-tabela-wrap">
          <table className="db-tabela">
            <caption className="sr-only">{secao.titulo}</caption>
            <thead>
              <tr>
                {secao.colunas.map((c) => (
                  <th key={c.chave} scope="col" className={alinhar(c.tipo)}>
                    {c.titulo}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {secao.linhas.map((l, i) => (
                <tr key={i} className={classeLinha(l)}>
                  {secao.colunas.map((c, j) =>
                    j === 0 ? (
                      <th key={c.chave} scope="row" className={alinhar(c.tipo)}>
                        {celula(l.valores[c.chave], c.tipo)}
                      </th>
                    ) : (
                      <td key={c.chave} className={alinhar(c.tipo)}>
                        {celula(l.valores[c.chave], c.tipo)}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
            {secao.total && (
              <tfoot>
                <tr>
                  {secao.colunas.map((c, j) => {
                    const valor = secao.total?.[c.chave];
                    const texto = valor === undefined ? '' : celula(valor, c.tipo);
                    return j === 0 ? (
                      <th key={c.chave} scope="row" className={alinhar(c.tipo)}>
                        {texto}
                      </th>
                    ) : (
                      <td key={c.chave} className={alinhar(c.tipo)}>
                        {texto}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </section>
  );
}
