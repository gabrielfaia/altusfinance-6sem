import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

export const SENHA_MIN = 10;
export const SENHA_MAX = 200;
export const BCRYPT_CUSTO = 12;

export const MSG_POLITICA_SENHA = `A senha deve ter ao menos ${SENHA_MIN} caracteres, com letras e números.`;

export function senhaAtendePolitica(senha: string): boolean {
  return senha.length >= SENHA_MIN && senha.length <= SENHA_MAX && /\p{L}/u.test(senha) && /\d/.test(senha);
}

export function novaSenhaSchema(mensagemObrigatoria = 'Informe a nova senha.') {
  return z
    .string({ required_error: mensagemObrigatoria, invalid_type_error: mensagemObrigatoria })
    .min(1, mensagemObrigatoria)
    .max(SENHA_MAX, 'Senha muito longa.')
    .refine(senhaAtendePolitica, MSG_POLITICA_SENHA);
}

// Sem caracteres ambíguos (0/O, 1/l/I): a senha é lida na tela e digitada pelo usuário.
const MAIUSCULAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MINUSCULAS = 'abcdefghijkmnopqrstuvwxyz';
const DIGITOS = '23456789';
const TODOS = MAIUSCULAS + MINUSCULAS + DIGITOS;
const TAMANHO_TEMPORARIA = 14;

function sortear(alfabeto: string): string {
  return alfabeto[randomInt(alfabeto.length)];
}

export function gerarSenhaTemporaria(): string {
  const chars = [sortear(MAIUSCULAS), sortear(MINUSCULAS), sortear(DIGITOS)];
  while (chars.length < TAMANHO_TEMPORARIA) chars.push(sortear(TODOS));
  // Fisher-Yates com randomInt (não deixa as 3 classes sempre no início)
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function hashSenha(senha: string): Promise<string> {
  return bcrypt.hash(senha, BCRYPT_CUSTO);
}
