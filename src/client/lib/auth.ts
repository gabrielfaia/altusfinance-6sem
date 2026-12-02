import { api } from './api';
import type { AuthUser } from '../types/domain';

export type LoginResponse =
  | { mfaRequired: false; user: AuthUser }
  | { mfaRequired: true; mfaSetupRequired: boolean };

export interface MfaStatusResponse {
  mfaSetupRequired: boolean;
  email: string;
}

export interface MfaSetupResponse {
  secret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
}

export interface MfaActivateResponse {
  user: AuthUser;
  recoveryCodes: string[];
}

export interface MfaVerifyResponse {
  user: AuthUser;
  codigosRecuperacaoRestantes?: number;
}

export const authApi = {
  me: (signal?: AbortSignal) => api.get<{ user: AuthUser }>('/auth/me', { signal }),
  login: (email: string, senha: string, manterConectado: boolean) =>
    api.post<LoginResponse>('/auth/login', { email, senha, manterConectado }),
  logout: () => api.post<null>('/auth/logout'),
  mfaStatus: (signal?: AbortSignal) => api.get<MfaStatusResponse>('/auth/mfa/status', { signal }),
  mfaSetup: (signal?: AbortSignal) => api.post<MfaSetupResponse>('/auth/mfa/setup', undefined, { signal }),
  mfaActivate: (code: string) => api.post<MfaActivateResponse>('/auth/mfa/activate', { code }),
  mfaVerifyCode: (code: string) => api.post<MfaVerifyResponse>('/auth/mfa/verify', { code }),
  mfaVerifyRecovery: (recoveryCode: string) => api.post<MfaVerifyResponse>('/auth/mfa/verify', { recoveryCode }),
  trocarSenha: (senhaAtual: string, novaSenha: string) =>
    api.post<{ user: AuthUser }>('/auth/trocar-senha', { senhaAtual, novaSenha }),
};

// Mesma política do backend (lib/senha.ts).
export const SENHA_MIN = 10;
export const MSG_POLITICA_SENHA = `A senha deve ter ao menos ${SENHA_MIN} caracteres, com letras e números.`;

export function senhaAtendePolitica(senha: string): boolean {
  return senha.length >= SENHA_MIN && senha.length <= 200 && /\p{L}/u.test(senha) && /\d/.test(senha);
}
