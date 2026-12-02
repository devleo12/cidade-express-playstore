import { useCallback, useEffect, useState } from 'react';
import { Wallet, RefreshCw, Loader2, ShieldCheck, PencilLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

type Account = { id?: string; status?: string; balance?: number | null };

type SubaccountResponse = {
  missing?: string[];
  displayName?: string;
  hasDocument?: boolean;
  updated?: boolean;
  success: boolean;
  exists?: boolean;
  account: Account | null;
  activationRequired?: boolean;
  code?: string;
  origin?: string;
  providerStatus?: number | string;
  providerCheckedAt?: string;
  error?: string;
};

async function invokeAccount(body: Record<string, string>): Promise<SubaccountResponse> {
  // O token de acesso do lojista deve ser explícito; a anon key não autentica o proprietário.
  let { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !session?.access_token) {
    throw Object.assign(new Error('Entre novamente no Cidade Express para administrar sua carteira.'), { code: 'SESSION_REQUIRED' });
  }
  if (session.expires_at && session.expires_at * 1000 < Date.now() + 30_000) {
    const refresh = await supabase.auth.refreshSession();
    if (refresh.error || !refresh.data.session?.access_token) {
      throw Object.assign(new Error('A sessão expirou. Entre novamente no Cidade Express.'), { code: 'SESSION_EXPIRED' });
    }
    session = refresh.data.session;
  }
  const { data, error } = await supabase.functions.invoke<SubaccountResponse>(
    'manage-abacatepay-subaccount',
    { body, headers: { Authorization: `Bearer ${session.access_token}` } },
  );
  if (error || !data?.success) {
    const response = (error as { context?: Response } | null)?.context;
    let details: Partial<SubaccountResponse> = data || {};
    if (response) {
      try { details = { ...details, ...(await response.clone().json()) }; }
      catch { /* resposta não JSON */ }
    }
    const providerRejected = details.origin === 'abacatepay' || details.code === 'ABACATEPAY_SUBACCOUNT_PERMISSION_DENIED';
    const message = details.error || (providerRejected
      ? 'A AbacatePay recusou as permissões de subcontas da chave API de produção.'
      : error?.message || 'Não foi possível consultar a carteira.');
    throw Object.assign(new Error(message), {
      status: response?.status, code: details.code,
      origin: details.origin, providerStatus: details.providerStatus,
    });
  }
  return data;
}

export function AbacatePaySubaccountCard({ companyId, courierId }: { companyId?: string | null; courierId?: string | null }) {
  const ownerType = courierId ? 'courier' : 'company';
  const ownerId = courierId || companyId || null;
  const [account,setAccount] = useState<Account | null>(null);
  const [profile,setProfile] = useState<{missing:string[];displayName:string;hasDocument:boolean}|null>(null);
  const [name,setName] = useState('');
  const [taxId,setTaxId] = useState('');
  const [loading,setLoading] = useState(false);
  const [busy,setBusy] = useState(false);
  const [checked,setChecked] = useState(false);
  const [balance,setBalance] = useState<{available:number;blocked:number}|null>(null);
  const [cardReceivables,setCardReceivables] = useState<Array<{id:string;order_id:string;amount_cents:number;status:string}>>([]);
  const refresh = useCallback(async()=>{
    if(!ownerId)return;
    setLoading(true);
    try {
      const p=await invokeAccount({action:'profile',ownerType,ownerId});
      const newProfile={missing:p.missing||[],displayName:p.displayName||'',hasDocument:p.hasDocument===true};
      setProfile(newProfile); setName(p.displayName||'');
      const result=await invokeAccount({action:'get',ownerType,ownerId});
      setAccount(result.account);
      const value=result.account?.balance as {available?:number;blocked?:number}|number|null|undefined;
      setBalance(value&&typeof value==='object'?{available:Number(value.available||0),blocked:Number(value.blocked||0)}:null);
      const {data:cardItems,error:cardError}=await (supabase as any).rpc('ce_my_card_receivables',{p_limit:30});
      if(!cardError) setCardReceivables((cardItems||[]) as Array<{id:string;order_id:string;amount_cents:number;status:string}>);
    }catch(err){toast.error((err as Error).message||'Não foi possível consultar sua carteira.');}
    finally{setLoading(false);setChecked(true);}
  },[ownerType,ownerId]);
  useEffect(()=>{void refresh()},[refresh]);
  async function saveProfile(){
    if(!ownerId)return;
    setBusy(true);
    try{
      await invokeAccount({action:'update_profile',ownerType,ownerId,name,taxId});
      setTaxId(''); toast.success('Dados atualizados.'); await refresh();
    }catch(err){toast.error((err as Error).message||'Falha na atualização do cadastro.');}
    finally{setBusy(false);}
  }
  async function create(){
    if(!ownerId || account)return;
    setBusy(true);
    try{
      const result=await invokeAccount({action:'create',ownerType,ownerId});
      if(!result.account?.id) throw new Error('Não foi possível confirmar a criação da carteira.');
      setAccount(result.account);
      toast.success('Sua carteira foi criada com sucesso.');
      await refresh();
    }catch(err){toast.error((err as Error).message||'Não foi possível criar a carteira.');}
    finally{setBusy(false);}
  }
  const missing=profile?.missing||[];
  return <Card className="border-primary/25">
    <CardHeader className="pb-3"><div className="flex items-center justify-between gap-2">
      <CardTitle className="flex items-center gap-2 text-base"><Wallet className="h-5 w-5"/> Minha Carteira</CardTitle>
      <Button variant="ghost" size="icon" aria-label="Atualizar carteira" onClick={()=>void refresh()} disabled={busy||loading||!ownerId}><RefreshCw className={`h-4 w-4 ${loading?'animate-spin':''}`}/></Button>
    </div></CardHeader>
    <CardContent className="space-y-4">
      {!ownerId?<p className="text-sm text-muted-foreground">Seu cadastro ainda não foi localizado. Atualize os dados do perfil.</p>
      : !checked||loading?<p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin"/> Consultando carteira…</p>
      :account?.id?<>
        <p className="text-sm flex items-center gap-2 text-emerald-700"><ShieldCheck className="h-4 w-4"/> Carteira criada e vinculada à sua conta.</p>
        {balance&&<div className="grid grid-cols-2 gap-3 text-sm rounded-lg border p-3"><div><p className="text-muted-foreground">Disponível no provedor</p><strong>{(balance.available/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong></div><div><p className="text-muted-foreground">Bloqueado no provedor</p><strong>{(balance.blocked/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong></div></div>}
        <p className="text-xs text-muted-foreground">Os recebimentos dependem da confirmação de pagamento e da conciliação. O saldo do provedor pode diferir do saldo interno exibido pelo Cidade Express.</p>
        {cardReceivables.length>0 && <section className="rounded-xl border p-3 space-y-2" aria-label="Valores do cartão a receber">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">Vendas no cartão</strong><Badge variant="outline">A receber / repasses</Badge></div>
          <p className="text-xs text-muted-foreground">Esses valores são direitos a receber. Não integram o saldo disponível da subconta. No cartão, o repasse pode ser feito diretamente para a chave Pix do titular após a liquidação.</p>
          <div className="space-y-2 max-h-52 overflow-y-auto overscroll-contain">
            {cardReceivables.map(item=><div key={item.id} className="flex items-center justify-between gap-2 text-xs border-b last:border-b-0 pb-2">
              <div><strong>Pedido #{item.order_id.slice(0,8)}</strong><p className="text-muted-foreground">{item.status==='SETTLED'?'Pix enviado e confirmado':item.status==='REVERSED'?'Pedido estornado':item.status==='REVIEW_REQUIRED'?'Revisão financeira pendente':item.status==='AWAITING_COURIER'?'Aguardando atribuição de entregador':'Repasse em processamento'}</p></div>
              <strong className="tabular-nums">{(Number(item.amount_cents)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong>
            </div>)}
          </div>
        </section>}
      </>:missing.length>0?<div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/60 p-3">
        <div className="flex items-center gap-2 font-medium text-sm"><PencilLine className="h-4 w-4"/> Atualize os dados para criar sua carteira</div>
        <p className="text-xs text-muted-foreground">Precisamos confirmar o nome completo e o {ownerType==='company'?'CNPJ':'CPF'} do titular. Seus dados já cadastrados são reutilizados.</p>
        <label className="block text-sm">Nome completo ou razão social<input className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={name} onChange={e=>setName(e.target.value)} autoComplete="name" maxLength={100}/></label>
        <label className="block text-sm">{ownerType==='company'?'CNPJ':'CPF'}<input className="mt-1 h-10 w-full rounded-md border bg-background px-3" value={taxId} onChange={e=>setTaxId(e.target.value)} inputMode="numeric" placeholder={profile?.hasDocument?'Já cadastrado':'Informe somente os números'} maxLength={18}/></label>
        <p className="text-xs text-muted-foreground">Alterar documento já cadastrado exige uma revisão por segurança.</p>
        <Button type="button" disabled={busy} onClick={()=>void saveProfile()} className="w-full sm:w-auto">{busy?'Salvando…':'Salvar dados e continuar'}</Button>
      </div>:<div className="space-y-2"><p className="text-sm text-muted-foreground">Crie sua carteira para receber e acompanhar seus valores com segurança.</p>
        <Button type="button" onClick={()=>void create()} disabled={busy} className="w-full sm:w-auto">{busy?'Criando…':'Criar minha carteira'}</Button></div>}
    </CardContent>
  </Card>;
}
