import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Logo } from '@/components/Logo';

export function LegalPageLayout({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-gradient-to-b from-primary/5 via-background to-background px-4 py-8 text-foreground sm:px-6 sm:py-12">
      <article className="mx-auto max-w-4xl overflow-hidden rounded-3xl border bg-card shadow-xl shadow-primary/5">
        <header className="border-b bg-muted/30 p-6 sm:p-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Link to="/" aria-label="Voltar ao início"><Logo size="lg" /></Link>
            <Link className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-primary" to="/">
              <ArrowLeft className="h-4 w-4" /> Voltar ao sistema
            </Link>
          </div>
          <h1 className="mt-8 text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{subtitle}</p>
        </header>
        <div className="space-y-8 p-6 leading-7 sm:p-10 [&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_h2]:text-xl [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:text-muted-foreground">
          {children}
        </div>
        <footer className="flex flex-wrap gap-x-5 gap-y-2 border-t bg-muted/20 px-6 py-5 text-xs text-muted-foreground sm:px-10">
          <Link to="/privacidade">Privacidade</Link>
          <Link to="/lgpd">LGPD</Link>
          <Link to="/termos">Termos de uso</Link>
          <Link to="/excluir-conta">Excluir conta</Link>
        </footer>
      </article>
    </main>
  );
}
