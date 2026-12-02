import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, BookOpen, CheckCircle2, Code2, Copy, KeyRound, Loader2, Plus, RefreshCw, ShieldCheck, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth-context';
import { developerApiService, DeveloperStatus } from '@/services/developerApiService';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { copyText } from '@/lib/clipboard';

const EVENTS = [
  ['order.created', 'Pedido criado'],
  ['order.updated', 'Pedido atualizado'],
  ['product.created', 'Produto criado'],
  ['product.updated', 'Produto atualizado'],
] as const;

function SecretBox({ title, value, onClose }: { title: string; value: string; onClose: () => void }) {
  const copy = async () => {
    try { await copyText(value); toast.success('Copiado com segurança.'); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao copiar.'); }
  };
  return (
    <div role="alert" className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-amber-950">
      <p className="font-bold">{title}</p>
      <p className="mt-1 text-xs">Esta informação aparece somente agora. Guarde-a em um cofre de segredos.</p>
      <div className="mt-3 flex gap-2">
        <code className="min-w-0 flex-1 overflow-auto rounded-md bg-white p-3 text-xs">{value}</code>
        <Button type="button" variant="outline" size="icon" onClick={copy} aria-label="Copiar segredo"><Copy className="h-4 w-4" /></Button>
      </div>
      <Button type="button" size="sm" className="mt-3" onClick={onClose}>Já guardei</Button>
    </div>
  );
}

function AdminDeveloperRequests() {
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState('');
  const load = async () => {
    setLoading(true);
    try { setRequests((await developerApiService.adminRequests()).requests); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao carregar solicitações.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  return (
    <div className="container max-w-4xl space-y-5 py-5 pb-24">
      <div className="flex items-center gap-3">
        <Link to="/admin/support"><Button variant="outline" size="icon"><ArrowLeft className="h-4 w-4" /></Button></Link>
        <div><h1 className="text-xl font-bold">Aprovação do módulo de API</h1><p className="text-sm text-muted-foreground">Apenas o Administrador Principal pode liberar uma loja.</p></div>
      </div>
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" /> Solicitações</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {loading ? <Loader2 className="mx-auto h-6 w-6 animate-spin" /> : requests.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma solicitação encontrada.</p> : requests.map(item => (
            <div key={item.id} className="rounded-xl border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="font-semibold">{item.company?.name || 'Loja não localizada'}</p><p className="text-xs text-muted-foreground">CNPJ: {item.company?.cnpj || 'não informado'} · chamado #{item.id.slice(0, 8)}</p></div>
                <Badge variant={item.app?.status === 'active' ? 'default' : 'secondary'}>{item.app?.status === 'active' ? 'API ativa' : item.status}</Badge>
              </div>
              <p className="mt-3 whitespace-pre-wrap rounded-lg bg-secondary/40 p-3 text-sm">{item.message}</p>
              {!item.app || item.app.status !== 'active' ? <Button className="mt-3" disabled={approving === item.id || !item.company} onClick={async () => {
                setApproving(item.id);
                try { await developerApiService.approveAccess(item.id); toast.success('Acesso aprovado. A loja já pode criar sua chave.'); await load(); }
                catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao aprovar.'); }
                finally { setApproving(''); }
              }}>{approving === item.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}Aprovar loja</Button> : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export default function DeveloperPortal() {
  const { role } = useAuth();
  const [status, setStatus] = useState<DeveloperStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [useCase, setUseCase] = useState('');
  const [secret, setSecret] = useState<{ title: string; value: string } | null>(null);
  const [keyName, setKeyName] = useState('Integração principal');
  const [keyValidity, setKeyValidity] = useState('30d');
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookDescription, setWebhookDescription] = useState('');
  const [events, setEvents] = useState<string[]>(['order.created', 'order.updated']);

  const load = async () => {
    setLoading(true);
    try { setStatus(await developerApiService.status()); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao carregar o módulo.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (role === 'company') void load(); }, [role]);

  if (role === 'admin') return <AdminDeveloperRequests />;
  if (role !== 'company') return <div className="container py-10"><Card><CardContent className="p-6">O módulo de API está disponível somente para lojas.</CardContent></Card></div>;
  if (loading) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>;

  const appActive = status?.app?.status === 'active';
  const baseUrl = developerApiService.publicApiBaseUrl();

  if (!appActive) return (
    <div className="container max-w-2xl space-y-5 py-5 pb-24">
      <div className="flex items-center gap-3"><Link to="/support"><Button variant="outline" size="icon"><ArrowLeft className="h-4 w-4" /></Button></Link><div><h1 className="text-xl font-bold">Área do Desenvolvedor</h1><p className="text-sm text-muted-foreground">Integrações seguras para sua loja.</p></div></div>
      <Card className="border-primary/30"><CardHeader><CardTitle className="flex items-center gap-2"><Code2 className="h-5 w-5" /> Solicitar ativação</CardTitle><CardDescription>A equipe analisará finalidade, proteção de dados e volume esperado. O Administrador Principal faz a aprovação final.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {status?.request && ['open', 'in_progress'].includes(status.request.status) ? <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><p className="font-semibold">Solicitação em análise</p><p>Chamado #{status.request.id.slice(0, 8)}. Você receberá uma notificação quando o acesso for aprovado.</p></div> : <>
            <div className="space-y-2"><Label htmlFor="use-case">Como sua loja usará a API?</Label><Textarea id="use-case" value={useCase} onChange={e => setUseCase(e.target.value)} className="min-h-36" placeholder="Descreva o sistema integrado, os dados necessários, volume estimado e responsável técnico..." /></div>
            <Button className="w-full" disabled={busy || useCase.trim().length < 20} onClick={async () => { setBusy(true); try { await developerApiService.requestAccess(useCase); toast.success('Solicitação enviada ao Administrador Principal.'); await load(); } catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao solicitar.'); } finally { setBusy(false); } }}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-2 h-4 w-4" />}Enviar solicitação</Button>
          </>}
        </CardContent>
      </Card>
    </div>
  );

  return (
    <div className="container max-w-5xl space-y-5 py-5 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-3"><Link to="/support"><Button variant="outline" size="icon"><ArrowLeft className="h-4 w-4" /></Button></Link><div><h1 className="text-xl font-bold">Área do Desenvolvedor</h1><p className="text-sm text-muted-foreground">{status?.company?.name} · <Badge>API ativa</Badge></p></div></div><Button variant="outline" size="sm" onClick={load}><RefreshCw className="mr-2 h-4 w-4" />Atualizar</Button></div>
      {secret && <SecretBox title={secret.title} value={secret.value} onClose={() => setSecret(null)} />}
      <Tabs defaultValue="credentials">
        <TabsList className="grid h-auto w-full grid-cols-3"><TabsTrigger value="credentials"><KeyRound className="mr-2 h-4 w-4" />Credenciais</TabsTrigger><TabsTrigger value="webhooks"><Webhook className="mr-2 h-4 w-4" />Webhooks</TabsTrigger><TabsTrigger value="docs"><BookOpen className="mr-2 h-4 w-4" />Documentação</TabsTrigger></TabsList>
        <TabsContent value="credentials" className="space-y-4">
          <Card><CardHeader><CardTitle>Aplicação</CardTitle><CardDescription>Use a chave somente no servidor. Nunca a inclua em JavaScript público, aplicativo ou repositório.</CardDescription></CardHeader><CardContent className="space-y-3"><div><Label>Client ID</Label><code className="mt-1 block rounded-md bg-secondary p-3 text-xs">{status?.app?.client_id}</code></div><div className="flex flex-wrap gap-2"><Input value={keyName} onChange={e => setKeyName(e.target.value)} /><select aria-label="Validade da chave" className="rounded-md border bg-background px-3 py-2 text-sm" value={keyValidity} onChange={e => setKeyValidity(e.target.value)}><option value="7d">7 dias</option><option value="30d">1 mês</option><option value="90d">3 meses</option><option value="180d">6 meses</option><option value="365d">1 ano</option><option value="never">Nunca expirar</option></select><Button disabled={busy || !keyName.trim()} onClick={async () => { setBusy(true); try { const result = await developerApiService.createKey(keyName, keyValidity); setSecret({ title: 'Nova chave API', value: result.secret }); await load(); } catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao criar chave.'); } finally { setBusy(false); } }}><Plus className="mr-2 h-4 w-4" />Gerar chave</Button></div></CardContent></Card>
          <Card><CardHeader><CardTitle>Chaves</CardTitle></CardHeader><CardContent className="space-y-2">{status?.keys?.length ? status.keys.map(key => <div key={key.id} className="flex items-center justify-between rounded-lg border p-3"><div><p className="font-mono text-sm">{key.key_prefix}••••{key.last_four}</p><p className="text-xs text-muted-foreground">{key.name} · criada em {new Date(key.created_at).toLocaleString('pt-BR')}{key.last_used_at ? ` · último uso ${new Date(key.last_used_at).toLocaleString('pt-BR')}` : ''} · {key.expires_at ? `expira em ${new Date(key.expires_at).toLocaleDateString('pt-BR')}` : 'sem expiração'}</p></div><div className="flex items-center gap-2"><Badge variant={key.revoked_at || (key.expires_at && new Date(key.expires_at) <= new Date()) ? 'secondary' : 'default'}>{key.revoked_at ? 'revogada' : key.expires_at && new Date(key.expires_at) <= new Date() ? 'expirada' : 'ativa'}</Badge>{!key.revoked_at && <Button size="sm" variant="destructive" onClick={() => { setDeletingKey(key.id); setDeleteConfirmation(''); }}>Excluir</Button>}</div></div>) : <p className="text-sm text-muted-foreground">Nenhuma chave criada.</p>}</CardContent></Card>
          {deletingKey && <Card><CardHeader><CardTitle>Confirmar exclusão da chave</CardTitle><CardDescription>Esta ação revoga imediatamente a chave e interrompe a integração correspondente. Digite EXCLUIR para confirmar.</CardDescription></CardHeader><CardContent className="space-y-3"><Input value={deleteConfirmation} onChange={e => setDeleteConfirmation(e.target.value)} placeholder="EXCLUIR"/><div className="flex gap-2"><Button variant="outline" onClick={() => setDeletingKey(null)}>Cancelar</Button><Button variant="destructive" disabled={busy || deleteConfirmation !== 'EXCLUIR'} onClick={async () => { setBusy(true); try { await developerApiService.revokeKey(deletingKey, deleteConfirmation); setDeletingKey(null); await load(); toast.success('Chave revogada.'); } catch(error) { toast.error(error instanceof Error ? error.message : 'Falha ao revogar chave.'); } finally { setBusy(false); } }}>Confirmar exclusão</Button></div></CardContent></Card>}
        </TabsContent>
        <TabsContent value="webhooks" className="space-y-4">
          <Card><CardHeader><CardTitle>Novo endpoint</CardTitle><CardDescription>O endpoint deve ser HTTPS público. Redirecionamentos e redes privadas são bloqueados.</CardDescription></CardHeader><CardContent className="space-y-3"><div><Label>URL</Label><Input value={webhookUrl} onChange={e => setWebhookUrl(e.target.value)} placeholder="https://api.sualoja.com.br/webhooks/cidade-express" /></div><div><Label>Descrição</Label><Input value={webhookDescription} onChange={e => setWebhookDescription(e.target.value)} placeholder="ERP produção" /></div><div className="grid gap-2 sm:grid-cols-2">{EVENTS.map(([value,label]) => <label key={value} className="flex items-center gap-2 rounded-lg border p-3 text-sm"><input type="checkbox" checked={events.includes(value)} onChange={e => setEvents(current => e.target.checked ? [...current,value] : current.filter(x => x !== value))} />{label}</label>)}</div><Button disabled={busy || !webhookUrl || !events.length} onClick={async () => { setBusy(true); try { const result = await developerApiService.createWebhook({ url: webhookUrl, description: webhookDescription, events }); setSecret({ title: 'Segredo de assinatura do webhook', value: result.signingSecret }); setWebhookUrl(''); await load(); } catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao criar webhook.'); } finally { setBusy(false); } }}><Plus className="mr-2 h-4 w-4" />Adicionar webhook</Button></CardContent></Card>
          <Card><CardHeader><CardTitle>Endpoints configurados</CardTitle></CardHeader><CardContent className="space-y-3">{status?.webhooks?.length ? status.webhooks.map(hook => <div key={hook.id} className="rounded-xl border p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate font-mono text-xs">{hook.url}</p><p className="text-xs text-muted-foreground">{hook.description || 'Sem descrição'}</p></div><Switch checked={hook.is_active} onCheckedChange={async checked => { try { await developerApiService.toggleWebhook(hook.id, checked); await load(); } catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao atualizar.'); } }} /></div><div className="mt-2 flex flex-wrap gap-1">{hook.events.map(event => <Badge key={event} variant="secondary">{event}</Badge>)}</div><Button size="sm" variant="outline" className="mt-3" onClick={async () => { try { const result = await developerApiService.rotateWebhookSecret(hook.id); setSecret({ title: 'Novo segredo do webhook', value: result.signingSecret }); } catch (error) { toast.error(error instanceof Error ? error.message : 'Falha ao rotacionar.'); } }}>Rotacionar segredo</Button></div>) : <p className="text-sm text-muted-foreground">Nenhum webhook configurado.</p>}</CardContent></Card>
        </TabsContent>
        <TabsContent value="docs" className="space-y-4"><Card><CardHeader><CardTitle>Explore os endpoints visualmente</CardTitle><CardDescription>Exemplos de requisição, permissões e guias de integração.</CardDescription></CardHeader><CardContent><div className="flex flex-wrap gap-2"><Button asChild><a href="/developers/" target="_blank" rel="noreferrer">Abrir portal visual da API</a></Button><Button variant="outline" asChild><a href="/developers/postman-collection.json" download="CidadeExpress-Postman-Collection.json">Baixar coleção Postman</a></Button><Button variant="outline" asChild><a href="/developers/openapi.json" download="CidadeExpress-OpenAPI.json">Baixar OpenAPI</a></Button></div></CardContent></Card>
          <Card><CardHeader><CardTitle>Autenticação e limites</CardTitle></CardHeader><CardContent className="space-y-3 text-sm"><p>Base URL: <code className="break-all rounded bg-secondary px-2 py-1">{baseUrl}</code></p><p>Envie <code>x-api-key: SUA_CHAVE</code> em chamadas feitas pelo seu servidor. Limite inicial: 120 requisições por minuto por chave.</p><pre className="overflow-auto rounded-xl bg-slate-950 p-4 text-xs text-emerald-300">{`curl "${baseUrl}/v1/products?limit=50" \\\n  -H "x-api-key: $CIDADE_EXPRESS_API_KEY"`}</pre></CardContent></Card>
          <Card><CardHeader><CardTitle>Endpoints v1 — consulta e gerenciamento do catálogo</CardTitle></CardHeader><CardContent className="space-y-2 text-sm"><p><code>GET /v1/store</code> — dados públicos da própria loja</p><p><code>GET /v1/products</code> — catálogo, estoque e disponibilidade</p><p><code>GET /v1/products/:id</code> — consultar produto</p><p><code>POST /v1/products</code> — cadastrar produto</p><p><code>PUT /v1/products/:id</code> — atualizar produto</p><p><code>PATCH /v1/products/:id</code> — atualizar campos selecionados</p><p><code>DELETE /v1/products/:id</code> — desativar produto</p><p><code>POST /v1/products/import</code> — importar lote de produtos</p><p><code>GET /v1/orders</code> — resumo operacional dos pedidos</p><p><code>GET /v1/orders/:id</code> — resumo de um pedido da loja</p><p className="text-muted-foreground">Listagens aceitam <code>limit</code> (máx. 100) e <code>offset</code>. Utilize somente dados de teste para operações de escrita. As operações de pedidos documentadas são somente leitura.</p></CardContent></Card>
          <Card><CardHeader><CardTitle>Validar assinatura de webhook</CardTitle></CardHeader><CardContent className="space-y-3 text-sm"><p>Calcule HMAC-SHA256 de <code>timestamp.corpo_bruto</code> usando o segredo <code>whsec_...</code> e compare em tempo constante com <code>X-Cidade-Express-Signature</code>. Rejeite timestamps com mais de 5 minutos e trate <code>X-Cidade-Express-Delivery</code> como chave de idempotência.</p><pre className="overflow-auto rounded-xl bg-slate-950 p-4 text-xs text-emerald-300">{`const expected = 'sha256=' + createHmac('sha256', WEBHOOK_SECRET)\n  .update(timestamp + '.' + rawBody).digest('hex');\nif (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) throw new Error('invalid signature');`}</pre></CardContent></Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
