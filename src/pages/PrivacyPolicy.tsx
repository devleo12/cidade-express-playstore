import { LegalPageLayout } from '@/components/LegalPageLayout';
import { LegalPdfDocument } from '@/components/LegalPdfDocument';

export default function PrivacyPolicy() {
  return (
    <LegalPageLayout title="Política de Privacidade" subtitle="Versão atualizada em 3 de novembro de 2026.">
      <LegalPdfDocument src="/documentos/politica-de-privacidade.pdf" label="Política de Privacidade do Cidade Express" />
    </LegalPageLayout>
  );
}
