import { Badge } from '../ui';
import { SITUACAO_INFO, descreverPercentual, tomBarra, type ProgressoMeta, type SituacaoMeta } from '../../lib/goals';
import './metas.css';

export function BadgeSituacao({ situacao }: { situacao: SituacaoMeta }) {
  const info = SITUACAO_INFO[situacao];
  const Icone = info.icone;
  return (
    <Badge variant={info.variante} className="mt-badge" title={info.descricao}>
      <Icone size={14} aria-hidden="true" />
      {info.label}
    </Badge>
  );
}

export function BarraProgresso({ progresso, rotulo, compacta = false }: { progresso: ProgressoMeta; rotulo: string; compacta?: boolean }) {
  const p = progresso.percentual;
  const largura = p === null ? 0 : Math.min(100, Math.max(0, p));
  const texto = descreverPercentual(progresso);
  const situacao = SITUACAO_INFO[progresso.situacao].label;
  const valorTexto = texto ? `${texto}, ${situacao}` : situacao;

  return (
    <div
      className={['mt-barra', `mt-barra--${tomBarra(progresso.situacao)}`, compacta && 'mt-barra--compacta'].filter(Boolean).join(' ')}
      role="progressbar"
      aria-label={rotulo}
      aria-valuemin={0}
      aria-valuemax={p === null ? 100 : Math.max(100, Math.round(p))}
      aria-valuenow={p === null ? undefined : Math.round(p)}
      aria-valuetext={valorTexto}
    >
      <span className="mt-barra__preenchimento" style={{ width: `${largura}%` }} />
      {p !== null && p > 100 && <span className="mt-barra__excesso" aria-hidden="true" />}
    </div>
  );
}
