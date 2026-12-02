import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Eye, FileSearch, PencilLine, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Badge, Button, Card, Input, Modal, Select } from '../components/ui';
import { mensagemDeErro } from '../lib/api';
import {
  ACOES,
  ENTIDADE_LABEL,
  auditApi,
  ehObjeto,
  formatarValorCampo,
  registroDoLog,
  resumoAlteracoes,
  rotuloCampo,
  rotuloEntidade,
  type JsonValue,
  type ListaAuditoria,
  type LogAuditoria,
  type LogAuditoriaDetalhe,
} from '../lib/audit';
import { formatarData, formatarDataHora } from '../lib/format';
import { usersApi, type Usuario } from '../lib/users';
import { ACAO_LABEL, type AcaoAuditoria } from '../types/domain';
import './transacoes.css';
import './admin.css';

const POR_PAGINA = 20;

type Periodo = 'hoje' | '7d' | '30d' | 'mes' | 'todos' | 'personalizado';
const PERIODO_PADRAO: Periodo = '7d';
const OPCOES_PERIODO: Array<{ value: Periodo; label: string }> = [
  { value: 'hoje', label: 'Hoje' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: 'mes', label: 'Este mês' },
  { value: 'todos', label: 'Todo o período' },
  { value: 'personalizado', label: 'Personalizado…' },
];

function isPeriodo(v: string | null): v is Periodo {
  return OPCOES_PERIODO.some((o) => o.value === v);
}

function isAcao(v: string | null): v is AcaoAuditoria {
  return v !== null && v in ACAO_LABEL;
}

function diaLocal(iso: string, fim: boolean): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const d = fim
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999)
    : new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function intervalo(periodo: Periodo, de?: string, ate?: string): { de?: string; ate?: string } {
  const hoje = new Date();
  const inicioDias = (diasAtras: number) => new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - diasAtras).toISOString();
  switch (periodo) {
    case 'hoje':
      return { de: inicioDias(0) };
    case '7d':
      return { de: inicioDias(6) };
    case '30d':
      return { de: inicioDias(29) };
    case 'mes':
      return { de: new Date(hoje.getFullYear(), hoje.getMonth(), 1).toISOString() };
    case 'personalizado':
      return {
        de: de ? diaLocal(de, false)?.toISOString() : undefined,
        ate: ate ? diaLocal(ate, true)?.toISOString() : undefined,
      };
    default:
      return {};
  }
}

interface Filtros {
  usuarioId?: number;
  acao?: AcaoAuditoria;
  entidade?: string;
  busca?: string;
  periodo: Periodo;
  de?: string;
  ate?: string;
  pagina: number;
}

function lerFiltros(sp: URLSearchParams): Filtros {
  const usuarioId = Number(sp.get('usuarioId'));
  const acao = sp.get('acao');
  const periodo = sp.get('periodo');
  const de = sp.get('de');
  const ate = sp.get('ate');
  return {
    usuarioId: Number.isInteger(usuarioId) && usuarioId > 0 ? usuarioId : undefined,
    acao: isAcao(acao) ? acao : undefined,
    entidade: sp.get('entidade')?.trim() || undefined,
    busca: sp.get('busca')?.trim() || undefined,
    periodo: isPeriodo(periodo) ? periodo : PERIODO_PADRAO,
    de: de && diaLocal(de, false) ? de : undefined,
    ate: ate && diaLocal(ate, true) ? ate : undefined,
    pagina: Math.max(1, Math.floor(Number(sp.get('pagina'))) || 1),
  };
}

interface Rascunho {
  usuarioId: string;
  acao: '' | AcaoAuditoria;
  entidade: string;
  busca: string;
  periodo: Periodo;
  de: string;
  ate: string;
}

function rascunhoDe(f: Filtros): Rascunho {
  return {
    usuarioId: f.usuarioId ? String(f.usuarioId) : '',
    acao: f.acao ?? '',
    entidade: f.entidade ?? '',
    busca: f.busca ?? '',
    periodo: f.periodo,
    de: f.de ?? '',
    ate: f.ate ?? '',
  };
}

function nomeDoAutor(log: LogAuditoria): string {
  return log.usuario?.nome ?? 'desconhecido';
}

function DetalheLog({ id, onClose }: { id: number | null; onClose: () => void }) {
  const [log, setLog] = useState<LogAuditoriaDetalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (id === null) return;
    const controller = new AbortController();
    setLog(null);
    setErro(null);
    auditApi
      .obter(id, controller.signal)
      .then(setLog)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar o registro.'));
      });
    return () => controller.abort();
  }, [id, tentativa]);

  const linhas = useMemo(() => {
    if (!log) return [];
    const antes = ehObjeto(log.dadosAntes) ? log.dadosAntes : null;
    const depois = ehObjeto(log.dadosDepois) ? log.dadosDepois : null;
    if (!antes && !depois) return [];
    const chaves = [...new Set([...Object.keys(antes ?? {}), ...Object.keys(depois ?? {})])];
    const alterados = new Set(log.alteracoes.map((a) => a.campo));
    return chaves.map((campo) => ({
      campo,
      antes: antes ? (antes[campo] ?? null) : undefined,
      depois: depois ? (depois[campo] ?? null) : undefined,
      alterado: alterados.has(campo),
    }));
  }, [log]);

  const temAntes = log !== null && ehObjeto(log.dadosAntes);
  const temDepois = log !== null && ehObjeto(log.dadosDepois);

  function celula(campo: string, valor: JsonValue | undefined, existe: boolean) {
    if (!existe) return <span className="text-muted">–</span>;
    return formatarValorCampo(campo, valor);
  }

  return (
    <Modal
      open={id !== null}
      size="lg"
      title={log ? `${ACAO_LABEL[log.acao]} · ${registroDoLog(log)}` : 'Registro de auditoria'}
      onClose={onClose}
      footer={<Button onClick={onClose}>Fechar</Button>}
    >
      {!log && !erro && (
        <div className="tx-estado" role="status">
          <span className="full-status__spinner" aria-hidden="true" />
          Carregando registro…
        </div>
      )}
      {erro && (
        <div className="tx-estado">
          <Alert variant="danger">{erro}</Alert>
          <Button variant="secondary" onClick={() => setTentativa((n) => n + 1)}>
            <RefreshCw size={18} aria-hidden="true" />
            Tentar novamente
          </Button>
        </div>
      )}
      {log && (
        <>
          <dl className="aud-meta">
            <div>
              <dt>Data/hora</dt>
              <dd>{formatarDataHora(log.criadoEm)}</dd>
            </div>
            <div>
              <dt>Usuário</dt>
              <dd>
                {nomeDoAutor(log)}
                {log.usuarioEmail && <span className="text-muted aud-meta__sub">{log.usuarioEmail}</span>}
              </dd>
            </div>
            <div>
              <dt>Ação</dt>
              <dd>
                <Badge>{ACAO_LABEL[log.acao]}</Badge>
              </dd>
            </div>
            <div>
              <dt>Registro</dt>
              <dd>
                {rotuloEntidade(log.entidade)}
                {log.entidadeId && ` #${log.entidadeId}`}
                {log.descricao && <span className="text-muted aud-meta__sub">{log.descricao}</span>}
              </dd>
            </div>
            <div>
              <dt>IP</dt>
              <dd>{log.ip ?? '–'}</dd>
            </div>
            <div className="aud-meta__largo">
              <dt>Navegador</dt>
              <dd className="aud-meta__ua">{log.userAgent ?? '–'}</dd>
            </div>
          </dl>

          {linhas.length === 0 ? (
            <p className="text-muted">Este evento não registra dados de antes e depois.</p>
          ) : (
            <div className="tx-tabela-wrap aud-diff-wrap">
              <table className="aud-diff">
                <caption className="sr-only">Dados antes e depois da operação</caption>
                <thead>
                  <tr>
                    <th scope="col">Campo</th>
                    <th scope="col">Antes</th>
                    <th scope="col">Depois</th>
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((l) => (
                    <tr key={l.campo} className={l.alterado ? 'aud-diff__alterado' : undefined}>
                      <th scope="row">
                        <span className="aud-diff__campo">
                          {l.alterado && <PencilLine size={14} aria-hidden="true" />}
                          {rotuloCampo(l.campo)}
                        </span>
                        {l.alterado && <span className="sr-only"> (alterado)</span>}
                      </th>
                      <td className={l.alterado ? 'aud-diff__antes' : undefined}>{celula(l.campo, l.antes, temAntes)}</td>
                      <td className={l.alterado ? 'aud-diff__depois' : undefined}>{celula(l.campo, l.depois, temDepois)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {linhas.length > 0 && (
            <p className="text-muted aud-legenda">
              <PencilLine size={14} aria-hidden="true" /> Campos destacados foram alterados nesta operação.
            </p>
          )}

          {(temAntes || temDepois) && (
            <details className="aud-json">
              <summary>Ver dados completos (JSON)</summary>
              <div className="aud-json__grid">
                <div>
                  <p className="aud-json__titulo">Antes</p>
                  <pre>{temAntes ? JSON.stringify(log.dadosAntes, null, 2) : '–'}</pre>
                </div>
                <div>
                  <p className="aud-json__titulo">Depois</p>
                  <pre>{temDepois ? JSON.stringify(log.dadosDepois, null, 2) : '–'}</pre>
                </div>
              </div>
            </details>
          )}
        </>
      )}
    </Modal>
  );
}

export function AuditoriaPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filtros = useMemo(() => lerFiltros(searchParams), [searchParams]);

  const [rascunho, setRascunho] = useState<Rascunho>(() => rascunhoDe(filtros));
  const [erroFiltro, setErroFiltro] = useState<string | null>(null);

  const [dados, setDados] = useState<ListaAuditoria | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [detalheId, setDetalheId] = useState<number | null>(null);

  useEffect(() => {
    setRascunho(rascunhoDe(filtros));
    setErroFiltro(null);
  }, [filtros]);

  useEffect(() => {
    const controller = new AbortController();
    usersApi
      .listar({ porPagina: 100 }, controller.signal)
      .then((res) => setUsuarios([...res.itens].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))))
      .catch(() => {
        // Sem a lista, o filtro de usuário fica só com "Todos".
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setCarregando(true);
    setErro(null);
    const { de, ate } = intervalo(filtros.periodo, filtros.de, filtros.ate);
    auditApi
      .listar(
        {
          de,
          ate,
          usuarioId: filtros.usuarioId,
          acao: filtros.acao,
          entidade: filtros.entidade,
          busca: filtros.busca,
          pagina: filtros.pagina,
          porPagina: POR_PAGINA,
        },
        controller.signal,
      )
      .then(setDados)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar os registros de auditoria.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
    return () => controller.abort();
  }, [filtros, recarga]);

  function aplicarFiltros(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const r = rascunho;
    if (r.periodo === 'personalizado') {
      if (!r.de && !r.ate) {
        setErroFiltro('Informe ao menos uma das datas do período.');
        return;
      }
      if (r.de && r.ate && r.de > r.ate) {
        setErroFiltro('A data inicial deve ser anterior ou igual à data final.');
        return;
      }
    }
    setErroFiltro(null);

    const p = new URLSearchParams();
    if (r.usuarioId) p.set('usuarioId', r.usuarioId);
    if (r.acao) p.set('acao', r.acao);
    if (r.entidade) p.set('entidade', r.entidade);
    if (r.busca.trim()) p.set('busca', r.busca.trim());
    if (r.periodo !== PERIODO_PADRAO) p.set('periodo', r.periodo);
    if (r.periodo === 'personalizado') {
      if (r.de) p.set('de', r.de);
      if (r.ate) p.set('ate', r.ate);
    }
    setSearchParams(p);
    setRecarga((n) => n + 1); // "Filtrar" sem mudanças também recarrega
  }

  function irParaPagina(pagina: number) {
    const p = new URLSearchParams(searchParams);
    if (pagina > 1) p.set('pagina', String(pagina));
    else p.delete('pagina');
    setSearchParams(p);
  }

  const itens = dados?.itens ?? [];
  const descricaoPeriodo =
    filtros.periodo === 'personalizado'
      ? [filtros.de && `de ${formatarData(filtros.de)}`, filtros.ate && `até ${formatarData(filtros.ate)}`].filter(Boolean).join(' ')
      : OPCOES_PERIODO.find((o) => o.value === filtros.periodo)?.label;

  return (
    <>
      <PageHeader title="Logs de auditoria" subtitle="Registro das operações críticas · somente leitura · exclusivo do Administrador" />

      <div className="page-stack">
        <Card className="tx-filtros">
          <form className="aud-filtros" onSubmit={aplicarFiltros} role="search" aria-label="Filtrar registros de auditoria" noValidate>
            <Select
              label="Usuário"
              placeholder="Todos"
              options={usuarios.map((u) => ({ value: String(u.id), label: u.ativo ? u.nome : `${u.nome} (desativado)` }))}
              value={rascunho.usuarioId}
              onChange={(e) => setRascunho((r) => ({ ...r, usuarioId: e.target.value }))}
            />
            <Select
              label="Ação"
              placeholder="Todas"
              options={ACOES.map((a) => ({ value: a, label: ACAO_LABEL[a] }))}
              value={rascunho.acao}
              onChange={(e) => setRascunho((r) => ({ ...r, acao: e.target.value as Rascunho['acao'] }))}
            />
            <Select
              label="Período"
              options={OPCOES_PERIODO}
              value={rascunho.periodo}
              onChange={(e) => setRascunho((r) => ({ ...r, periodo: e.target.value as Periodo }))}
            />
            <Button type="submit" variant="outline" className="tx-filtros__submit aud-filtros__submit">
              Filtrar
            </Button>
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
            <Select
              label="Registro"
              placeholder="Todos"
              options={Object.entries(ENTIDADE_LABEL).map(([value, label]) => ({ value, label }))}
              value={rascunho.entidade}
              onChange={(e) => setRascunho((r) => ({ ...r, entidade: e.target.value }))}
            />
            <Input
              label="Buscar"
              type="search"
              placeholder="Descrição, e-mail ou nº do registro"
              maxLength={100}
              value={rascunho.busca}
              onChange={(e) => setRascunho((r) => ({ ...r, busca: e.target.value }))}
              fieldClassName="aud-filtros__busca"
            />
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
          <Card flush>
            <div className="tx-tabela-wrap">
              <table
                className={['tx-tabela', 'aud-tabela', carregando && dados && 'tx-tabela--recarregando'].filter(Boolean).join(' ')}
                aria-busy={carregando}
              >
                <caption className="sr-only">Registros de auditoria ({descricaoPeriodo})</caption>
                <thead>
                  <tr>
                    <th scope="col">Data/hora</th>
                    <th scope="col">Usuário</th>
                    <th scope="col">Ação</th>
                    <th scope="col">Registro</th>
                    <th scope="col">Antes → Depois</th>
                    <th scope="col" className="tx-col-acoes">
                      <span className="sr-only">Detalhes</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {!dados && carregando && (
                    <tr className="tx-linha-estado">
                      <td colSpan={6}>
                        <div className="tx-estado" role="status">
                          <span className="full-status__spinner" aria-hidden="true" />
                          Carregando registros…
                        </div>
                      </td>
                    </tr>
                  )}

                  {dados && dados.total === 0 && (
                    <tr className="tx-linha-estado">
                      <td colSpan={6}>
                        <div className="tx-estado">
                          <FileSearch size={40} aria-hidden="true" className="tx-estado__icone" />
                          <p className="tx-estado__titulo">Nenhum registro encontrado</p>
                          <p className="text-muted">Ajuste os filtros ou amplie o período ({descricaoPeriodo}).</p>
                          <Button variant="secondary" onClick={() => setSearchParams(new URLSearchParams({ periodo: 'todos' }))}>
                            Limpar filtros
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}

                  {dados && dados.total > 0 && itens.length === 0 && (
                    <tr className="tx-linha-estado">
                      <td colSpan={6}>
                        <div className="tx-estado">
                          <p className="text-muted">Esta página não existe mais.</p>
                          <Button variant="secondary" onClick={() => irParaPagina(1)}>
                            Ir para a primeira página
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}

                  {itens.map((log) => (
                    <tr key={log.id}>
                      <td className="aud-data">{formatarDataHora(log.criadoEm)}</td>
                      <td className={['aud-usuario', !log.usuario && 'text-muted'].filter(Boolean).join(' ')}>{nomeDoAutor(log)}</td>
                      <td className="aud-acao">
                        <Badge>{ACAO_LABEL[log.acao]}</Badge>
                      </td>
                      <td className="aud-registro">{registroDoLog(log)}</td>
                      <td className="aud-resumo">
                        <code>{resumoAlteracoes(log)}</code>
                      </td>
                      <td className="tx-col-acoes aud-ver">
                        <button
                          type="button"
                          className="tx-acao"
                          aria-label={`Ver detalhes: ${ACAO_LABEL[log.acao]} em ${registroDoLog(log)}, ${formatarDataHora(log.criadoEm)}`}
                          onClick={() => setDetalheId(log.id)}
                        >
                          <Eye size={16} aria-hidden="true" />
                          Detalhes
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {dados && dados.total > 0 && (
              <footer className="tx-rodape">
                <p className="text-muted" aria-live="polite">
                  {dados.total} {dados.total === 1 ? 'registro' : 'registros'} · {descricaoPeriodo}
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

        <p className="adm-nota">Os registros não podem ser editados nem excluídos pelos usuários do sistema.</p>
      </div>

      <DetalheLog id={detalheId} onClose={() => setDetalheId(null)} />
    </>
  );
}
