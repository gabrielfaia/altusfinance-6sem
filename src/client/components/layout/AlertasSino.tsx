import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertCircle, Bell, CalendarClock } from 'lucide-react';
import { accountsApi, descreverPrazo, type AlertaItem, type Alertas } from '../../lib/accounts';
import { mensagemDeErro } from '../../lib/api';
import { formatarMoeda } from '../../lib/format';

const DIAS_ALERTA = 3;
const INTERVALO_MS = 3 * 60_000;
export const EVENTO_CONTAS_ALTERADAS = 'altus:contas-alteradas';

export function avisarContasAlteradas(): void {
  window.dispatchEvent(new Event(EVENTO_CONTAS_ALTERADAS));
}

function linkDoItem(item: AlertaItem, vencida: boolean): string {
  const p = new URLSearchParams({ tipo: item.tipo, status: vencida ? 'VENCIDO' : 'PENDENTE', busca: item.contraparte });
  return `/contas?${p.toString()}`;
}

function ListaAlertas({ titulo, itens, vencida, onNavigate }: { titulo: string; itens: AlertaItem[]; vencida: boolean; onNavigate: () => void }) {
  if (itens.length === 0) return null;
  const Icone = vencida ? AlertCircle : CalendarClock;
  return (
    <section className="sino__grupo" aria-label={titulo}>
      <h3 className={['sino__grupo-titulo', vencida && 'sino__grupo-titulo--vencida'].filter(Boolean).join(' ')}>
        <Icone size={16} aria-hidden="true" />
        {titulo}
      </h3>
      <ul className="sino__lista">
        {itens.map((item) => (
          <li key={item.id}>
            <Link to={linkDoItem(item, vencida)} className="sino__item" onClick={onNavigate}>
              <span className="sino__item-texto">
                <span className="sino__item-titulo">{item.descricao}</span>
                <span className="sino__item-sub">
                  {item.tipo === 'PAGAR' ? 'A pagar' : 'A receber'} · {item.contraparte}
                </span>
              </span>
              <span className="sino__item-lado">
                <strong>{formatarMoeda(item.valor)}</strong>
                <span className={vencida ? 'sino__prazo sino__prazo--vencida' : 'sino__prazo'}>{descreverPrazo(item.diasParaVencer)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AlertasSino() {
  const location = useLocation();
  const [alertas, setAlertas] = useState<Alertas | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);
  const painelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const botaoRef = useRef<HTMLButtonElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const carregar = useCallback(() => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    accountsApi
      .alertas(DIAS_ALERTA, controller.signal)
      .then((res) => {
        setAlertas(res);
        setErro(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setErro(mensagemDeErro(err, 'Não foi possível carregar os alertas.'));
      });
  }, []);

  useEffect(() => {
    carregar();
    setAberto(false);
  }, [location.pathname, location.search, carregar]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) carregar();
    }, INTERVALO_MS);
    const onVisivel = () => {
      if (!document.hidden) carregar();
    };
    window.addEventListener(EVENTO_CONTAS_ALTERADAS, carregar);
    document.addEventListener('visibilitychange', onVisivel);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(EVENTO_CONTAS_ALTERADAS, carregar);
      document.removeEventListener('visibilitychange', onVisivel);
      controllerRef.current?.abort();
    };
  }, [carregar]);

  useEffect(() => {
    if (!aberto) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setAberto(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAberto(false);
        botaoRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [aberto]);

  const total = alertas?.total ?? 0;
  const rotulo =
    total === 0
      ? 'Alertas de vencimento: nenhum'
      : `Alertas de vencimento: ${total} ${total === 1 ? 'conta' : 'contas'}`;

  return (
    <div className="sino" ref={wrapRef}>
      <button
        ref={botaoRef}
        type="button"
        className="sino__botao"
        aria-label={rotulo}
        title="Alertas de vencimento"
        aria-expanded={aberto}
        aria-controls={painelId}
        onClick={() => {
          setAberto((v) => !v);
          if (!aberto) carregar();
        }}
      >
        <Bell size={20} aria-hidden="true" />
        {total > 0 && (
          <span className={['sino__contador', (alertas?.vencidas.quantidade ?? 0) > 0 && 'sino__contador--vencida'].filter(Boolean).join(' ')} aria-hidden="true">
            {total > 99 ? '99+' : total}
          </span>
        )}
      </button>

      {aberto && (
        <div id={painelId} className="sino__painel" role="region" aria-label="Alertas de vencimento">
          <header className="sino__cabecalho">
            <h2 className="sino__titulo">Vencimentos</h2>
            {alertas && (
              <p className="sino__resumo">
                {alertas.vencidas.quantidade} {alertas.vencidas.quantidade === 1 ? 'vencida' : 'vencidas'} ·{' '}
                {alertas.aVencer.quantidade} nos próximos {alertas.dias} dias
              </p>
            )}
          </header>

          <div className="sino__corpo">
            {erro && <p className="sino__vazio sino__vazio--erro">{erro}</p>}
            {!erro && !alertas && (
              <p className="sino__vazio" role="status">
                Carregando…
              </p>
            )}
            {!erro && alertas && total === 0 && (
              <p className="sino__vazio">Nenhuma conta vencida ou vencendo nos próximos {alertas.dias} dias.</p>
            )}
            {!erro && alertas && (
              <>
                <ListaAlertas titulo="Vencidas" itens={alertas.vencidas.itens} vencida onNavigate={() => setAberto(false)} />
                <ListaAlertas
                  titulo={`Vencem nos próximos ${alertas.dias} dias`}
                  itens={alertas.aVencer.itens}
                  vencida={false}
                  onNavigate={() => setAberto(false)}
                />
                {(alertas.vencidas.quantidade > alertas.vencidas.itens.length || alertas.aVencer.quantidade > alertas.aVencer.itens.length) && (
                  <p className="sino__vazio">Há mais contas; veja a lista completa na tela Contas.</p>
                )}
              </>
            )}
          </div>

          <footer className="sino__rodape">
            <Link to="/contas?tipo=PAGAR&status=ABERTO" onClick={() => setAberto(false)}>
              Ver contas a pagar
            </Link>
            <Link to="/contas?tipo=RECEBER&status=ABERTO" onClick={() => setAberto(false)}>
              Ver contas a receber
            </Link>
          </footer>
        </div>
      )}
    </div>
  );
}
