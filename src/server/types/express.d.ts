import type { Perfil } from '@prisma/client';

export interface AuthUser {
  id: number;
  nome: string;
  email: string;
  perfil: Perfil;
  mfaAtivo: boolean;
  trocarSenha: boolean;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
    }
  }
}
