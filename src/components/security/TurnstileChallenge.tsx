import { useEffect, useRef } from 'react';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAFbyK8SMXLFtA0vQ';

interface TurnstileChallengeProps {
  action: 'signup' | 'login' | 'password_reset' | 'reauth';
  onToken: (token: string | null) => void;
  resetSignal?: number;
}

export function TurnstileChallenge({ action, onToken, resetSignal = 0 }: TurnstileChallengeProps) {
  const widgetRef = useRef<TurnstileInstance>();

  useEffect(() => {
    if (resetSignal > 0) widgetRef.current?.reset();
  }, [resetSignal]);

  return (
    <div className="min-h-[70px]" aria-label="Verificação de segurança">
      <Turnstile
        ref={widgetRef}
        siteKey={SITE_KEY}
        options={{ action, theme: 'auto', size: 'flexible', refreshExpired: 'auto' }}
        onSuccess={(token) => onToken(token)}
        onExpire={() => onToken(null)}
        onError={() => onToken(null)}
      />
      <p className="mt-1 text-xs text-muted-foreground">
        A verificação expira em poucos minutos. Se isso ocorrer, conclua o desafio novamente.
      </p>
    </div>
  );
}
