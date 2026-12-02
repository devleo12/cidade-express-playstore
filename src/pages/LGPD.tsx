import { LegalPageLayout } from '@/components/LegalPageLayout';

export default function LGPD() {
  return (
    <LegalPageLayout title="LGPD e seus direitos" subtitle="Entenda como exercer os direitos previstos na Lei nº 13.709/2018. Última atualização: 2 de outubro de 2026.">
      <section className="space-y-3"><h2>Seus direitos como titular</h2><p>Você pode solicitar confirmação da existência de tratamento, acesso aos dados, correção, anonimização, bloqueio ou eliminação de dados desnecessários, portabilidade quando regulamentada, informação sobre compartilhamentos, oposição e revisão de decisões automatizadas, conforme as hipóteses legais.</p></section>
      <section className="space-y-3"><h2>Bases legais utilizadas</h2><p>Conforme a finalidade, o tratamento pode ocorrer para execução de contrato e procedimentos preliminares, cumprimento de obrigação legal ou regulatória, exercício regular de direitos, prevenção à fraude, proteção do crédito, legítimo interesse avaliado e consentimento quando ele for necessário.</p></section>
      <section className="space-y-3"><h2>Como fazer uma solicitação</h2><p>Use a área de perfil para corrigir seus dados ou solicitar a exclusão da conta. Para outros direitos, envie uma mensagem pelo suporte ou para <a href="mailto:contato@idenweb.com.br">contato@idenweb.com.br</a>, usando o e-mail cadastrado. Nunca envie sua senha.</p></section>
      <section className="space-y-3"><h2>Confirmação de identidade</h2><p>Podemos solicitar informações adicionais estritamente necessárias para confirmar a identidade do titular e impedir que terceiros obtenham ou excluam dados indevidamente.</p></section>
      <section className="space-y-3"><h2>Eliminação e retenção</h2><p>A exclusão da conta bloqueia o acesso e elimina ou anonimiza os dados que não precisam mais ser tratados. Registros fiscais, financeiros, antifraude, de transações e de exercício de direitos poderão ser mantidos pelo prazo legal aplicável, com acesso restrito.</p></section>
      <section className="space-y-3"><h2>Compartilhamento e transferência</h2><p>Dados podem ser processados por provedores de infraestrutura, autenticação, mapas e pagamentos. Quando houver processamento internacional, são adotadas medidas contratuais e técnicas compatíveis com a LGPD.</p></section>
      <section className="space-y-3"><h2>Autoridade Nacional</h2><p>Se entender que sua solicitação não foi adequadamente atendida, você também pode peticionar perante a Autoridade Nacional de Proteção de Dados, observados os canais e requisitos divulgados pela ANPD.</p></section>
    </LegalPageLayout>
  );
}
