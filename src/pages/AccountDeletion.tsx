import { Link } from 'react-router-dom';
import { AccountDeletionDialog } from '@/components/AccountDeletionDialog';
import { LegalPageLayout } from '@/components/LegalPageLayout';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth-context';

const deletionEmail = 'mailto:contato@idenweb.com.br?subject=Solicita%C3%A7%C3%A3o%20de%20exclus%C3%A3o%20de%20conta%20-%20Cidade%20Express&body=Informe%20o%20e-mail%20e%20o%20telefone%20cadastrados.%20N%C3%A3o%20envie%20senha.';

export default function AccountDeletion() {
  const { isAuthenticated } = useAuth();
  return (
    <LegalPageLayout title="Exclusão de conta e dados" subtitle="Canal público e área autenticada para encerrar a conta do Cidade Express.">
      <section className="space-y-3"><h2>O que acontece</h2><p>Após a confirmação, seu acesso é encerrado e os dados pessoais que não precisam mais ser tratados são apagados ou anonimizados. Informações fiscais, financeiras, antifraude e de transações podem permanecer protegidas pelo prazo exigido em lei ou necessário à defesa de direitos.</p></section>
      <section className="space-y-3"><h2>Antes de continuar</h2><ul><li>Conclua pedidos, entregas, repasses e solicitações em andamento.</li><li>Salve os comprovantes que desejar conservar.</li><li>A exclusão da conta é irreversível e exige confirmação da senha.</li></ul></section>
      {isAuthenticated ? <div className="rounded-2xl border border-destructive/25 bg-destructive/5 p-5"><h2 className="text-destructive">Área autenticada</h2><p className="my-3">Você está conectado e pode iniciar a exclusão segura agora.</p><AccountDeletionDialog /></div> : <div className="rounded-2xl border bg-muted/30 p-5"><h2>Não consegue entrar?</h2><p className="my-3">Solicite pelo mesmo e-mail cadastrado. A equipe confirmará sua identidade; nunca envie sua senha.</p><Button asChild><a href={deletionEmail}>Solicitar por e-mail</a></Button></div>}
      <p className="text-sm">Veja também a <Link to="/privacidade">Política de Privacidade</Link> e seus <Link to="/lgpd">direitos previstos na LGPD</Link>.</p>
    </LegalPageLayout>
  );
}
