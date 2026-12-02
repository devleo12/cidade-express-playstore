import UniversalCatalogManager from '@/components/integrations/UniversalCatalogManager';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeftRight, CalendarCheck, CheckCircle2, CreditCard, ExternalLink, Loader2, LockKeyhole, Plug, RefreshCw, ShieldCheck, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { integrationHubService, type ComzyraSubscription, type IntegrationProvider } from '@/services/integrationHubService';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import ComzyraCatalogManager from '@/components/integrations/ComzyraCatalogManager';
import ComzyraOperationsPanel from '@/components/integrations/ComzyraOperationsPanel';
import ComzyraSyncOverview from '@/components/integrations/ComzyraSyncOverview';

export default function IntegrationsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [provider, setProvider] = useState<IntegrationProvider | null>(null);
  const [subscription, setSubscription] = useState<ComzyraSubscription | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [showApiCheckout, setShowApiCheckout] = useState(false);
  const [products, setProducts] = useState<Array<{ id: string; nome: string; preco: number; estoque_atual?: number }>>([]);

  const load = async () => {
    setLoading(true);
    try {
      const [providers, plan] = await Promise.all([integrationHubService.status(), integrationHubService.subscriptionStatus()]);
      setProvider(providers.providers[0] || null);
      setSubscription(plan.subscription);
    }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao carregar integrações.'); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (searchParams.get('subscription') === 'return') {
      void run('refresh-plan', async () => {
        const result = await integrationHubService.refreshSubscription();
        setSubscription(result.subscription);
        if (result.subscription.entitled) toast.success('Pagamento confirmado. O módulo Comzyra API está ativo.');
        else toast.info('A assinatura ainda está sendo processada. Você pode atualizar o status em instantes.');
        await load();
      });
      setSearchParams({}, { replace:true });
      return;
    }
    const result = searchParams.get('result');
    if (!result) return;
    if (result === 'connected') toast.success('Comzyra conectado com segurança.');
    else toast.error(searchParams.get('message') || 'Não foi possível conectar o Comzyra.');
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const run = async (name: string, operation: () => Promise<void>) => {
    setBusy(name);
    try { await operation(); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Falha na integração.'); }
    finally { setBusy(''); }
  };

  const usesPro = provider?.accessSource === 'comzyra_pro';
  const usesExisting = usesPro || provider?.accessSource === 'comzyra_permanent';
  const entitled = usesPro ? !!provider?.entitled : (provider?.entitled ?? !!subscription?.entitled);
  const permanent = subscription?.paidThrough === 'infinity';
  const canCancelApi = !!subscription && !subscription.complimentary &&
    ['authorized', 'paused', 'past_due', 'pending'].includes(subscription.status);
  const connectExisting = () => run('existing', async () => {
    const result = await integrationHubService.connectExisting();
    window.location.assign(result.authorizationUrl);
  });
  const disconnect = () => {
    if (!window.confirm('Desconectar o Comzyra e revogar o acesso?')) return;
    void run('disconnect', async () => {
      await integrationHubService.disconnect();
      setProducts([]);
      await load();
    });
  };
  const checkout = () => run('checkout', async () => {
    const result = await integrationHubService.subscriptionCheckout();
    if (result.alreadyActive) {
      await load();
      return;
    }
    if (!result.checkoutUrl) throw new Error('O Mercado Pago não retornou o checkout.');
    window.location.assign(result.checkoutUrl);
  });

  return (
    <div className="container max-w-5xl space-y-6 py-5 pb-24">
      <div><h1 className="flex items-center gap-2 text-2xl font-bold"><Plug className="text-primary" />Integrações</h1><p className="mt-1 text-sm text-muted-foreground">Conecte sistemas externos para o Cidade Express enviar e consultar dados, sem expor senhas ou chaves no navegador.</p></div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="border-primary/30"><CardHeader><div className="flex items-start justify-between gap-3"><div className="flex items-center gap-3"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-emerald-500 text-xl font-black text-white">C</div><div><CardTitle>Comzyra</CardTitle><CardDescription>Gestão, catálogo, estoque, clientes, pedidos e logística.</CardDescription></div></div>{provider?.connected ? <Badge className="gap-1"><CheckCircle2 className="h-3 w-3" />Conectado</Badge> : <Badge variant="secondary">Disponível</Badge>}</div></CardHeader>
          <CardContent className="space-y-4">
            {loading ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : <>
              {usesPro ? (
                <div className="rounded-xl border p-4">
                  <p className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4" />Plano Pro do Comzyra</p>
                  <p className="mt-1 text-sm text-muted-foreground">{entitled ? 'API incluída no seu plano Pro ativo.' : 'Ative o plano Pro no Comzyra para voltar a integrar.'}</p>
                  {!entitled && <Button asChild variant="outline" className="mt-3"><a href="https://app.comzyra.com.br/" target="_blank" rel="noreferrer">Gerenciar plano no Comzyra</a></Button>}
                </div>
              ) : !entitled ? (
                <div className="space-y-3 rounded-xl border p-4">
                  <div>
                    <p className="flex items-center gap-2 font-semibold"><LockKeyhole className="h-4 w-4" />Já usa o Comzyra?</p>
                    <p className="mt-1 text-sm text-muted-foreground">Entre na sua conta. O Pro ativo inclui a API. Se você usa o Business, atualize para o Pro no Comzyra.</p>
                  </div>
                  <Button className="w-full" disabled={!!busy} onClick={connectExisting}>
                    {busy === 'existing' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Vincular conta existente
                  </Button>
                  {!showApiCheckout && <Button variant="outline" className="w-full" disabled={!!busy} onClick={() => setShowApiCheckout(true)}>Não tenho conta no Comzyra</Button>}
                  {showApiCheckout && <div className="space-y-3 rounded-lg bg-muted/50 p-3">
                    <p className="text-sm text-muted-foreground">O módulo API custa R$ 63/mês para lojas que ainda não usam o Comzyra.</p>
                    <Button variant="outline" className="w-full" disabled={!!busy} onClick={checkout}><CreditCard className="mr-2 h-4 w-4" />{subscription?.status === 'pending' ? 'Concluir pagamento' : 'Contratar módulo API'}</Button>
                    <Button variant="ghost" className="w-full" disabled={!!busy} onClick={() => setShowApiCheckout(false)}>Voltar</Button>
                  </div>}
                  {canCancelApi && <Button variant="ghost" className="w-full" disabled={!!busy} onClick={() => run('refresh-plan', async () => { await integrationHubService.refreshSubscription(); await load(); })}><RefreshCw className="mr-2 h-4 w-4" />Atualizar status do pagamento</Button>}
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4">
                  <p className="flex items-center gap-2 font-semibold"><CalendarCheck className="h-4 w-4 text-emerald-600" />{permanent ? 'Acesso permanente à API' : 'Módulo API ativo'}</p>
                  {!permanent && subscription?.paidThrough && <p className="mt-1 text-xs text-muted-foreground">Acesso vigente até {new Date(subscription.paidThrough).toLocaleDateString('pt-BR')}.</p>}
                </div>
              )}

              {provider?.connected && <>
                <div className="rounded-xl border bg-secondary/30 p-4 text-sm">
                  <p className="font-semibold">{provider.connection?.accountName}</p>
                  {provider.connection?.lastError && <p className="mt-2 text-xs text-destructive">{provider.connection.lastError}</p>}
                </div>
                {entitled && <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" disabled={!!busy} onClick={() => run('test', async () => { await integrationHubService.test(); toast.success('Conexão validada.'); await load(); })}><RefreshCw className="mr-2 h-4 w-4" />Testar</Button>
                  <Button variant="outline" disabled={!!busy} onClick={() => run('catalog', async () => { setProducts((await integrationHubService.catalogPreview()).products); })}><ExternalLink className="mr-2 h-4 w-4" />Ver catálogo</Button>
                </div>}
                <Button variant="destructive" className="w-full" disabled={!!busy} onClick={disconnect}><Unplug className="mr-2 h-4 w-4" />Desconectar</Button>
              </>}
              {!usesExisting && entitled && <>
                {!provider?.connected && <Button className="w-full" disabled={!!busy} onClick={() => run('connect', async () => { const result = await integrationHubService.connect(); window.location.assign(result.authorizationUrl); })}><Plug className="mr-2 h-4 w-4" />Ativar módulo API</Button>}
                <Button variant="outline" className="w-full" disabled={!!busy} onClick={connectExisting}>Vincular conta existente</Button>
              </>}
              {canCancelApi && <Button variant="ghost" className="w-full text-destructive" disabled={!!busy} onClick={() => {
                if (!window.confirm('Cancelar a renovação mensal do módulo API?')) return;
                void run('cancel-plan', async () => {
                  await integrationHubService.cancelSubscription();
                  setProducts([]);
                  toast.success('Renovação do módulo API cancelada.');
                  await load();
                });
              }}>Cancelar assinatura do módulo API</Button>}
            </>}
          </CardContent>
        </Card>
        <Card><CardHeader><CardTitle className="flex items-center gap-2"><ArrowLeftRight className="h-5 w-5" />API do Cidade Express</CardTitle><CardDescription>Permita que outros sistemas consultem sua loja e recebam eventos.</CardDescription></CardHeader><CardContent><Button asChild variant="outline" className="w-full"><Link to="/support/developer">Gerenciar API, chaves e webhooks</Link></Button><Button asChild variant="ghost" className="w-full mt-2"><a href="/developers/" target="_blank" rel="noreferrer">Documentação visual Cidade Express</a></Button><Button asChild variant="ghost" className="w-full"><a href="https://app.comzyra.com.br/developers/" target="_blank" rel="noreferrer">Documentação interativa Comzyra</a></Button></CardContent></Card>
      </div>
      {provider?.connected && entitled && <><ComzyraSyncOverview /><ComzyraCatalogManager /><ComzyraOperationsPanel /></>}
      {products.length > 0 && <Card><CardHeader><CardTitle>Catálogo recebido do Comzyra</CardTitle><CardDescription>Prévia consultada em tempo real pela API externa.</CardDescription></CardHeader><CardContent className="divide-y rounded-xl border">{products.map(product => <div key={product.id} className="flex items-center justify-between gap-3 p-3 text-sm"><div><p className="font-medium">{product.nome}</p><p className="text-xs text-muted-foreground">Disponibilidade controlada pelo catálogo do Comzyra.</p></div><strong>{Number(product.preco || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong></div>)}</CardContent></Card>}
      <UniversalCatalogManager />
      <Card><CardHeader><CardTitle>Aplicativos integrados</CardTitle><CardDescription>O catálogo foi preparado para receber novos conectores. Cada aplicativo terá permissões próprias, teste de conexão, auditoria e revogação independente.</CardDescription></CardHeader></Card>
    </div>
  );
}
