/**
 * Autenticacao e autorizacao compartilhadas entre as Edge Functions.
 *
 * Antes desta camada, funcoes como `asaas` executavam qualquer acao com a
 * ASAAS_API_KEY da plataforma sem verificar quem chamava. Toda funcao que
 * toca dinheiro, dados de terceiros ou o service role deve passar por aqui.
 */

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

export type UserRole = 'client' | 'company' | 'courier' | 'admin';

export interface AuthContext {
  userId: string;
  email: string | null;
  role: UserRole;
  supabase: SupabaseClient;
}

export class AuthError extends Error {
  constructor(message: string, public status = 401) {
    super(message);
    this.name = 'AuthError';
  }
}

/** Cliente com service role — ignora RLS. Use apenas no servidor. */
export function serviceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) {
    throw new AuthError('SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY nao configurados', 500);
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * Valida o JWT do header Authorization e resolve o papel do usuario.
 * Lanca AuthError (401/403) quando invalido.
 */
export async function requireUser(req: Request): Promise<AuthContext> {
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (!token) throw new AuthError('Nao autenticado: header Authorization ausente', 401);

  const supabase = serviceClient();
  const { data, error } = await supabase.auth.getUser(token);

  if (error || !data?.user) throw new AuthError('Token invalido ou expirado', 401);

  const { data: profile } = await supabase
    .from('users')
    .select('user_type')
    .eq('id', data.user.id)
    .maybeSingle();

  return {
    userId: data.user.id,
    email: data.user.email ?? null,
    role: (profile?.user_type as UserRole) ?? 'client',
    supabase,
  };
}

/** Exige que o chamador tenha um dos papeis informados. */
export async function requireRole(req: Request, roles: UserRole[]): Promise<AuthContext> {
  const ctx = await requireUser(req);
  if (!roles.includes(ctx.role)) {
    throw new AuthError(
      `Acesso negado: requer papel ${roles.join(' ou ')} (voce e '${ctx.role}')`,
      403,
    );
  }
  return ctx;
}

/** Comparacao de strings em tempo constante — evita timing attacks em tokens/codigos. */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

/** Codigo numerico criptograficamente seguro (nao usar Math.random para antifraude). */
export function secureCode(digits = 6): string {
  const max = 10 ** digits;
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(bytes[0] % max).padStart(digits, '0');
}
