import { useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

type NamedAmount = number | string | null | undefined;
interface Breakdown {
  success: boolean; message?: string; payment_status?: string;
  totals?: Record<string, NamedAmount>;
  allocations?: Record<string, NamedAmount>;
  fee_status?: string; reconciliation_status?: string;
  payments?: Array<Record<string, unknown>>;
  provider_splits?: Array<Record<string, unknown>>;
  ledger_entries?: Array<Record<string, unknown>>;
  withdrawal_fee_note?: string;
}
const currency = (v: NamedAmount) => v == null ? 'Não informado' : Number(v).toLocaleString('pt-BR', {style:'currency', currency:'BRL'});
const labels: Record<string,string> = {
  gross_total:'Valor bruto', products_subtotal:'Subtotal dos produtos', delivery_fee:'Taxa de entrega', discount:'Descontos',
  additional_fee:'Outros acréscimos', total_charged:'Total cobrado',
  platform_fee_recorded:'Comissão Cidade Express (registrada)', provider_fee_recorded:'Tarifa da instituição financeira (registrada)',
  store_net_recorded:'Líquido previsto da loja', platform_net_recorded:'Líquido previsto da plataforma', courier_net_recorded:'Líquido previsto do entregador',
};
export function SaleFinancialBreakdown({orderId}:{orderId:string}) {
  const [show,setShow]=useState(false);
  const [loading,setLoading]=useState(false);
  const [data,setData]=useState<Breakdown|null>(null);
  async function open(){
    if(show){setShow(false);return;}
    setLoading(true);
    try {
      const {data:response,error}=await supabase.rpc('ce_sale_financial_breakdown' as never,{p_order_id:orderId} as never);
      if(error)throw error;
      const result=response as Breakdown;
      if(!result?.success)throw new Error(result?.message || 'Demonstrativo indisponível');
      setData(result);setShow(true);
    }catch(e){toast.error(e instanceof Error?e.message:'Não foi possível consultar a venda');}
    finally{setLoading(false);}
  }
  return <div className="my-2" onClick={e=>e.stopPropagation()}>
    <Button type="button" variant="outline" size="sm" disabled={loading} onClick={open}>{loading?'Consultando...':show?'Ocultar financeiro':'Detalhamento financeiro'}</Button>
    {show&&data&&<section aria-label="Demonstrativo financeiro da venda" className="mt-3 rounded-lg border p-3 space-y-3 text-sm bg-background">
      <p className="font-bold">Venda #{orderId.slice(0,8)} — {data.payment_status || 'Situação não informada'}</p>
      {(['totals','allocations'] as const).map(group=><div key={group} className="space-y-1">
        <p className="font-semibold">{group==='totals'?'Composição da venda':'Distribuição registrada / prevista'}</p>
        {Object.entries(data[group]||{}).map(([key,value])=><div className="flex justify-between gap-3" key={key}><span>{labels[key]||key}</span><strong className="text-right">{currency(value)}</strong></div>)}
      </div>)}
      <p className="text-xs text-muted-foreground">Tarifas do provedor pertencem à instituição processadora do pagamento, não constituem receita do Cidade Express. O valor exato depende da conciliação bancária.</p>
      <p className="text-xs font-medium">Conciliação: {data.reconciliation_status==='SEM_REPASSES_CONCILIADOS'?'Sem repasses conciliados ainda':data.reconciliation_status || 'não informada'}</p>
      <p className="text-xs">Cobranças: {data.payments?.length??0} • Splits registrados: {data.provider_splits?.length??0} • Lançamentos: {data.ledger_entries?.length??0}</p>
      {(data.provider_splits||[]).map((s,i)=><div key={i} className="text-xs border-t py-1">Repasse {String(s.recipient_type||'')}: {currency(s.amount as NamedAmount)} — {String(s.provider_status||s.status||'pendente de confirmação')}</div>)}
      <p className="text-xs text-muted-foreground">Taxas de saque devem constar no extrato do saque, separadamente da venda. Dados previstos não comprovam liquidação bancária.</p>
    </section>}
  </div>;
}
