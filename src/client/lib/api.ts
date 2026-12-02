const BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
const DEFAULT_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export interface RequestOptions extends Omit<RequestInit, 'body' | 'headers'> {
  headers?: Record<string, string>;
  query?: Query;
  body?: unknown;
  timeoutMs?: number;
}

function buildUrl(path: string, query?: Query): string {
  const url = `${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.append(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

interface ErrorPayload {
  error?: { code?: string; message?: string; details?: unknown; requestId?: string };
  message?: string;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { payload } = await enviar(path, options, 'application/json');
  return payload as T;
}

async function enviar(
  path: string,
  options: RequestOptions,
  accept: string,
): Promise<{ response: Response; payload: unknown }> {
  const { query, body, timeoutMs = DEFAULT_TIMEOUT_MS, headers, signal, ...init } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
  if (signal) {
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      ...init,
      credentials: 'include',
      headers: {
        Accept: accept,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    const isTimeout = err instanceof DOMException && err.name === 'TimeoutError';
    throw new ApiError(
      0,
      isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      isTimeout
        ? 'O servidor demorou para responder. Tente novamente.'
        : 'Não foi possível conectar ao servidor. Verifique sua conexão.',
    );
  } finally {
    clearTimeout(timer);
  }

  const isJson = response.headers.get('content-type')?.includes('application/json');
  const payload: unknown = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    if (response.status === 401 && !path.replace(/^\/+/, '').startsWith('auth/')) unauthorizedHandler?.();
    const p = (payload ?? {}) as ErrorPayload;
    throw new ApiError(
      response.status,
      p.error?.code ?? `HTTP_${response.status}`,
      p.error?.message ?? p.message ?? 'Ocorreu um erro inesperado. Tente novamente.',
      p.error?.details,
      p.error?.requestId,
    );
  }

  return { response, payload };
}

function nomeDoArquivo(disposicao: string | null, padrao: string): string {
  if (!disposicao) return padrao;
  const estendido = /filename\*=UTF-8''([^;]+)/i.exec(disposicao);
  if (estendido?.[1]) {
    try {
      return decodeURIComponent(estendido[1]);
    } catch {
      // segue para o filename simples
    }
  }
  const simples = /filename="?([^";]+)"?/i.exec(disposicao);
  return simples?.[1] ?? padrao;
}

export async function baixarArquivo(path: string, nomePadrao: string, options: Omit<RequestOptions, 'method' | 'body'> = {}): Promise<string> {
  const { response, payload } = await enviar(path, { timeoutMs: 60_000, ...options, method: 'GET' }, '*/*');
  // JSON já foi lido por `enviar`; o corpo não pode ser lido duas vezes.
  const blob =
    payload !== null && response.headers.get('content-type')?.includes('application/json')
      ? new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      : await response.blob();
  const nome = nomeDoArquivo(response.headers.get('content-disposition'), nomePadrao);

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return nome;
}

export const api = {
  get: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'DELETE' }),
};

export function errosPorCampo(err: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!(err instanceof ApiError) || !Array.isArray(err.details)) return result;
  for (const item of err.details as unknown[]) {
    if (item && typeof item === 'object' && 'campo' in item && 'mensagem' in item) {
      const { campo, mensagem } = item as { campo: unknown; mensagem: unknown };
      if (typeof campo === 'string' && typeof mensagem === 'string' && !(campo in result)) result[campo] = mensagem;
    }
  }
  return result;
}

export function mensagemDeErro(err: unknown, padrao = 'Ocorreu um erro inesperado. Tente novamente.'): string {
  return err instanceof ApiError ? err.message : padrao;
}
