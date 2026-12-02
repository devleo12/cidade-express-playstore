import { LegalPageLayout } from '@/components/LegalPageLayout';
import { LegalPdfDocument } from '@/components/LegalPdfDocument';

export default function TermsOfUse() {
  return (
    <LegalPageLayout title="Termos de Uso" subtitle="Versão 1.0, atualizada em 3 de novembro de 2026.">
      <LegalPdfDocument src="/documentos/termos-de-uso.pdf" label="Termos de Uso do Cidade Express" />
    </LegalPageLayout>
  );
}
