import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { getReceiptSettings, printShippingReceipt, type ReceiptCompany, type PrintableShippingRequest } from '@/lib/receipt-print';
import { CheckCircle2, PackageCheck, Printer, Route, ShieldCheck, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { edgeFunctionErrorMessage } from '@/lib/edge-function-error';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const freshForm = () => ({ recipientName:'',recipientPhone:'',deliveryAddress:'',externalReference:'',productDescription:'',quantity:'1',merchandiseValue:'',packageType:'parcel',packageWeightKg:'',merchandisePaymentMethod:'already_paid',deliveryFeePayer:'company',deliveryFeePaymentMethod:'company_account',notes:'',clientRequestId:crypto.randomUUID() });
const money = (v:number) => Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});

export default function BusinessShipping() {
  const [form,setForm]=useState(freshForm); const [companyId,setCompanyId]=useState('');
  const [receiptCompany,setReceiptCompany]=useState<ReceiptCompany|null>(null);
  const [createdReceipt,setCreatedReceipt]=useState<PrintableShippingRequest|null>(null);
  const [printingId,setPrintingId]=useState<string|null>(null);
  const [loading,setLoading]=useState(false); const [result,setResult]=useState<any>(null); const [recent,setRecent]=useState<any[]>([]);
  const [quote,setQuote]=useState<{fee:number;distanceKm:number;durationMinutes:number|null;deliveryLatitude:number|null;deliveryLongitude:number|null}|null>(null);
  const update=(key:string,value:string)=>{setForm(current=>({...current,[key]:value}));setQuote(null);};
  useEffect(()=>{void(async()=>{const {data:auth}=await supabase.auth.getUser();const {data:company}=await supabase.from('companies').select('id,name,address,city,state,phone,cnpj').eq('owner_id',auth.user?.id??'').maybeSingle();if(company){setCompanyId(company.id);setReceiptCompany({name:company.name,address:company.address,city:company.city,state:company.state,phone:company.phone,cnpj:company.cnpj});}})();},[]);
  useEffect(()=>{if(companyId)void loadRecent();},[companyId]);
  async function loadRecent(){const {data}=await supabase.rpc('ce_company_delivery_requests');setRecent((data||[]).slice(0,8));}
  async function printShipping(request:PrintableShippingRequest,auto=false){
    if(!receiptCompany || !companyId)return;
    const settings=getReceiptSettings(companyId);
    if(auto && !settings.enabled)return;
    try{
      const printable={...request};
      if(printable.pickup_code){
        printable.pickup_qr_svg=await QRCode.toString(`CECOLLECT:${printable.id}:${printable.pickup_code}`,{
          type:'svg',width:160,margin:1,errorCorrectionLevel:'M'
        });
      }
      let accepted=false;
      for(let copy=0;copy<settings.copies;copy++){
        accepted=printShippingReceipt(printable,receiptCompany,settings.paper)||accepted;
      }
      if(!accepted)toast.error('Não foi possível preparar a impressão. Verifique a impressora ou tente reimprimir.');
      else if(!auto)toast.info('Comanda preparada. Confira a impressão.');
    }catch(error){
      console.error('Falha ao preparar comanda de envio',error);
      toast.error('Não foi possível preparar a comanda. Utilize Reimprimir.');
    }
  }
  async function reprintShipping(requestId:string){
    setPrintingId(requestId);
    try{
      if(!companyId)throw new Error('Loja não identificada');
      const {data,error}=await supabase.from('delivery_requests')
        .select('id,company_id,created_at,external_reference,product_description,quantity,merchandise_value,merchandise_payment_method,delivery_fee_payment_method,delivery_fee_payer,package_type,package_weight_kg,recipient_name,recipient_phone,pickup_address,delivery_address,quoted_fee,route_distance_km,notes')
        .eq('id',requestId).eq('company_id',companyId).maybeSingle();
      if(error||!data)throw new Error('Não foi possível consultar o envio para reimpressão.');
      // Os códigos de coleta são guardados apenas como hash no backend.
      // Reimpressões NÃO recuperam nem inventam códigos de segurança.
      await printShipping(createdReceipt?.id===requestId ? createdReceipt : data as PrintableShippingRequest);
    }catch(error){toast.error(error instanceof Error?error.message:'Falha na reimpressão');}
    finally{setPrintingId(null);}
  }
  async function submit(confirm=false){setLoading(true);try{if(!companyId)throw new Error('Empresa não encontrada');const body={...form,companyId,confirm,quantity:Number(form.quantity),merchandiseValue:Number(form.merchandiseValue.replace(',','.')||0),packageWeightKg:form.packageWeightKg?Number(form.packageWeightKg.replace(',','.')):null,deliveryLatitude:quote?.deliveryLatitude,deliveryLongitude:quote?.deliveryLongitude};const {data,error}=await supabase.functions.invoke('create-delivery-request',{body});if(error)throw new Error(await edgeFunctionErrorMessage(error,'Não foi possível calcular ou criar a entrega.'));if(!confirm){setQuote(data.quote);toast.success('Rota e preço calculados. Confira antes de confirmar.');return;}setResult(data);
    const request=data?.request;
    if(request?.id){
      const receipt:PrintableShippingRequest={
        id:request.id,created_at:request.created_at||new Date().toISOString(),
        external_reference:form.externalReference,product_description:form.productDescription,
        quantity:Number(form.quantity),merchandise_value:form.merchandiseValue?Number(form.merchandiseValue.replace(',','.')):null,
        merchandise_payment_method:form.merchandisePaymentMethod,delivery_fee_payer:form.deliveryFeePayer,
        delivery_fee_payment_method:form.deliveryFeePaymentMethod,package_type:form.packageType,
        package_weight_kg:form.packageWeightKg?Number(form.packageWeightKg.replace(',','.')):null,
        recipient_name:form.recipientName,recipient_phone:form.recipientPhone,
        pickup_address:receiptCompany?.address,delivery_address:form.deliveryAddress,
        quoted_fee:Number(request.quoted_fee??quote?.fee??0),route_distance_km:Number(request.route_distance_km??quote?.distanceKm??0),
        notes:form.notes,pickup_code:data.pickupCode,
      };
      setCreatedReceipt(receipt);
      // A impressão ocorre somente após criação confirmada pelo servidor.
      // Não depende de cadastro do envio como pedido do marketplace.
      if(getReceiptSettings(companyId).enabled)await printShipping(receipt,true);
    }
    setQuote(null);setForm(freshForm());await loadRecent();toast.success('Entrega solicitada. Entregadores online já foram avisados.');}catch(error){toast.error(error instanceof Error?error.message:'Não foi possível solicitar a entrega');}finally{setLoading(false);}}
  return <div className="container max-w-5xl space-y-5 py-6 pb-24">
    <div><h1 className="flex items-center gap-2 text-2xl font-bold"><PackageCheck className="h-6 w-6 text-primary"/>Cidade Express Envios</h1><p className="mt-1 text-sm text-muted-foreground">Despache vendas feitas por telefone, WhatsApp ou redes sociais com rastreio e confirmação por código.</p></div>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-sm">
      <span className="flex items-center gap-2"><Printer className="h-4 w-4 text-primary" /> Impressão automática de Envios: <strong>{companyId && getReceiptSettings(companyId).enabled ? 'ativada' : 'desativada'}</strong></span>
      <a className="text-primary underline underline-offset-2" href="/business/settings#configuracoes-impressao">Configurar impressora</a>
    </div>
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <Card><CardHeader><CardTitle className="text-lg">Dados do envio</CardTitle></CardHeader><CardContent className="space-y-5">
        <section className="grid gap-4 sm:grid-cols-2"><Field label="Produto ou conteúdo" required><Input value={form.productDescription} onChange={e=>update('productDescription',e.target.value)} placeholder="Ex.: 2 camisetas tamanho M"/></Field><div className="grid grid-cols-2 gap-3"><Field label="Quantidade" required><Input type="number" min="1" max="9999" value={form.quantity} onChange={e=>update('quantity',e.target.value)}/></Field><Field label="Valor da venda"><Input inputMode="decimal" value={form.merchandiseValue} onChange={e=>update('merchandiseValue',e.target.value)} placeholder="0,00"/></Field></div><Field label="Tipo de pacote"><Choice value={form.packageType} onChange={v=>update('packageType',v)} options={[['parcel','Pacote'],['document','Documento'],['food','Alimento'],['fragile','Frágil'],['other','Outro']]}/></Field><Field label="Peso aproximado (kg)"><Input inputMode="decimal" value={form.packageWeightKg} onChange={e=>update('packageWeightKg',e.target.value)} placeholder="Opcional"/></Field></section>
        <section className="grid gap-4 border-t pt-5 sm:grid-cols-2"><Field label="Destinatário" required><Input value={form.recipientName} onChange={e=>update('recipientName',e.target.value)}/></Field><Field label="Telefone" required><Input inputMode="tel" value={form.recipientPhone} onChange={e=>update('recipientPhone',e.target.value)} placeholder="(00) 00000-0000"/></Field><div className="sm:col-span-2"><Field label="Endereço completo de entrega" required><Input value={form.deliveryAddress} onChange={e=>update('deliveryAddress',e.target.value)} placeholder="Rua, número, complemento, bairro, cidade, UF e CEP"/></Field></div><Field label="Referência externa"><Input value={form.externalReference} onChange={e=>update('externalReference',e.target.value)} placeholder="Pedido do WhatsApp #123"/></Field></section>
        <section className="grid gap-4 border-t pt-5 sm:grid-cols-2"><Field label="Como o produto foi/será pago"><Choice value={form.merchandisePaymentMethod} onChange={v=>update('merchandisePaymentMethod',v)} options={[['already_paid','Já foi pago'],['cash_on_delivery','Dinheiro na entrega'],['card_on_delivery','Cartão na entrega'],['pix_on_delivery','PIX na entrega']]}/></Field><Field label="Quem paga o frete"><Choice value={form.deliveryFeePayer} onChange={v=>{setForm(current=>({...current,deliveryFeePayer:v,deliveryFeePaymentMethod:v==='company'?'company_account':'cash_on_delivery'}));setQuote(null);}} options={[['company','A loja'],['recipient','O destinatário']]}/></Field><Field label="Forma de acerto do frete"><Choice value={form.deliveryFeePaymentMethod} onChange={v=>update('deliveryFeePaymentMethod',v)} options={form.deliveryFeePayer==='company'?[['company_account','Conta da loja']]:[['cash_on_delivery','Dinheiro na entrega'],['pix_on_delivery','PIX na entrega']]}/></Field><div className="sm:col-span-2"><Field label="Observações para o entregador"><Textarea value={form.notes} onChange={e=>update('notes',e.target.value)} placeholder="Referência do local e cuidados com o pacote"/></Field></div></section>
        {!quote?<Button className="w-full rounded-xl" disabled={loading} onClick={()=>submit(false)}><Route className="mr-2 h-4 w-4"/>{loading?'Calculando rota...':'Calcular rota e preço'}</Button>:<div className="space-y-3 rounded-xl border-2 border-primary/25 bg-primary/5 p-4"><p className="flex items-center gap-2 font-semibold"><Route className="h-4 w-4"/>Confirme antes de acionar o entregador</p><div className="grid grid-cols-3 gap-2 text-center"><Metric label="Rota" value={`${quote.distanceKm.toFixed(2)} km`}/><Metric label="Previsão" value={quote.durationMinutes?`${quote.durationMinutes} min`:'—'}/><Metric label="Frete" value={money(quote.fee)}/></div><p className="text-xs text-muted-foreground">O método informado registra como a venda e o frete foram pagos. Nenhuma cobrança fictícia é criada.</p><div className="flex flex-col gap-2 sm:flex-row"><Button className="flex-1" disabled={loading} onClick={()=>submit(true)}>{loading?'Acionando...':'Confirmar e acionar entregador'}</Button><Button variant="outline" onClick={()=>setQuote(null)}>Editar dados</Button></div></div>}
      </CardContent></Card>
      <div className="space-y-4">{result&&<Card className="border-emerald-500/30"><CardContent className="space-y-3 pt-6"><p className="flex items-center gap-2 font-bold text-emerald-700"><CheckCircle2 className="h-5 w-5"/>Envio criado</p><p className="text-sm text-muted-foreground">Guarde os códigos. Eles são exibidos somente agora.</p>{createdReceipt&&<Button type="button" size="sm" variant="outline" onClick={()=>void printShipping(createdReceipt)}><Printer className="mr-2 h-4 w-4"/>Imprimir comanda do envio</Button>}<Code label="Coleta na loja" value={result.pickupCode}/><Code label="Entrega ao destinatário" value={result.deliveryCode}/><p className="flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900"><ShieldCheck className="h-4 w-4 shrink-0"/>Entregue cada código apenas à pessoa correta.</p></CardContent></Card>}
        <Card><CardHeader><CardTitle className="text-base">Envios recentes</CardTitle></CardHeader><CardContent className="space-y-3">{recent.length?recent.map(item=><div key={item.id} className="rounded-lg border p-3 text-sm"><div className="flex justify-between gap-2"><b className="truncate">{item.product_description||'Envio externo'}</b><span className="text-xs uppercase text-muted-foreground">{item.status}</span></div><p className="text-muted-foreground">{item.quantity} un. · {item.recipient_name}</p><p className="mt-1 flex items-center gap-1"><Truck className="h-3.5 w-3.5"/>{Number(item.route_distance_km||0).toFixed(2)} km · {money(item.quoted_fee)}</p>{item.courier_name&&<p className="mt-1 text-xs"><b>Entregador:</b> {item.courier_name}{item.courier_phone?` · ${item.courier_phone}`:''}{item.courier_vehicle?` · ${item.courier_vehicle}`:''}</p>}<Button type="button" variant="outline" size="sm" className="mt-2" disabled={printingId===item.id} onClick={()=>void reprintShipping(item.id)}><Printer className="mr-2 h-4 w-4"/>{printingId===item.id?'Preparando...':'Reimprimir comanda'}</Button></div>):<p className="py-6 text-center text-sm text-muted-foreground">Nenhum envio solicitado.</p>}</CardContent></Card></div>
    </div>
  </div>;
}
function Field({label,required,children}:{label:string;required?:boolean;children:React.ReactNode}){return <div className="space-y-1.5"><Label>{label}{required&&<span className="text-destructive"> *</span>}</Label>{children}</div>}
function Choice({value,onChange,options}:{value:string;onChange:(v:string)=>void;options:string[][]}){return <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={value} onChange={e=>onChange(e.target.value)}>{options.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>}
function Metric({label,value}:{label:string;value:string}){return <div className="rounded-lg bg-background p-2"><p className="text-xs text-muted-foreground">{label}</p><p className="font-bold">{value}</p></div>}
function Code({label,value}:{label:string;value:string}){return <div className="rounded-xl border bg-muted/40 p-3 text-center"><p className="text-xs text-muted-foreground">{label}</p><p className="font-mono text-2xl font-black tracking-[0.25em]">{value}</p></div>}
