import { createClient } from '@supabase/supabase-js';

const runtimeConfig = window.__CIDADE_EXPRESS_CONFIG__;
// Estes dois valores são públicos por definição (URL e chave anon/publishable).
// Mantê-los como fallback evita indisponibilidade se o config.js for removido,
// publicado na pasta errada ou servido desatualizado por cache/CDN.
const DEFAULT_SUPABASE_URL = 'https://emfaildhgfmjqvznktmy.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVtZmFpbGRoZ2ZtanF2em5rdG15Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMyNDYzNDUsImV4cCI6MjA4ODgyMjM0NX0.H8FO6IGbmThnuhG0QvHgvFl9JdKf75_-xLIUmG76ZOc';
const configuredUrl = (import.meta.env.VITE_SUPABASE_URL || runtimeConfig?.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim();
const configuredKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || runtimeConfig?.SUPABASE_PUBLISHABLE_KEY || DEFAULT_SUPABASE_PUBLISHABLE_KEY).trim();

export const isSupabaseConfigured = Boolean(configuredUrl && configuredKey);
const SUPABASE_URL = configuredUrl || 'https://configuration-required.invalid';
const SUPABASE_PUBLISHABLE_KEY = configuredKey || 'configuration-required';

function requestTimeoutMs(input: RequestInfo | URL): number {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/auth/v1/')) return 45_000;
  if (url.includes('/functions/v1/')) return 55_000;
  return 30_000;
}

async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const upstream = init?.signal;
  const timeoutMs = requestTimeoutMs(input);
  const abortFromUpstream = () => {
    if (!controller.signal.aborted) {
      controller.abort(upstream?.reason || new DOMException('Requisição cancelada.', 'AbortError'));
    }
  };

  if (upstream?.aborted) abortFromUpstream();
  else upstream?.addEventListener('abort', abortFromUpstream, { once: true });

  const timeout = window.setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort(new DOMException(`Tempo limite de ${timeoutMs / 1000}s excedido.`, 'TimeoutError'));
    }
  }, timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeout);
    upstream?.removeEventListener('abort', abortFromUpstream);
  }
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    // Os links de recuperação são emitidos pela Edge Function com tokens no
    // fragmento da URL. Esse fluxo precisa ser implicit para que o navegador
    // converta o link em sessão antes de updateUser.
    flowType: 'implicit',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    storage: localStorage,
    storageKey: 'cidade-express-auth'
  },
  global: {
    // Preserva o signal do SDK e informa uma causa explícita ao abortar. Isso
    // evita o erro opaco "signal is aborted without reason" e impede requests
    // presos de se acumularem quando o banco estiver sob pressão de E/S.
    fetch: fetchWithTimeout,
  }
});

/** Ephemeral credential verification: never persists or broadcasts a login. */
export function createPasswordVerifier() {
  return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
