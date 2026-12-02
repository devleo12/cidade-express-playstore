import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { TurnstileChallenge } from '@/components/security/TurnstileChallenge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetSignal, setCaptchaResetSignal] = useState(0);
  const [sending, setSending] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!captchaToken) return toast.error('Conclua a verificação de segurança.');
    setSending(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
      captchaToken,
    });
    setSending(false);
    setCaptchaToken(null);
    setCaptchaResetSignal(value => value + 1);
    if (error) return toast.error('Não foi possível enviar o link. Tente novamente em instantes.');
    toast.success('Se o email estiver cadastrado, você receberá o link para definir a senha.');
  };

  return <div className="min-h-screen grid place-items-center p-6"><form onSubmit={submit} className="w-full max-w-sm rounded-xl border bg-card p-6 space-y-4"><div><h1 className="text-xl font-bold">Recuperar senha</h1><p className="text-sm text-muted-foreground">Enviaremos um link seguro para o seu email.</p></div><div><Label>Email</Label><Input type="email" value={email} onChange={e=>setEmail(e.target.value)} required/></div><TurnstileChallenge action="password_reset" onToken={setCaptchaToken} resetSignal={captchaResetSignal} /><Button className="w-full" disabled={sending || !captchaToken}>Enviar link</Button><Button type="button" variant="ghost" className="w-full" asChild><Link to="/login">Voltar ao login</Link></Button></form></div>;
}
