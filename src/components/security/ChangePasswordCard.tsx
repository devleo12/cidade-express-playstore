import { useRef, useState } from 'react';
import { Lock, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { createPasswordVerifier, supabase } from '@/integrations/supabase/client';
import { changePassword, validatePasswordChange } from '@/lib/change-password';
import { TurnstileChallenge } from './TurnstileChallenge';
import { Link } from 'react-router-dom';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/** Shared password change for every authenticated role. Verifies the existing password with Supabase Auth first. */
export function ChangePasswordCard() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const inFlight = useRef(false);
  const lastAttempt = useRef(0);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [challengeReset, setChallengeReset] = useState(0);
  const [feedback, setFeedback] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const validation = validatePasswordChange(current, next, confirm);
    if (validation) { setFeedback(validation); return toast.error(validation); }
    // UX throttle only. Auth server rate limits must also be enabled.
    if (Date.now() - lastAttempt.current < 10_000) {
      setFeedback('Aguarde alguns segundos antes de tentar novamente.');
      return;
    }
    if (!captchaToken) { setFeedback('Conclua a verificação de segurança.'); return; }
    lastAttempt.current = Date.now();
    inFlight.current = true;
    setFeedback('');
    setBusy(true);
    try {
      const { otherSessionsRevoked } = await changePassword(supabase.auth, createPasswordVerifier().auth, current, next, captchaToken);
      setFeedback(otherSessionsRevoked
        ? 'Senha alterada. As outras sessões foram encerradas; acessos já emitidos expiram no prazo da sessão.'
        : 'Senha alterada. Não foi possível encerrar as outras sessões. Entre em contato com o suporte.');
      setCurrent(''); setNext(''); setConfirm('');
      toast.success('Senha alterada com sucesso.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível alterar a senha.';
      setFeedback(message);
      toast.error(message);
    } finally {
      setCurrent(''); setNext(''); setConfirm('');
      setCaptchaToken(null);
      setChallengeReset(value => value + 1);
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2"><Lock className="h-5 w-5" />Segurança da conta</CardTitle>
      <CardDescription>Para alterar a senha, confirme sua senha atual e escolha uma nova senha forte.</CardDescription>
    </CardHeader>
    <CardContent>
      <form aria-busy={busy} onSubmit={submit} className="space-y-4" autoComplete="off">
        <div className="space-y-2"><Label htmlFor="security-current-password">Senha atual</Label><Input id="security-current-password" type="password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} required disabled={busy} /></div>
        <div className="space-y-2"><Label htmlFor="security-new-password">Nova senha</Label><Input id="security-new-password" type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} required disabled={busy} /></div>
        <PasswordStrength password={next} />
        <div className="space-y-2"><Label htmlFor="security-confirm-password">Confirme a nova senha</Label><Input id="security-confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} required disabled={busy} /></div>
        <TurnstileChallenge action="reauth" onToken={setCaptchaToken} resetSignal={challengeReset} />
        <p role="status" aria-live="polite" className="text-sm">{feedback}</p>
        <Link to="/tutoriais?assunto=senha" className="block text-sm text-primary underline">Como alterar minha senha?</Link>
        <Button type="submit" disabled={busy || !current || !next || !confirm || !captchaToken}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Alterar senha</Button>
      </form>
    </CardContent>
  </Card>;
}
