import { LegalPageLayout } from '@/components/LegalPageLayout';
import { LegalPdfDocument } from '@/components/LegalPdfDocument';

export default function MerchantTerms() {
  return (
    <LegalPageLayout title="Termos de Adesão do Lojista" subtitle="Condições aplicáveis às empresas parceiras. Versão 1.0, de 3 de novembro de 2026.">
      <LegalPdfDocument src="/documentos/termos-de-adesao-lojista.pdf" label="Termos de Adesão do Lojista Parceiro" />
    </LegalPageLayout>
  );
}
