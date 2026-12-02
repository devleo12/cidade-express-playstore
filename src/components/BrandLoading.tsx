import { Logo } from "@/components/Logo";

/** Indicador de espera indeterminado; não simula percentual de transferência. */
export function BrandLoading({ label = "Carregando", compact = false }: { label?: string; compact?: boolean }) {
  return <div role="status" aria-live="polite" aria-label={label} className={`flex w-full flex-col items-center justify-center gap-3 ${compact ? "p-6" : "min-h-[45vh] p-8"}`}>
    <div className="ce-logo-loading motion-reduce:animate-none"><Logo compact size="lg" /></div>
    <p className="text-sm font-medium text-muted-foreground">{label}</p>
    <div className="h-1 w-32 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="ce-loading-stripe h-full w-1/3 rounded-full bg-primary motion-reduce:animate-none" /></div>
  </div>;
}
