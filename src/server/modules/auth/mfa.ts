import { randomInt } from 'node:crypto';
import { authenticator } from 'otplib';
import { toDataURL } from 'qrcode';
import { prisma } from '../../lib/prisma';
import { decryptSecret, encryptSecret, sha256Hex } from '../../lib/crypto';
import { MFA_ISSUER, QTD_CODIGOS_RECUPERACAO, TOTP_PASSO_SEGUNDOS } from './auth.constants';

// Aceita o passo anterior/seguinte (±30 s) para tolerar relógios dessincronizados.
authenticator.options = { window: 1, step: TOTP_PASSO_SEGUNDOS };

const aad = (userId: number) => `user:${userId}:mfa`;

export function gerarSegredoTotp(): string {
  return authenticator.generateSecret(20); // 160 bits (recomendação da RFC 4226)
}

export function cifrarSegredo(userId: number, segredo: string): string {
  return encryptSecret(segredo, aad(userId));
}

export function decifrarSegredo(userId: number, cifrado: string): string {
  return decryptSecret(cifrado, aad(userId));
}

export async function gerarQrCode(email: string, segredo: string): Promise<{ otpauthUrl: string; qrCodeDataUrl: string }> {
  const otpauthUrl = authenticator.keyuri(email, MFA_ISSUER, segredo);
  const qrCodeDataUrl = await toDataURL(otpauthUrl, { errorCorrectionLevel: 'M', margin: 1, width: 240 });
  return { otpauthUrl, qrCodeDataUrl };
}

// Impede reutilização: só aceita passos posteriores ao último aceito (atualização condicional atômica).
export async function validarTotp(userId: number, segredoCifrado: string, codigo: string): Promise<boolean> {
  const segredo = decifrarSegredo(userId, segredoCifrado);
  const delta = authenticator.checkDelta(codigo, segredo);
  if (delta === null) return false;

  const passo = Math.floor(Date.now() / 1000 / TOTP_PASSO_SEGUNDOS) + delta;
  const { count } = await prisma.user.updateMany({
    where: { id: userId, OR: [{ mfaUltimoPasso: null }, { mfaUltimoPasso: { lt: passo } }] },
    data: { mfaUltimoPasso: passo },
  });
  return count === 1;
}

// Sem caracteres ambíguos (0/O, 1/I/L).
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function normalizarCodigo(codigo: string): string {
  return codigo.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashCodigoRecuperacao(codigo: string): string {
  return sha256Hex(normalizarCodigo(codigo));
}

export function gerarCodigosRecuperacao(): string[] {
  const codigos = new Set<string>();
  while (codigos.size < QTD_CODIGOS_RECUPERACAO) {
    let bruto = '';
    for (let i = 0; i < 10; i += 1) bruto += ALFABETO[randomInt(ALFABETO.length)];
    codigos.add(`${bruto.slice(0, 5)}-${bruto.slice(5)}`);
  }
  return [...codigos];
}

export async function consumirCodigoRecuperacao(userId: number, codigo: string): Promise<number | null> {
  const { count } = await prisma.mfaRecoveryCode.updateMany({
    where: { usuarioId: userId, codigoHash: hashCodigoRecuperacao(codigo), usadoEm: null },
    data: { usadoEm: new Date() },
  });
  if (count !== 1) return null;
  return prisma.mfaRecoveryCode.count({ where: { usuarioId: userId, usadoEm: null } });
}
