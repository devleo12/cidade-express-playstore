import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ArrowRight, KeyRound, Loader2, LogIn, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { isStrongPassword, passwordPolicyMessage } from '@/lib/password-policy';
import {
  clearPasswordRecoveryIntent,
  hasPasswordRecoveryIntent,
  hasPasswordRecoveryParameters,
  markPasswordRecovery,
} from '@/lib/password-recovery';

type RecoveryStatus = 'checking' | 'choice' | 'editing' | 'invalid';

export default function ResetPassword() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<RecoveryStatus>('checking');
  const [linkError, setLinkError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    const recoveryFromUrl = hasPasswordRecoveryParameters(window.location.href);

    const prepareRecoverySession = async () => {
      try {
        let { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        let validatedFromLink = false;

        if (recoveryFromUrl) {
          const url = new URL(window.location.href);
          const code = url.searchParams.get('code');
          const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
          const accessToken = hash.get('access_token');
          const refreshToken = hash.get('refresh_token');

          if (code) {
            const exchanged = await supabase.auth.exchangeCodeForSession(code);
            if (exchanged.error) throw exchanged.error;
            validatedFromLink = true;
          } else if (accessToken && refreshToken) {
            const established = await supabase.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken,
            });
            if (established.error) throw established.error;
            validatedFromLink = true;
          }
          ({ data, error } = await supabase.auth.getSession());
          if (error) throw error;
        }

        const session = data.session;
        if (!session || (!validatedFromLink && !hasPasswordRecoveryIntent(session.user.id))) {
          throw new Error('Este link é inválido, expirou ou não foi aberto a partir do e-mail de recuperação.');
        }

        markPasswordRecovery(session.user.id);
        window.history.replaceState({}, document.title, '/reset-password');
        if (active) setStatus('choice');
      } catch (error) {
        if (!active) return;
        clearPasswordRecoveryIntent();
        setLinkError(error instanceof Error ? error.message : 'Não foi possível validar este link.');
        setStatus('invalid');
      }
    };

    void prepareRecoverySession();
    return () => { active = false; };
  }, []);

  const continueWithoutChanging = () => {
    clearPasswordRecoveryIntent();
    navigate('/', { replace: true });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (status !== 'editing') return;
    if (!isStrongPassword(password)) return toast.error(passwordPolicyMessage);
    if (password !== confirm) return toast.error('As senhas não coincidem.');
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (!error) await supabase.auth.signOut({ scope: 'others' }).catch(() => undefined);
    setSaving(false);
    if (error) {
      if (error.message.toLowerCase().includes('session')) {
        clearPasswordRecoveryIntent();
        setLinkError('A sessão deste link expirou. Solicite um novo e-mail para definir a senha.');
        setStatus('invalid');
        return;
      }
      return toast.error('Não foi possível alterar a senha. Tente novamente.');
    }
    clearPasswordRecoveryIntent();
    toast.success('Senha alterada com sucesso. As outras sessões foram encerradas.');
    navigate('/', { replace: true });
  };

  return (
    <div className="min-h-screen grid place-items-center bg-muted/30 p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border bg-card p-5 shadow-sm sm:p-7">
        {status === 'checking' && (
          <div className="space-y-3 text-center">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
            <h1 className="text-xl font-bold">Validando link seguro</h1>
            <p className="text-sm text-muted-foreground">Aguarde enquanto confirmamos sua solicitação de recuperação.</p>
          </div>
        )}

        {status === 'choice' && (
          <div className="space-y-5">
            <div className="space-y-2 text-center">
              <ShieldCheck className="mx-auto h-10 w-10 text-primary" />
              <h1 className="text-xl font-bold">Link de recuperação validado</h1>
              <p className="text-sm text-muted-foreground">Escolha se deseja alterar sua senha agora ou entrar na conta sem alterá-la.</p>
            </div>
            <Button className="w-full justify-between" onClick={() => setStatus('editing')}>
              <span className="flex items-center gap-2"><KeyRound className="h-4 w-4" />Alterar minha senha</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
            <Button variant="outline" className="w-full justify-between" onClick={continueWithoutChanging}>
              <span className="flex items-center gap-2"><LogIn className="h-4 w-4" />Entrar sem alterar agora</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
            <p className="text-center text-xs text-muted-foreground">Por segurança, este acesso temporário só é aceito quando iniciado pelo link enviado ao seu e-mail.</p>
          </div>
        )}

        {status === 'editing' && (
          <form onSubmit={submit} className="space-y-4">
            <div>
              <h1 className="text-xl font-bold">Definir nova senha</h1>
              <p className="mt-1 text-sm text-muted-foreground">Crie uma senha forte e confirme-a antes de continuar.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-password">Nova senha</Label>
              <Input id="new-password" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required autoFocus />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-password">Confirmar nova senha</Label>
              <Input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} required />
            </div>
            <PasswordStrength password={password} />
            {confirm && password !== confirm && <p className="text-sm text-destructive">As senhas não coincidem.</p>}
            <Button className="w-full" disabled={saving || !isStrongPassword(password) || password !== confirm}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar nova senha
            </Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => setStatus('choice')} disabled={saving}>Voltar às opções</Button>
          </form>
        )}

        {status === 'invalid' && (
          <div className="space-y-4">
            <h1 className="text-xl font-bold">Link indisponível</h1>
            <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{linkError}</p>
            <p className="text-sm text-muted-foreground">Solicite um novo link de recuperação para continuar com segurança.</p>
            <Button type="button" className="w-full" asChild><Link to="/forgot-password">Solicitar novo link</Link></Button>
            <Button type="button" variant="outline" className="w-full" asChild><Link to="/login">Voltar ao login</Link></Button>
          </div>
        )}
      </div>
    </div>
  );
}
