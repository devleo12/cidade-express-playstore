import { Download, ExternalLink } from 'lucide-react';

export function LegalPdfDocument({ src, label }: { src: string; label: string }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <a className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold !text-white shadow-sm" href={src} target="_blank" rel="noreferrer">
          <ExternalLink className="h-4 w-4" /> Abrir documento
        </a>
        <a className="inline-flex items-center gap-2 rounded-xl border bg-card px-4 py-2.5 text-sm font-semibold text-foreground" href={src} download>
          <Download className="h-4 w-4" /> Baixar PDF
        </a>
      </div>
      <div className="overflow-hidden rounded-2xl border bg-muted/30 shadow-sm">
        <object data={src} type="application/pdf" aria-label={label} className="h-[72dvh] min-h-[520px] w-full">
          <div className="p-6 text-sm text-muted-foreground">Seu navegador não exibiu o PDF. Use o botão “Abrir documento”.</div>
        </object>
      </div>
    </div>
  );
}
