import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Ban, Check, Pencil, Plus, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { PageHeader } from '../components/layout/PageHeader';
import { Alert, Badge, Button, Card, ConfirmDialog, Input, Select } from '../components/ui';
import { ApiError, errosPorCampo, mensagemDeErro } from '../lib/api';
import { categoriesApi, type Categoria } from '../lib/categories';
import type { TipoMovimentacao } from '../types/domain';
import './transacoes.css';

const SECOES: Array<{ tipo: TipoMovimentacao; titulo: string }> = [
  { tipo: 'RECEITA', titulo: 'Categorias de receita' },
  { tipo: 'DESPESA', titulo: 'Categorias de despesa' },
];

export function CategoriasPage() {
  const [categorias, setCategorias] = useState<Categoria[] | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  const [aviso, setAviso] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const [novoNome, setNovoNome] = useState('');
  const [novoTipo, setNovoTipo] = useState<'' | TipoMovimentacao>('');
  const [errosNova, setErrosNova] = useState<{ nome?: string; tipo?: string }>({});

  const [editandoId, setEditandoId] = useState<number | null>(null);
  const [nomeEdicao, setNomeEdicao] = useState('');
  const [erroEdicao, setErroEdicao] = useState<string | null>(null);

  const [novaRegra, setNovaRegra] = useState<Record<number, string>>({});
  const [erroRegra, setErroRegra] = useState<Record<number, string>>({});

  const [paraExcluir, setParaExcluir] = useState<Categoria | null>(null);
  const [erroExclusao, setErroExclusao] = useState<string | null>(null);
  const [emUso, setEmUso] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setErroCarga(null);
    categoriesApi
      .listar({ incluirInativas: true }, controller.signal)
      .then((res) => setCategorias(res.itens))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErroCarga(mensagemDeErro(err, 'Não foi possível carregar as categorias.'));
      });
    return () => controller.abort();
  }, [recarga]);

  const recarregar = () => setRecarga((n) => n + 1);

  function sucesso(mensagem: string) {
    setAviso(mensagem);
    setErroAcao(null);
    recarregar();
  }

  async function executar(chave: string, acao: () => Promise<void>) {
    setOcupado(chave);
    setErroAcao(null);
    setAviso(null);
    try {
      await acao();
    } finally {
      setOcupado(null);
    }
  }

  async function criarCategoria(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nome = novoNome.trim();
    const erros: { nome?: string; tipo?: string } = {};
    if (nome.length < 2) erros.nome = 'Informe o nome da categoria (mínimo de 2 caracteres).';
    if (!novoTipo) erros.tipo = 'Selecione o tipo.';
    setErrosNova(erros);
    if (erros.nome || erros.tipo || !novoTipo) return;

    await executar('nova', async () => {
      try {
        await categoriesApi.criar(nome, novoTipo);
        setNovoNome('');
        sucesso(`Categoria “${nome}” criada.`);
      } catch (err) {
        const campos = errosPorCampo(err);
        setErrosNova({ nome: campos.nome ?? (err instanceof ApiError && err.status === 409 ? err.message : undefined), tipo: campos.tipo });
        if (!campos.nome && !(err instanceof ApiError && err.status === 409)) setErroAcao(mensagemDeErro(err));
      }
    });
  }

  async function salvarNome(c: Categoria) {
    const nome = nomeEdicao.trim();
    if (nome.length < 2) {
      setErroEdicao('Informe o nome da categoria (mínimo de 2 caracteres).');
      return;
    }
    if (nome === c.nome) {
      setEditandoId(null);
      return;
    }
    await executar(`nome-${c.id}`, async () => {
      try {
        await categoriesApi.atualizar(c.id, { nome });
        setEditandoId(null);
        sucesso(`Categoria renomeada para “${nome}”.`);
      } catch (err) {
        setErroEdicao(errosPorCampo(err).nome ?? mensagemDeErro(err));
      }
    });
  }

  async function alternarAtiva(c: Categoria) {
    await executar(`ativa-${c.id}`, async () => {
      try {
        await categoriesApi.atualizar(c.id, { ativa: !c.ativa });
        sucesso(c.ativa ? `Categoria “${c.nome}” desativada.` : `Categoria “${c.nome}” reativada.`);
      } catch (err) {
        setErroAcao(mensagemDeErro(err));
      }
    });
  }

  async function adicionarRegra(event: FormEvent<HTMLFormElement>, c: Categoria) {
    event.preventDefault();
    const palavra = (novaRegra[c.id] ?? '').trim();
    if (palavra.length < 3) {
      setErroRegra((e) => ({ ...e, [c.id]: 'A palavra-chave deve ter ao menos 3 caracteres.' }));
      return;
    }
    await executar(`regra-${c.id}`, async () => {
      try {
        const regra = await categoriesApi.criarRegra(c.id, palavra);
        setNovaRegra((r) => ({ ...r, [c.id]: '' }));
        setErroRegra((e) => ({ ...e, [c.id]: '' }));
        sucesso(`Regra “${regra.palavraChave}” adicionada a ${c.nome}.`);
      } catch (err) {
        const doCampo = err instanceof ApiError && err.status === 400 ? errosPorCampo(err).palavraChave : undefined;
        const mensagem = doCampo ?? mensagemDeErro(err);
        setErroRegra((e) => ({ ...e, [c.id]: mensagem }));
      }
    });
  }

  async function removerRegra(c: Categoria, regraId: number, palavra: string) {
    await executar(`regra-del-${regraId}`, async () => {
      try {
        await categoriesApi.excluirRegra(c.id, regraId);
        sucesso(`Regra “${palavra}” removida de ${c.nome}.`);
      } catch (err) {
        setErroAcao(mensagemDeErro(err));
      }
    });
  }

  function abrirExclusao(c: Categoria) {
    setErroExclusao(null);
    setEmUso(false);
    setParaExcluir(c);
  }

  async function confirmarExclusao() {
    const c = paraExcluir;
    if (!c) return;
    await executar(`excluir-${c.id}`, async () => {
      try {
        if (emUso) {
          // Alternativa oferecida após o 409: desativar.
          await categoriesApi.atualizar(c.id, { ativa: false });
          setParaExcluir(null);
          sucesso(`Categoria “${c.nome}” desativada.`);
          return;
        }
        await categoriesApi.excluir(c.id);
        setParaExcluir(null);
        sucesso(`Categoria “${c.nome}” excluída.`);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'CATEGORY_IN_USE') {
          setEmUso(c.ativa);
          setErroExclusao(err.message);
        } else {
          setErroExclusao(mensagemDeErro(err));
        }
      }
    });
  }

  const back = (
    <Link to="/transacoes" className="icon-link">
      <ArrowLeft size={16} aria-hidden="true" />
      Voltar para Transações
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Categorias e regras"
        subtitle="Organize as categorias e as palavras-chave da categorização automática"
        back={back}
      />

      <div className="page-stack">
        {aviso && <Alert variant="success">{aviso}</Alert>}
        {erroAcao && <Alert variant="danger">{erroAcao}</Alert>}

        <Card title="Nova categoria">
          <form className="cat-nova" onSubmit={criarCategoria} noValidate>
            <Input
              label="Nome"
              required
              maxLength={80}
              placeholder="Ex.: Manutenção"
              value={novoNome}
              onChange={(e) => {
                setNovoNome(e.target.value);
                setErrosNova((er) => ({ ...er, nome: undefined }));
              }}
              error={errosNova.nome}
            />
            <Select
              label="Tipo"
              required
              placeholder="Selecione"
              options={[
                { value: 'RECEITA', label: 'Receita' },
                { value: 'DESPESA', label: 'Despesa' },
              ]}
              value={novoTipo}
              onChange={(e) => {
                setNovoTipo(e.target.value as '' | TipoMovimentacao);
                setErrosNova((er) => ({ ...er, tipo: undefined }));
              }}
              error={errosNova.tipo}
            />
            <Button type="submit" loading={ocupado === 'nova'} className="cat-nova__botao">
              <Plus size={18} aria-hidden="true" />
              Adicionar categoria
            </Button>
          </form>
          <p className="cat-ajuda text-muted">
            A categorização automática procura as palavras-chave na descrição da transação, sem diferenciar maiúsculas e
            acentos. Ex.: a palavra “fornecedor” classifica “Pagamento fornecedor Papelaria Central”.
          </p>
        </Card>

        {erroCarga && (
          <Card>
            <div className="tx-estado">
              <Alert variant="danger">{erroCarga}</Alert>
              <Button variant="secondary" onClick={recarregar}>
                <RefreshCw size={18} aria-hidden="true" />
                Tentar novamente
              </Button>
            </div>
          </Card>
        )}

        {!categorias && !erroCarga && (
          <Card>
            <div className="tx-estado" role="status">
              <span className="full-status__spinner" aria-hidden="true" />
              Carregando categorias…
            </div>
          </Card>
        )}

        {categorias &&
          SECOES.map((secao) => {
            const lista = categorias.filter((c) => c.tipo === secao.tipo);
            return (
              <Card key={secao.tipo} title={secao.titulo} flush className="cat-secao">
                {lista.length === 0 ? (
                  <p className="cat-vazio text-muted">Nenhuma categoria cadastrada.</p>
                ) : (
                  <ul className="cat-lista">
                    {lista.map((c) => {
                      const editando = editandoId === c.id;
                      const regraInputId = `regra-${c.id}`;
                      return (
                        <li key={c.id} className={['cat-item', !c.ativa && 'cat-item--inativa'].filter(Boolean).join(' ')}>
                          <div className="cat-item__topo">
                            {editando ? (
                              <form
                                className="cat-item__renomear"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void salvarNome(c);
                                }}
                              >
                                <Input
                                  label={`Novo nome para ${c.nome}`}
                                  fieldClassName="cat-item__renomear-campo"
                                  value={nomeEdicao}
                                  maxLength={80}
                                  autoFocus
                                  onChange={(e) => {
                                    setNomeEdicao(e.target.value);
                                    setErroEdicao(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') setEditandoId(null);
                                  }}
                                  error={erroEdicao ?? undefined}
                                />
                                <Button type="submit" size="sm" loading={ocupado === `nome-${c.id}`}>
                                  <Check size={16} aria-hidden="true" />
                                  Salvar
                                </Button>
                                <Button size="sm" variant="secondary" onClick={() => setEditandoId(null)}>
                                  Cancelar
                                </Button>
                              </form>
                            ) : (
                              <div className="cat-item__info">
                                <h3 className="cat-item__nome">{c.nome}</h3>
                                {!c.ativa && <Badge variant="warning">Desativada</Badge>}
                                <span className="text-muted cat-item__contagem">
                                  {c.totalTransacoes} {c.totalTransacoes === 1 ? 'transação' : 'transações'}
                                </span>
                              </div>
                            )}

                            {!editando && (
                              <div className="cat-item__acoes">
                                <button
                                  type="button"
                                  className="tx-acao"
                                  onClick={() => {
                                    setEditandoId(c.id);
                                    setNomeEdicao(c.nome);
                                    setErroEdicao(null);
                                  }}
                                  aria-label={`Renomear ${c.nome}`}
                                >
                                  <Pencil size={16} aria-hidden="true" />
                                  Renomear
                                </button>
                                <button
                                  type="button"
                                  className="tx-acao"
                                  disabled={ocupado === `ativa-${c.id}`}
                                  onClick={() => void alternarAtiva(c)}
                                  aria-label={`${c.ativa ? 'Desativar' : 'Reativar'} ${c.nome}`}
                                >
                                  {c.ativa ? <Ban size={16} aria-hidden="true" /> : <RotateCcw size={16} aria-hidden="true" />}
                                  {c.ativa ? 'Desativar' : 'Reativar'}
                                </button>
                                <button
                                  type="button"
                                  className="tx-acao tx-acao--perigo"
                                  onClick={() => abrirExclusao(c)}
                                  aria-label={`Excluir ${c.nome}`}
                                >
                                  <Trash2 size={16} aria-hidden="true" />
                                  Excluir
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="cat-regras">
                            <span className="cat-regras__rotulo" id={`${regraInputId}-rotulo`}>
                              Palavras-chave:
                            </span>
                            {c.regras.length === 0 ? (
                              <span className="text-muted">nenhuma</span>
                            ) : (
                              <ul className="cat-regras__lista" aria-labelledby={`${regraInputId}-rotulo`}>
                                {c.regras.map((r) => (
                                  <li key={r.id} className="cat-chip">
                                    {r.palavraChave}
                                    <button
                                      type="button"
                                      className="cat-chip__remover"
                                      aria-label={`Remover palavra-chave ${r.palavraChave}`}
                                      disabled={ocupado === `regra-del-${r.id}`}
                                      onClick={() => void removerRegra(c, r.id, r.palavraChave)}
                                    >
                                      <X size={14} aria-hidden="true" />
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          {c.ativa && (
                            <form className="cat-regras__nova" onSubmit={(e) => void adicionarRegra(e, c)} noValidate>
                              <label htmlFor={regraInputId} className="sr-only">
                                Nova palavra-chave para {c.nome}
                              </label>
                              <input
                                id={regraInputId}
                                className="field__control cat-regras__input"
                                placeholder="Nova palavra-chave"
                                maxLength={80}
                                value={novaRegra[c.id] ?? ''}
                                aria-invalid={erroRegra[c.id] ? true : undefined}
                                aria-describedby={erroRegra[c.id] ? `${regraInputId}-erro` : undefined}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  setNovaRegra((r) => ({ ...r, [c.id]: v }));
                                  setErroRegra((er) => ({ ...er, [c.id]: '' }));
                                }}
                              />
                              <Button type="submit" size="sm" variant="outline" loading={ocupado === `regra-${c.id}`}>
                                <Plus size={16} aria-hidden="true" />
                                Adicionar
                              </Button>
                              {erroRegra[c.id] && (
                                <p id={`${regraInputId}-erro`} className="field__error cat-regras__erro" role="alert">
                                  {erroRegra[c.id]}
                                </p>
                              )}
                            </form>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            );
          })}
      </div>

      <ConfirmDialog
        open={paraExcluir !== null}
        title={emUso ? 'Categoria em uso' : 'Excluir categoria?'}
        confirmLabel={emUso ? 'Desativar categoria' : 'Excluir categoria'}
        confirmVariant={emUso ? 'dark' : 'danger'}
        loading={paraExcluir !== null && ocupado === `excluir-${paraExcluir.id}`}
        error={erroExclusao}
        onConfirm={() => void confirmarExclusao()}
        onCancel={() => setParaExcluir(null)}
      >
        {paraExcluir && !emUso && (
          <p>
            A categoria <strong className="dialog__destaque">{paraExcluir.nome}</strong> e suas palavras-chave serão excluídas.
            Só é possível excluir categorias sem transações.
          </p>
        )}
        {paraExcluir && emUso && <p>Desativada, ela deixa de aparecer em novos lançamentos, mas o histórico é mantido.</p>}
      </ConfirmDialog>
    </>
  );
}
