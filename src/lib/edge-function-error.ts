import {
  FunctionsFetchError,
  FunctionsHttpError,
  FunctionsRelayError,
} from '@supabase/supabase-js';

type EdgeErrorPayload = {
  error?: unknown;
  message?: unknown;
  msg?: unknown;
};

export function messageFromEdgePayload(payload: unknown): string | null {
  if (typeof payload === 'string' && payload.trim()) return payload.trim();
  if (!payload || typeof payload !== 'object') return null;
  const body = payload as EdgeErrorPayload;
  for (const value of [body.error, body.message, body.msg]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

export async function edgeFunctionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    if (error.context.status === 401 || error.context.status === 403) {
      return 'Sua sessão expirou ou não é mais válida. Entre novamente para continuar.';
    }
    try {
      const payload = await error.context.json();
      return messageFromEdgePayload(payload) || fallback;
    } catch {
      return fallback;
    }
  }
  if (error instanceof FunctionsRelayError) {
    return 'O serviço está temporariamente indisponível. Tente novamente em instantes.';
  }
  if (error instanceof FunctionsFetchError) {
    return 'Não foi possível conectar ao serviço. Confira sua internet e tente novamente.';
  }
  if (error instanceof Error && error.message && error.message !== 'Edge Function returned a non-2xx status code') {
    return error.message;
  }
  return fallback;
}
