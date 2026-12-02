import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Mail, Lock, Eye, EyeOff, Loader2, ShoppingBag, Bike, Store, Package } from 'lucide-react';
import { motion } from 'framer-motion';
import { Logo, LogoAuth } from '@/components/Logo';
import { TurnstileChallenge } from '@/components/security/TurnstileChallenge';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetSignal, setCaptchaResetSignal] = useState(0);
  const { login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captchaToken) {
      setError('Conclua a verificação de segurança para continuar.');
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      await login(email, password, captchaToken);
      navigate(searchParams.get('return') === '/authorize-comzyra' ? '/authorize-comzyra' : '/');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao fazer login');
    } finally {
      setCaptchaToken(null);
      setCaptchaResetSignal(value => value + 1);
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex">

      {/* ── Painel esquerdo — form ── */}
      <div className="w-full lg:w-1/2 flex flex-col bg-background">

        {/* Top bar mobile */}
        <div className="flex items-center justify-between px-6 py-5 lg:px-10">
          <Logo size="sm" />
          <Link to="/register" className="text-xs font-medium text-muted-foreground hover:text-primary transition-colors">
            Criar conta →
          </Link>
        </div>

        {/* Form area */}
        <div className="flex-1 flex items-center justify-center px-6 lg:px-16 py-8">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="w-full max-w-sm"
          >
            <div className="mb-8">
              <h1 className="text-2xl font-bold text-foreground font-display">Bem-vindo de volta</h1>
              <p className="text-sm text-muted-foreground mt-1">Entre na sua conta para continuar</p>
            </div>

            {error && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-3 text-sm text-destructive"
                style={{ background: 'hsl(var(--destructive)/0.08)' }}
              >
                {error}
              </motion.div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-sm font-medium text-foreground">Email</Label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="email"
                    placeholder="seu@email.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    className="pl-10 h-11 rounded-xl focus-visible:ring-primary/30"
                    required
                    autoComplete="email"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between"><Label className="text-sm font-medium text-foreground">Senha</Label><Link to="/forgot-password" className="text-xs text-primary hover:underline">Recuperar senha</Link></div>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type={showPassword ? 'text' : 'password'}
                    placeholder="••••••••"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    className="pl-10 pr-10 h-11 rounded-xl focus-visible:ring-primary/30"
                    required
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <TurnstileChallenge
                action="login"
                onToken={setCaptchaToken}
                resetSignal={captchaResetSignal}
              />

              <Button
                type="submit"
                className="btn-brand w-full h-11 mt-2"
                disabled={isLoading || !captchaToken}
              >
                {isLoading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Entrando...</> : 'Entrar'}
              </Button>
            </form>

            <p className="mt-6 text-center text-sm text-muted-foreground">
              Não tem conta?{' '}
              <Link to="/register" className="font-semibold text-primary hover:underline">
                Cadastre-se grátis
              </Link>
            </p>
          </motion.div>
        </div>
      </div>

      {/* ── Painel direito — brand ── */}
      <div className="hidden lg:flex lg:w-1/2 gradient-brand relative overflow-hidden">
        {/* Padrão decorativo */}
        <div className="absolute inset-0 opacity-10">
          {[...Array(8)].map((_, i) => (
            <div
              key={i}
              className="absolute rounded-full border-2 border-white"
              style={{
                width: `${120 + i * 80}px`,
                height: `${120 + i * 80}px`,
                top: `calc(50% - ${(120 + i * 80) / 2}px)`,
                left: `calc(50% - ${(120 + i * 80) / 2}px)`,
              }}
            />
          ))}
        </div>

        <div className="relative z-10 flex flex-col items-center justify-center w-full p-14 text-white">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.2, duration: 0.5 }}
            className="text-center max-w-sm"
          >
            {/* Logo */}
            <div className="flex justify-center mb-8">
              <LogoAuth />
            </div>

            <p className="text-white/80 text-base leading-relaxed mb-10">
              A plataforma completa que conecta lojas, entregadores e clientes em toda a cidade.
            </p>

            <div className="grid grid-cols-2 gap-3 text-left">
              {[
                { icon: ShoppingBag, title: 'Compras fáceis', desc: 'Peça de qualquer loja' },
                { icon: Bike,        title: 'Entrega rápida', desc: 'Rastreamento em tempo real' },
                { icon: Store,       title: '30+ categorias', desc: 'Todos os estabelecimentos' },
                { icon: Package,     title: 'Seguro',         desc: 'Código antifraude' },
              ].map((f, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.3 + i * 0.08 }}
                  className="rounded-2xl bg-white/10 backdrop-blur-sm p-4 ring-1 ring-white/20"
                >
                  <f.icon className="h-6 w-6 mb-2 text-white/90" />
                  <p className="text-sm font-semibold text-white">{f.title}</p>
                  <p className="text-xs text-white/65 mt-0.5">{f.desc}</p>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
