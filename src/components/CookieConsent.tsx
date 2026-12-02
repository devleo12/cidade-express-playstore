import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Cookie, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

const STORAGE_KEY = 'cidade-express-cookie-consent-v1';
export const COOKIE_PREFERENCES_EVENT = 'cidade-express:open-cookie-preferences';

type Consent = { version: 1; necessary: true; analytics: boolean; marketing: boolean; updatedAt: string };

function readConsent(): Consent | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as Consent | null;
    return parsed?.version === 1 ? parsed : null;
  } catch {
    return null;
  }
}

export function openCookiePreferences() {
  window.dispatchEvent(new Event(COOKIE_PREFERENCES_EVENT));
}

export function CookieConsent() {
  const [visible, setVisible] = useState(false);
  const [options, setOptions] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);

  useEffect(() => {
    const saved = readConsent();
    if (saved) {
      setAnalytics(saved.analytics);
      setMarketing(saved.marketing);
    } else {
      const timer = window.setTimeout(() => setVisible(true), 650);
      return () => window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    const open = () => { const saved = readConsent(); setAnalytics(Boolean(saved?.analytics)); setMarketing(Boolean(saved?.marketing)); setOptions(true); setVisible(true); };
    window.addEventListener(COOKIE_PREFERENCES_EVENT, open);
    return () => window.removeEventListener(COOKIE_PREFERENCES_EVENT, open);
  }, []);

  const save = (next: { analytics: boolean; marketing: boolean }) => {
    const consent: Consent = { version: 1, necessary: true, ...next, updatedAt: new Date().toISOString() };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(consent));
    window.dispatchEvent(new CustomEvent('cidade-express:cookie-consent-changed', { detail: consent }));
    setAnalytics(next.analytics);
    setMarketing(next.marketing);
    setVisible(false);
    setOptions(false);
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.aside
          initial={{ opacity: 0, y: 80, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 50, scale: .97 }}
          transition={{ type: 'spring', stiffness: 280, damping: 28 }}
          className="fixed bottom-4 left-4 right-4 z-[100] mx-auto max-w-2xl overflow-hidden rounded-3xl border bg-card/95 shadow-2xl shadow-black/20 backdrop-blur-xl sm:bottom-6"
          aria-live="polite"
        >
          <div className="h-1 bg-gradient-to-r from-primary via-amber-400 to-primary" />
          <div className="p-5 sm:p-6">
            <button onClick={() => setVisible(false)} className="absolute right-4 top-5 rounded-full p-1.5 text-muted-foreground hover:bg-muted" aria-label="Fechar aviso de cookies"><X className="h-4 w-4" /></button>
            <div className="flex gap-4 pr-8">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><Cookie className="h-6 w-6" /></span>
              <div><h2 className="text-lg font-bold">Sua privacidade, suas escolhas</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">Usamos armazenamento essencial para o sistema funcionar. Cookies opcionais só serão ativados com sua escolha.</p></div>
            </div>

            <AnimatePresence initial={false}>
              {options && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                  <div className="mt-5 space-y-3 border-t pt-5">
                    <Preference title="Necessários" description="Sessão, segurança, carrinho, tema e sua própria decisão de cookies." checked disabled />
                    <Preference title="Análise" description="Ajuda a entender, de forma agregada, como o sistema é utilizado." checked={analytics} onCheckedChange={setAnalytics} />
                    <Preference title="Marketing" description="Permite medir campanhas e personalizar comunicações, se esses recursos forem utilizados." checked={marketing} onCheckedChange={setMarketing} />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              <Button variant="ghost" className="sm:mr-auto" onClick={() => setOptions(v => !v)}><SlidersHorizontal className="mr-2 h-4 w-4" />{options ? 'Ocultar opções' : 'Opções'}</Button>
              <Button variant="outline" onClick={() => save({ analytics: false, marketing: false })}>Somente necessários</Button>
              <Button onClick={() => options ? save({ analytics, marketing }) : save({ analytics: true, marketing: true })}>{options ? 'Salvar escolhas' : 'Aceitar todos'}</Button>
            </div>
            <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Saiba mais na <Link className="underline hover:text-primary" to="/privacidade">Política de Privacidade</Link>.</p>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function Preference({ title, description, checked, disabled, onCheckedChange }: { title: string; description: string; checked: boolean; disabled?: boolean; onCheckedChange?: (value: boolean) => void }) {
  return <div className="flex items-center justify-between gap-4 rounded-2xl border bg-background/70 p-4"><div><h3 className="text-sm font-semibold">{title}</h3><p className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</p></div><Switch aria-label={`Cookies ${title}`} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} /></div>;
}
