/** Pagamento único em Pix/cartão com formulário seguro hospedado. */
import {useEffect,useRef,useState} from 'react';
import {useParams,Link} from 'react-router-dom';
import {AlertCircle,ArrowLeft,CheckCircle,Copy,CreditCard,Loader2,Lock,QrCode} from 'lucide-react';
import {toast} from 'sonner';
import {supabase} from '@/integrations/supabase/client';
import paymentService,{Payment} from '@/services/paymentService';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

type Choice='PIX'|'CREDIT_CARD';
type SecureCheckout={mount:(el:HTMLElement)=>Promise<void>;tokenize:(person:{name:string;email:string;taxId:string;cellphone:string})=>Promise<{token:string}>;destroy:()=>void;canTokenize:boolean};
type PaymentWindow=Window&{AbacatePay?:{create:(opts:{publicKey:string;amount:number;locale:string;onCardChange:(state:{canTokenize:boolean})=>void})=>SecureCheckout}};
const money=(n:number)=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const publicKey=String(import.meta.env.VITE_ABACATEPAY_PUBLIC_KEY||'');

export default function PaymentPage(){
 const {orderId}=useParams<{orderId:string}>();
 const [order,setOrder]=useState<any>(null);
 const [payment,setPayment]=useState<Payment|null>(null);
 const [loading,setLoading]=useState(true);
 const [paying,setPaying]=useState(false);
 // A forma de pagamento é definida UMA vez no carrinho e preservada pelo pedido.
 const method:Choice=String(order?.payment_method||'').toLowerCase().includes('card')?'CREDIT_CARD':'PIX';
 const pixAttemptedOrder=useRef<string|null>(null);
 const [paymentError,setPaymentError]=useState('');
 const [verificationState,setVerificationState]=useState<'checking'|'pending'|'paid'|'error'>('checking');
 const [verificationMessage,setVerificationMessage]=useState('');
 const [installments,setInstallments]=useState(1);
 const [quote,setQuote]=useState<{base_cents:number;fee_cents:number;total_cents:number}|null>(null);
 const [person,setPerson]=useState({name:'',email:'',taxId:'',cellphone:''});
 const [canPayCard,setCanPayCard]=useState(false);
 const [cardError,setCardError]=useState('');
 const checkout=useRef<SecureCheckout|null>(null);
 const cardHost=useRef<HTMLDivElement>(null);
 const mounted=useRef(false);

 useEffect(()=>{
  if(!orderId)return;
  let active=true;
  (async()=>{
   try{
    const {data:o,error}=await supabase.from('orders').select('id,client_id,total_price,delivery_fee,payment_status,payment_method,fulfillment_type,company:order_companies(name),order_items(quantity,price,product:products(name))').eq('id',orderId).single();
    if(error||!o)throw new Error('Pedido não encontrado.');
    const {data:uid}=await supabase.auth.getUser();
    if(!uid.user||uid.user.id!==o.client_id)throw new Error('Acesso não autorizado ao pedido.');
    const [{data:profile},{data:pmt}]=await Promise.all([
     supabase.from('users').select('name,email,cpf,phone').eq('id',o.client_id).maybeSingle(),
     supabase.from('payments').select('id,order_id,client_id,gateway,gateway_payment_id,amount,status,payment_method,pix_qr_code,pix_qr_code_image,pix_expiration_date,created_at').eq('order_id',orderId).maybeSingle()
    ]);
    if(active){setOrder(o);setPayment(pmt?paymentService.mapPayment(pmt):null);setVerificationState(pmt?.status==='confirmed'||o.payment_status==='paid'?'paid':pmt?'pending':'checking');setPerson({name:profile?.name||'',email:profile?.email||'',taxId:profile?.cpf||'',cellphone:profile?.phone||''});}
   }catch(e){if(active)toast.error((e as Error).message);}finally{if(active)setLoading(false);}
  })();return()=>{active=false;};
 },[orderId]);
 useEffect(()=>{
  if(!orderId||payment||!order||order.id!==orderId)return;
  let live=true;
  paymentService.quote(orderId,method,method==='PIX'?1:installments).then(q=>{if(live){setQuote(q);setPaymentError('');}}).catch(e=>{if(live){setQuote(null);setPaymentError(e.message);}});
  return()=>{live=false;};
 },[orderId,order?.id,method,installments,payment]);

 useEffect(()=>{
  if(method!=='CREDIT_CARD'||!quote||payment||!publicKey||!cardHost.current)return;
  let alive=true;let host:HTMLDivElement|null=null;
  async function mount(){
   setCanPayCard(false);setCardError('');
   if(!(window as PaymentWindow).AbacatePay){
    await new Promise<void>((resolve,reject)=>{const script=document.createElement('script');script.src='https://abacatepay.com/abacatepay.js';script.async=true;
      script.onload=()=>resolve();script.onerror=()=>reject(new Error('Não foi possível abrir o formulário seguro.'));document.head.appendChild(script);});
   }
   if(!alive||!cardHost.current)return;
   host=document.createElement('div');cardHost.current.appendChild(host);
   const secure=(window as PaymentWindow).AbacatePay?.create({publicKey,amount:quote!.total_cents,locale:'pt',onCardChange:({canTokenize})=>alive&&setCanPayCard(canTokenize)});
   if(!secure)throw new Error('Formulário de cartão indisponível.');
   checkout.current=secure;await secure.mount(host);mounted.current=true;
  }
  mount().catch(e=>alive&&setCardError((e as Error).message));
  return()=>{alive=false;checkout.current?.destroy();checkout.current=null;mounted.current=false;setCanPayCard(false);host?.remove();};
 },[method,quote?.total_cents,payment]);

 // Consulta automática: webhook + Realtime + verificação a cada 10 segundos.
 // Status desconhecido nunca é representado como "não pago".
 useEffect(()=>{
  if(!payment?.id || payment.status==='confirmed'||['refunded','chargeback'].includes(payment.status))return;
  let active=true,checking=false;
  const verify=async()=>{
   if(!active||checking||document.visibilityState==='hidden')return;
   checking=true;
   setVerificationState(previous=>previous==='error'?'error':'checking');
   try{
    const result=await paymentService.checkPaymentStatus(payment.id);
    if(!active)return;
    setPayment(result);
    const confirmed=result.status==='confirmed';
    setVerificationState(confirmed?'paid':'pending');
    setVerificationMessage('');
    if(confirmed){
      setOrder((previous:any)=>previous?{...previous,payment_status:'paid'}:previous);
      toast.success('Pagamento confirmado! A loja já recebeu o pedido.');
    }
   }catch(e){
    if(!active)return;
    setVerificationState('error');
    setVerificationMessage('Não foi possível confirmar agora. A verificação será repetida automaticamente em até 10 segundos. Não pague novamente.');
    console.warn('[payment-confirmation] Erro na conciliação; novo ciclo programado',e);
   }finally{checking=false;}
  };
  const interval=window.setInterval(()=>{void verify()},10000);
  const onVisible=()=>{if(document.visibilityState==='visible')void verify()};
  const realtime=supabase.channel(`payment-watch-${payment.id}`)
   .on('postgres_changes',{event:'UPDATE',schema:'public',table:'payments',filter:`id=eq.${payment.id}`},()=>void verify())
   .on('postgres_changes',{event:'UPDATE',schema:'public',table:'orders',filter:`id=eq.${payment.order_id}`},()=>void verify())
   .subscribe();
  document.addEventListener('visibilitychange',onVisible);
  window.addEventListener('focus',onVisible);
  void verify();
  return()=>{active=false;window.clearInterval(interval);document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('focus',onVisible);void supabase.removeChannel(realtime)};
 },[payment?.id,payment?.status,payment?.order_id]);

 async function pay(){
  if(!orderId||!quote||paying)return;
  setPaying(true);
  try{
   let cardToken:string|undefined;
   if(method==='CREDIT_CARD'){
    if(!checkout.current||!canPayCard)throw new Error('Complete os dados do cartão.');
    const p=person;
    if(!p.name.trim()||!p.email.includes('@')||p.taxId.replace(/\D/g,'').length!==11||p.cellphone.replace(/\D/g,'').length<10)throw new Error('Complete os dados do titular no seu perfil.');
    cardToken=(await checkout.current.tokenize(p)).token;
   }
   const payment=await paymentService.createPayment({orderId,paymentMethod:method,installments:method==='PIX'?1:installments,cardToken,customer:person});
   setPayment(payment);
   setVerificationState(payment.status==='confirmed'?'paid':'checking');
   setVerificationMessage('');
   toast.success(payment.status==='confirmed'?'Pagamento confirmado!':'Cobrança criada.');
  }catch(e){const message=(e as Error).message;setPaymentError(message);toast.error(message)}finally{setPaying(false);}
 }

 // O PIX é gerado ao chegar à tela final — sem nova escolha nem segundo clique.
 // Nunca dispare outra chamada automaticamente após uma resposta incerta.
 useEffect(()=>{
  if(!orderId||!order||loading||method!=='PIX'||payment||!quote||paymentError||pixAttemptedOrder.current===orderId)return;
  if(['cash_on_delivery','card_on_delivery'].includes(String(order.payment_method)))return;
  pixAttemptedOrder.current=orderId;
  void pay();
 },[orderId,order,loading,method,payment,quote,paymentError]);
 if(loading)return <div className="min-h-[50vh] flex items-center justify-center"><Loader2 className="h-7 w-7 animate-spin"/></div>;
 if(!order)return <div className="container py-8"><p>Pedido indisponível.</p><Link to="/orders">Meus pedidos</Link></div>;
 const offline=['cash_on_delivery','card_on_delivery'].includes(String(order.payment_method));
 const total=payment?.amount??(quote?.total_cents ?? (Math.round(Number(order.total_price)*100)+(method==='PIX'?80:Math.round(Number(order.total_price)*10))))/100;
 const base=Number(order.total_price),delivery=Number(order.delivery_fee||0);
 return <main className="container max-w-xl space-y-4 py-5 pb-24">
   <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground" to="/orders"><ArrowLeft className="h-4 w-4"/>Meus pedidos</Link>
   <h1 className="text-xl font-bold">Pagamento do pedido</h1>
   <Card><CardHeader><CardTitle className="text-base">Resumo final</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
    <div className="flex justify-between"><span>Subtotal</span><span>{money(Math.max(0,base-delivery))}</span></div>
    <div className="flex justify-between"><span>Entrega</span><span>{money(delivery)}</span></div>
    <div className="flex justify-between"><span>Taxa de processamento</span><span>{money(quote?quote.fee_cents/100:method==='PIX'?0.80:Math.round(base*10)/100)}</span></div>
    <div className="flex justify-between border-t pt-3 font-bold text-base"><span>Total a pagar</span><span>{money(total)}</span></div>
   </CardContent></Card>
   {offline?<Card><CardContent className="pt-5 text-sm">Seu pagamento será realizado na entrega ou retirada. Nenhuma cobrança online será criada.</CardContent></Card>
   :payment?.status==='confirmed'?<Card><CardContent className="pt-6 space-y-3 text-center"><CheckCircle className="h-10 w-10 text-emerald-600 mx-auto"/><p className="font-semibold">Pagamento confirmado</p><Button asChild><Link to={'/orders/'+orderId}>Acompanhar pedido</Link></Button></CardContent></Card>
   :payment?<Card><CardHeader><CardTitle className="text-base">{payment.payment_method==='PIX'?'Pague com Pix':'Pagamento em processamento'}</CardTitle></CardHeader><CardContent className="space-y-4">
     {payment.pixQrCodeImage&&<img className="mx-auto max-w-56 rounded-lg border" alt="QR Code Pix" src={payment.pixQrCodeImage.startsWith('data:')?payment.pixQrCodeImage:'data:image/png;base64,'+payment.pixQrCodeImage}/>}
     {payment.pixQrCode&&<div className="flex gap-2"><Input readOnly value={payment.pixQrCode}/><Button variant="outline" size="icon" aria-label="Copiar Pix" onClick={()=>void navigator.clipboard.writeText(payment.pixQrCode!).then(()=>toast.success('Código copiado'))}><Copy className="h-4 w-4"/></Button></div>}
     <div role="status" aria-live="polite" className={`rounded-xl border p-3 text-sm ${verificationState==='error'?'border-amber-500/50 bg-amber-500/10':'bg-muted/30'}`}>
       <div className="flex items-center gap-2 font-medium">
         {verificationState==='error'?<AlertCircle className="h-4 w-4 text-amber-600"/>:<Loader2 className="h-4 w-4 animate-spin text-primary"/>}
         {verificationState==='error'?'Erro temporário ao verificar pagamento':verificationState==='pending'?'Pagamento ainda não confirmado':'Verificando pagamento automaticamente…'}
       </div>
       <p className="mt-1 text-xs text-muted-foreground">{verificationMessage||'Acompanhamento automático a cada 10 segundos e confirmação pelo servidor. Não faça outro pagamento.'}</p>
     </div>
   </CardContent></Card>
   :<>
    <div className="flex items-center gap-2 rounded-xl border bg-muted/30 px-4 py-3 text-sm" aria-label="Forma de pagamento selecionada">
      {method==='PIX'?<QrCode className="h-4 w-4 text-primary"/>:<CreditCard className="h-4 w-4 text-primary"/>}
      <span>Pagamento selecionado no carrinho: <strong>{method==='PIX'?'Pix':'Cartão'}</strong></span>
    </div>
    {method==='CREDIT_CARD'&&<Card><CardHeader><CardTitle className="text-base flex items-center gap-2"><Lock className="h-4 w-4"/>Cartão em formulário protegido</CardTitle></CardHeader><CardContent className="space-y-3">
      <label className="block text-sm">Parcelas<select className="mt-1 w-full h-11 rounded-md border px-3 bg-background" value={installments} onChange={e=>setInstallments(Number(e.target.value))}>{Array.from({length:12},(_,i)=><option value={i+1} key={i+1}>{i+1}x</option>)}</select></label>
      <p className="text-xs text-muted-foreground">O número e o código de segurança do cartão não passam pelo Cidade Express.</p>
      {publicKey?<div ref={cardHost} className="min-h-32"/>:<div className="rounded-lg border border-amber-400/50 p-3 text-sm flex gap-2"><AlertCircle className="h-4 w-4 shrink-0"/>Chave pública de cartão não configurada. Atendimento indisponível nesta modalidade.</div>}
      {cardError&&<p className="text-sm text-destructive">{cardError}</p>}
    </CardContent></Card>}
    {paymentError&&<div role="alert" className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0"/><span>{paymentError} Se a cobrança tiver sido iniciada, consulte seus pedidos antes de tentar novamente.</span></div>}
    {method==='PIX'?(
      <div className="space-y-3 text-center">
        {!paymentError&&<div role="status" className="flex items-center justify-center gap-2 rounded-xl border bg-muted/20 px-4 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Gerando seu Pix automaticamente…</div>}
        {paymentError&&<Button asChild variant="outline" className="w-full"><Link to="/orders">Consultar meus pedidos</Link></Button>}
      </div>
    ):<Button className="h-12 w-full" disabled={paying||!quote||!canPayCard||!publicKey} onClick={()=>void pay()}>{paying?'Processando…':'Pagar com cartão'} — {money(total)}</Button>}
    <p className="text-center text-xs text-muted-foreground">Pagamento protegido. O valor exibido é o valor final.</p>
   </>}
 </main>
}
