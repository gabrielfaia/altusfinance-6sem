// Busca sem acentos sobre a coluna buscaNormalizada (preenchida por gatilho no banco).
export function normalizarBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

export function filtroBuscaNormalizada(busca: string): { buscaNormalizada: { contains: string } } {
  return { buscaNormalizada: { contains: normalizarBusca(busca) } };
}
