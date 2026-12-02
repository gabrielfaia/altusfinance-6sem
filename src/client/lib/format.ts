const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatarMoeda(valor: string | number): string {
  const n = typeof valor === 'string' ? Number(valor) : valor;
  return moeda.format(Number.isFinite(n) ? n : 0);
}

export function formatarData(iso: string): string {
  const [ano, mes, dia] = iso.slice(0, 10).split('-');
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : iso;
}

// Sem passar por UTC, que mudaria o dia à noite.
export function dataLocalIso(d: Date): string {
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

export function hojeIso(): string {
  return dataLocalIso(new Date());
}

function doisDigitos(n: number): string {
  return String(n).padStart(2, '0');
}

function hora(d: Date): string {
  return `${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`;
}

export function formatarDataHora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${doisDigitos(d.getDate())}/${doisDigitos(d.getMonth() + 1)}/${d.getFullYear()} ${hora(d)}`;
}

export function formatarUltimoAcesso(iso: string | null, agora = new Date()): string {
  if (!iso) return 'Nunca acessou';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  const dia = dataLocalIso(d);
  if (dia === dataLocalIso(agora)) return `Hoje, ${hora(d)}`;
  const ontem = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - 1);
  if (dia === dataLocalIso(ontem)) return `Ontem, ${hora(d)}`;
  return formatarData(dia);
}

// Máximo aceito pela API: 12 dígitos inteiros + 2 decimais.
const MAX_DIGITOS = 14;

export function mascararValor(entrada: string): string {
  const digitos = entrada.replace(/\D/g, '').replace(/^0+/, '').slice(0, MAX_DIGITOS);
  if (!digitos) return '';
  const completo = digitos.padStart(3, '0');
  const inteiro = completo.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${inteiro},${completo.slice(-2)}`;
}

export function mascaraParaDecimal(mascara: string): string | null {
  if (!mascara) return null;
  return mascara.replace(/\./g, '').replace(',', '.');
}

export function decimalParaMascara(valor: string): string {
  const [inteiro = '', decimais = ''] = valor.split('.');
  return mascararValor(`${inteiro}${decimais.padEnd(2, '0').slice(0, 2)}`);
}
