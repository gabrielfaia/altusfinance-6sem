export function normalizarTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface RegraCandidata {
  id: number;
  palavraChave: string;
  prioridade: number;
}

// Desempate: maior prioridade, palavra-chave mais longa, menor id.
export function escolherRegra<R extends RegraCandidata>(descricao: string, regras: readonly R[]): R | null {
  const texto = normalizarTexto(descricao);
  if (!texto) return null;

  let melhor: R | null = null;
  for (const regra of regras) {
    if (!regra.palavraChave || !texto.includes(regra.palavraChave)) continue;
    if (
      !melhor ||
      regra.prioridade > melhor.prioridade ||
      (regra.prioridade === melhor.prioridade &&
        (regra.palavraChave.length > melhor.palavraChave.length ||
          (regra.palavraChave.length === melhor.palavraChave.length && regra.id < melhor.id)))
    ) {
      melhor = regra;
    }
  }
  return melhor;
}
