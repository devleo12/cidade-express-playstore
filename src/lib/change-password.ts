import type { SupabaseClient } from '@supabase/supabase-js';
import { isStrongPassword, passwordPolicyMessage } from './password-policy';

export function validatePasswordChange(current: string, next: string, confirm: string): string | null {
  if (!current || !next || !confirm) return 'Preencha todos os campos.';
  if (next === current) return 'A nova senha deve ser diferente da atual.';
  if (!isStrongPassword(next)) return passwordPolicyMessage;
  if (next !== confirm) return 'As senhas não conferem.';
  return null;
}

/** Only official Auth APIs receive passwords. The verification session is isolated in memory and revoked immediately. */
export async function changePassword(auth: SupabaseClient['auth'], verifier: SupabaseClient['auth'], current: string, next: string, captchaToken: string) {
  const { data: { user }, error } = await auth.getUser();
  if (error || !user?.email) throw new Error('Sua sessão expirou. Entre novamente.');
  const verification = await verifier.signInWithPassword({
    email: user.email!, password: current, options: { captchaToken },
  });
  if (verification.error || !verification.data.session || verification.data.user?.id !== user.id) {
    if (verification.data.session) await verifier.signOut({ scope: 'local' });
    throw new Error(verification.error?.status === 429
      ? 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'
      : 'Não foi possível confirmar a senha atual. Confira a senha e a verificação de segurança.');
  }
  // Revoke only the ephemeral verification session, preserving the original session.
  await verifier.signOut({ scope: 'local' });
  // Field spelling follows the installed auth-js UserAttributes contract.
  const result = await auth.updateUser({ password: next, current_password: current });
  if (result.error) {
    const code = result.error.code;
    if (code === 'invalid_credentials' || code === 'current_password_invalid') throw new Error('Senha atual incorreta.');
    if (code === 'same_password') throw new Error('A nova senha deve ser diferente da atual.');
    if (code === 'weak_password') throw new Error(passwordPolicyMessage);
    if (result.error.status === 429) throw new Error('Muitas tentativas. Aguarde alguns minutos e tente novamente.');
    if (code === 'reauthentication_needed' || code === 'reauthentication_not_valid') throw new Error('Entre novamente para confirmar sua identidade e repita a alteração.');
    throw new Error('Não foi possível alterar a senha. Confira a senha atual e sua conexão.');
  }
  // Supabase tokens already issued expire at JWT expiry; refresh sessions are revoked.
  try {
    const revoked = await auth.signOut({ scope: 'others' });
    return { otherSessionsRevoked: !revoked.error };
  } catch { return { otherSessionsRevoked: false }; }
}
