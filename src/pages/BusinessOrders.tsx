import { StoreDeliveryButton } from '@/components/StoreDelivery';
import QRCode from 'qrcode';
import { SaleFinancialBreakdown } from '@/components/SaleFinancialBreakdown';

import { useState, useEffect, useRef } from 'react';
import { getReceiptDeviceId, getReceiptSettings, printReceipt, type ReceiptSettings, type ReceiptCompany } from '@/lib/receipt-print';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bell, Package, CheckCircle2, Clock, MapPin, Phone,
  User, XCircle, AlertCircle, RefreshCw, ChevronDown, ChevronUp,
  ShieldCheck, Loader2, CalendarDays, Printer, Share2
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { OrderChat } from '@/components/OrderChat';
import { CourierRouteTracking } from '@/components/CourierRouteTracking';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { supabase } from '@/integrations/supabase/client';
import { orderService } from '@/services';
import chatService from '@/services/chatService';
import { useAuth } from '@/lib/auth-context';
import { ORDER_STATUS_LABELS, ORDER_STATUS_COLORS, COMPANY_ORDER_STATUS } from '@/lib/types';

function formatPrice(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function getTimeAgo(dateString: string) {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  
  if (diffMins < 1) return 'Agora';
  if (diffMins < 60) return `${diffMins} min atrás`;
  
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h atrás`;
  
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d atrás`;
}

function getDeadlineInfo(order: Order) {
  if (['delivered', 'cancelled'].includes(order.status)) return null;
  const due = order.delivery_due_at
    ? new Date(order.delivery_due_at)
    : new Date(new Date(order.created_at).getTime() + Number(order.estimated_delivery_minutes || 45) * 60000);
  const minutes = Math.ceil((due.getTime() - Date.now()) / 60000);
  if (minutes < 0) return { label: `${Math.abs(minutes)} min atrasado`, className: 'bg-red-100 text-red-700' };
  if (minutes <= 15) return { label: `${minutes} min restantes`, className: 'bg-amber-100 text-amber-800' };
  return { label: `Prazo ${due.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`, className: 'bg-emerald-100 text-emerald-700' };
}

interface OrderItem {
  id: string;
  product_id: string;
  quantity: number;
  price: number;
  notes?: string | null;
  product?: { name: string; image?: string };
}

interface Order {
  id: string;
  client_id: string;
  company_id: string;
  courier_id?: string;
  store_delivery?: boolean;
  customer_code_is_birth_date?: boolean;
  fulfillment_type?: 'delivery' | 'pickup' | 'service';
  scheduled_start_at?: string;
  scheduled_end_at?: string;
  status: string;
  is_advance_order?: boolean;
  expected_store_open_at?: string | null;
  advance_resolution_status?: string | null;
  total_price: number;
  delivery_fee: number;
  payment_method?: string;
  payment_status?: string;
  delivery_address: string;
  delivery_latitude?: number | null;
  delivery_longitude?: number | null;
  notes?: string;
  cancellation_reason?: string;
  created_at: string;
  updated_at?: string;
  delivery_due_at?: string | null;
  estimated_delivery_minutes?: number;
  items: OrderItem[];
  client?: { name?: string; phone?: string };
  company?: { name: string; latitude?: number | null; longitude?: number | null };
}

interface GroupedOrders {
  awaiting: Order[];
  new: Order[];
  preparing: Order[];
  ready: Order[];
  onDelivery: Order[];
  history: Order[];
}

export default function BusinessOrders() {
  const { user } = useAuth();
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [receiptSettings, setReceiptSettings] = useState<ReceiptSettings>({enabled:false,paper:'80',copies:1});
  const [receiptCompany, setReceiptCompany] = useState<ReceiptCompany>({name:'Estabelecimento'});
  const settingsRef = useRef(receiptSettings);
  const printInFlightRef = useRef<Set<string>>(new Set());
  const fetchSequenceRef = useRef(0);
  const statusFingerprintRef=useRef('');
  const printDeviceRef = useRef<string>('');
  useEffect(()=>{ printDeviceRef.current=getReceiptDeviceId(); },[]);
  useEffect(()=>{settingsRef.current=receiptSettings},[receiptSettings]);
  const sendToPrinter = async (order:Order):Promise<boolean>=> {
    const config=settingsRef.current;
    // O comprovante usa o valor de cobrança salvo, não uma taxa simulada.
    const {data:payment,error}=await supabase.from('payments')
      .select('amount,status,payment_method').eq('order_id',order.id).eq('status','confirmed').order('created_at',{ascending:false}).limit(1).maybeSingle();
    if(error) {toast.error('Não foi possível consultar o valor pago; impressão cancelada para evitar cupom incorreto.');return false;}
    const charged=payment ? Number(payment.amount) : Number(order.total_price);
    const processingFee=payment ? Math.max(0,Math.round((charged-Number(order.total_price))*100)/100) : 0;
    let pickupQrSvg:string|undefined;
    let pickupCollectionCode:string|undefined;
    if(order.fulfillment_type==='delivery' && !order.store_delivery) {
      try {
        const {data:collectionCode,error:codeError}=await supabase.rpc('ce_store_collection_code',{p_order_id:order.id});
        if(codeError || typeof collectionCode!=='string' || !/^[0-9]{6}$/.test(collectionCode))throw new Error('Código de coleta indisponível');
        pickupCollectionCode=collectionCode;
        pickupQrSvg=await QRCode.toString(`CECOLLECT:${order.id}:${collectionCode}`,{
          type:'svg',margin:2,width:220,errorCorrectionLevel:'M'
        });
      } catch(err) {
        console.error('Falha ao gerar QR Code da comanda',err);
        toast.error('Falha na geração do QR Code. Tente imprimir novamente.');
        return false;
      }
    }
    // A RLS de users não deixa a loja consultar perfis de clientes diretamente.
    // Este RPC retorna somente os dados do cliente pertencente a este pedido.
    const {data:receiptClient,error:receiptClientError}=await (supabase as any).rpc('ce_receipt_customer',{p_order_id:order.id});
    if(receiptClientError) console.warn('Não foi possível recuperar cliente para a comanda',receiptClientError);
    const receiptName=typeof receiptClient?.name==='string' && receiptClient.name.trim()
      ? receiptClient.name.trim() : order.client?.name;
    const printable={...order,client:{name:receiptName,phone:receiptClient?.phone || order.client?.phone},pickup_qr_svg:pickupQrSvg,pickup_collection_code:pickupCollectionCode,processing_fee:processingFee,payment_total:charged,
      payment_method:payment?.payment_method || order.payment_method};
    // Uma ação de impressão por clique: múltiplos diálogos são bloqueados no mobile.
    return printReceipt(printable,receiptCompany,config.paper);
  };

  const channelRef = useRef<any>(null);
  const [orders, setOrders] = useState<GroupedOrders>({
    awaiting: [],
    new: [],
    preparing: [],
    ready: [],
    onDelivery: [],
    history: []
  });
  const [isLoading, setIsLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [orderToCancel, setOrderToCancel] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Estado do modal de verificação de código de coleta
  const [pickupModal, setPickupModal] = useState<{ orderId: string; kind: 'courier' | 'customer'; length: 4 | 6 } | null>(null);
  const [pickupCodeInput, setPickupCodeInput] = useState('');
  const [pickupCodeError, setPickupCodeError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState('new');
  const [ordersLoadError, setOrdersLoadError] = useState<string | null>(null);

  useEffect(() => {
    loadCompanyAndOrders();
  }, []);

  // Realtime: atualizar automaticamente quando companyId estiver disponível
  useEffect(() => {
    if (!companyId) return;

    loadOrders();

    // Subscrever a mudanças em orders desta empresa
    channelRef.current = supabase
      .channel(`business-orders-${companyId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'orders',
        filter: `company_id=eq.${companyId}`,
      }, () => {
        loadOrders();
      })
      .subscribe();

    // Reconciliar mesmo quando o Realtime estiver indisponível (plano gratuito / rede móvel).
    // Consulta de status leve para não sobrecarregar Supabase no plano gratuito.
    let polling=false;
    const poll=async()=>{
      if(document.hidden||polling)return;
      polling=true;
      try{
        const {data,error}=await supabase.from('orders').select('id,status,payment_status,updated_at')
          .eq('company_id',companyId).order('created_at',{ascending:false}).limit(200);
        if(error)throw error;
        const next=JSON.stringify((data||[]).map(r=>[r.id,r.status,r.payment_status,r.updated_at]));
        if(next!==statusFingerprintRef.current)await loadOrders();
      }catch(e){setOrdersLoadError('Erro ao verificar os pedidos. Nova tentativa automática em 10 segundos.');console.warn('[store-status] Sonda indisponível',e)}
      finally{polling=false;}
    };
    const interval = window.setInterval(() => { void poll(); }, 10000);
    const onFocus = () => { if (!document.hidden) void loadOrders(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      if (channelRef.current) supabase.removeChannel(channelRef.current);
    };
  }, [companyId]);

  useEffect(()=>{const handler=(event:Event)=>{const id=(event as CustomEvent<string>).detail;const all=[...orders.awaiting,...orders.new,...orders.preparing,...orders.ready,...orders.onDelivery,...orders.history];const found=all.find(o=>o.id===id);if(found)void sendToPrinter(found);};window.addEventListener('ce-print-order',handler);return()=>window.removeEventListener('ce-print-order',handler);},[orders,receiptCompany]);
  useEffect(()=>{const handler=(event:Event)=>{const id=(event as CustomEvent<string>).detail;const all=[...orders.awaiting,...orders.new,...orders.preparing,...orders.ready,...orders.onDelivery,...orders.history];const order=all.find(o=>o.id===id);if(!order)return;
    const message=[`CIDADE EXPRESS • COMANDA NÃO FISCAL`,`Pedido #${order.id.slice(0,8).toUpperCase()}`,`Cliente: ${order.client?.name||'Não informado'}`,`Status: ${order.status}`, ...order.items.map(item=>`${item.quantity}x ${item.product?.name||'Produto'} — ${formatPrice(item.price*item.quantity)}${item.notes ? `\n  OBS. ITEM: ${item.notes}` : ''}`),`Entrega: ${formatPrice(order.delivery_fee||0)}`,`Total do pedido: ${formatPrice(order.total_price)}`,`Pagamento: ${order.payment_status==='paid'?'Confirmado':order.payment_status||'Pendente'}`, order.delivery_address?`Endereço: ${order.delivery_address}`:'', order.notes?`Observações: ${order.notes}`:''].filter(Boolean).join('\n');
    if(navigator.share){void navigator.share({title:`Cidade Express #${order.id.slice(0,8)}`,text:message}).catch(()=>{});}
    else if(navigator.clipboard){void navigator.clipboard.writeText(message).then(()=>toast.success('Comanda copiada. Cole no WhatsApp ou chat.')).catch(()=>toast.error('Não foi possível copiar a comanda.'));}
    else toast.error('Compartilhamento não disponível neste navegador.');
  };window.addEventListener('ce-share-order',handler);return()=>window.removeEventListener('ce-share-order',handler);},[orders]);

  const loadCompanyAndOrders = async () => {
    try {
      // Buscar empresa do usuário
      const { data: companies, error } = await supabase
        .from('companies')
        .select('id,name,address,city,state,phone,cnpj')
        .eq('owner_id', user?.id)
        .limit(1)
        .maybeSingle();

      if (error) throw error;
      
      if (companies) {
        setCompanyId(companies.id);
        setReceiptCompany({name:companies.name,address:companies.address,city:companies.city,state:companies.state,phone:companies.phone,cnpj:companies.cnpj});
        setReceiptSettings(getReceiptSettings(companies.id));
        printInFlightRef.current.clear();
      }
    } catch (error) {
      console.error('Erro ao carregar empresa:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const loadOrders = async () => {
    if (!companyId) return;

    const sequence=++fetchSequenceRef.current;
    try {
      const { data, error } = await supabase
        .from('orders')
        .select(`
          id, client_id, company_id, courier_id, store_delivery, customer_code_is_birth_date, status, is_advance_order, expected_store_open_at, advance_resolution_status, total_price, delivery_fee,
          delivery_address, delivery_city, delivery_state, delivery_latitude, delivery_longitude, payment_method, payment_status,
          notes, cancellation_reason, cancelled_by, cancelled_at, fulfillment_type, service_completed_at,
          scheduled_start_at, scheduled_end_at, delivery_due_at, estimated_delivery_minutes, created_at, updated_at,
          client:users!orders_client_id_fkey(name, phone),
          company:order_companies(name, latitude, longitude),
          items:order_items(*, product:products(name, image))
        `)
        .eq('company_id', companyId)
        .order('created_at', { ascending: false })
        .limit(200);

      // Os relacionamentos auxiliares não podem esconder um pedido pago.
      // Caso um join falhe (RLS, schema, indisponibilidade), carregar ao menos
      // os pedidos-base e os itens usando consultas independentes.
      let safeData: any[] = data || [];
      if (error) {
        console.error('Consulta detalhada do Kanban falhou; recuperando pedidos-base:', error);
        const fallback = await supabase.from('orders').select(`
          id, client_id, company_id, courier_id, store_delivery, customer_code_is_birth_date, status, is_advance_order, expected_store_open_at, advance_resolution_status, total_price, delivery_fee,
          delivery_address, delivery_city, delivery_state, delivery_latitude, delivery_longitude,
          payment_method, payment_status, notes, cancellation_reason, cancelled_by, cancelled_at,
          fulfillment_type, service_completed_at, scheduled_start_at, scheduled_end_at,
          delivery_due_at, estimated_delivery_minutes, created_at, updated_at
        `).eq('company_id', companyId).order('created_at', {ascending:false}).limit(200);
        if (fallback.error) throw fallback.error;
        safeData = (fallback.data || []).map(row => ({...row, items: []}));
        if (safeData.length) {
          const ids=safeData.map(row=>row.id);
          const {data:recoveredItems,error:itemError}=await supabase.from('order_items')
            .select('id,order_id,product_id,quantity,price,notes,product:products(name,image)').in('order_id',ids);
          if (!itemError && recoveredItems) {
            const byOrder = new Map<string, any[]>();
            for (const item of recoveredItems as any[]) byOrder.set(item.order_id,[...(byOrder.get(item.order_id)||[]),item]);
            safeData=safeData.map(row=>({...row,items:byOrder.get(row.id)||[]}));
          }
        }
        setOrdersLoadError('Detalhes de alguns pedidos temporariamente indisponíveis. Pedidos recuperados diretamente do banco.');
      } else { setOrdersLoadError(null); }
      if (sequence !== fetchSequenceRef.current) return;
      statusFingerprintRef.current=JSON.stringify(safeData.map(r=>[r.id,r.status,r.payment_status,r.updated_at]));

      // Pedidos pagos durante o fechamento permanecem como novos até o aceite da loja.
        // A flag advance_resolution_status não libera preparo nem atribuição de entregador.
        // Agrupar por status
      const grouped: GroupedOrders = {
        awaiting: [],
        new: [],
        preparing: [],
        ready: [],
        onDelivery: [],
        history: []
      };

      safeData.forEach(order => {
        const normalizedOrder = {
          ...order,
          client: Array.isArray(order.client) ? order.client[0] : order.client,
          company: Array.isArray(order.company) ? order.company[0] : order.company,
          items: Array.isArray(order.items) ? order.items : [],
        } as unknown as Order;
        switch (order.status) {
          case 'pending':
            // Nunca permitir aceite sem a confirmação transacional no banco.
            grouped.awaiting.push(normalizedOrder);
            break;
          case 'paid':
            grouped.new.push(normalizedOrder);
            break;
          case 'accepted_by_store':
          case 'preparing':
            grouped.preparing.push(normalizedOrder);
            break;
          case 'ready':
          case 'waiting_courier':
            grouped.ready.push(normalizedOrder);
            break;
          case 'on_delivery':
          case 'picked_up':
            grouped.onDelivery.push(normalizedOrder);
            break;
          case 'delivered':
          case 'cancelled':
            grouped.history.push(normalizedOrder);
            break;
          default:
            // Não ocultar novos estados ou estados legados do lojista.
            grouped.history.push(normalizedOrder);
            break;
        }
      });

      setOrders(grouped);
      // Recupera pedidos recentes inclusive na primeira abertura do painel.
      // A RPC arbitra a estação; o navegador pode exigir um toque para imprimir.
      if (settingsRef.current.enabled && !document.hidden) {
        for (const order of grouped.new) {
          if (Date.now() - new Date(order.created_at).getTime() > 24 * 60 * 60_000) continue;
          if (printInFlightRef.current.has(order.id)) continue;
          const key=`ce-print-attempt-${companyId}-${order.id}`;
          if (localStorage.getItem(key)) continue;
          printInFlightRef.current.add(order.id);
          try {
            const {data:claimed,error:claimError}=await (supabase as any).rpc('ce_claim_order_print',{p_order_id:order.id,p_device_id:printDeviceRef.current||getReceiptDeviceId()});
            if(claimError) { console.error('Reserva da impressão',claimError); continue; }
            if(claimed) {
              const prepared=await sendToPrinter(order);
              if(prepared) localStorage.setItem(key,new Date().toISOString());
              else toast.error(`Impressão do pedido #${order.id.slice(0,8)} não iniciada. Use o botão Imprimir.`);
            }
          } catch(err) { console.error('Impressão automática',err); }
          finally {printInFlightRef.current.delete(order.id);}
        }
      }

    } catch (error) {
      console.error('Erro ao carregar pedidos:', error);
      if (sequence === fetchSequenceRef.current) {
        setOrdersLoadError('Falha ao atualizar os pedidos. Use Atualizar; se persistir, verifique a conexão e o acesso da loja.');
        toast.error('Não foi possível atualizar o Kanban. Os pedidos anteriores permanecem na tela.');
      }
    }
  };

  const handleAcceptOrder = async (orderId: string) => {
    setProcessingId(orderId);
    try {
      await orderService.acceptOrder(orderId);

      // Historico e notificacao sao gerados por triggers do banco.

      // Mensagem de sistema no chat
      chatService.sendSystemMessage(orderId, '✅ Loja confirmou o pedido').catch(() => null);

      toast.success('Pedido aceito!');
      loadOrders();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao aceitar pedido');
    } finally {
      setProcessingId(null);
    }
  };

  const handleStartPreparing = async (orderId: string) => {
    setProcessingId(orderId);
    try {
      await orderService.startPreparing(orderId);

      // Historico e notificacao sao gerados por triggers do banco.

      chatService.sendSystemMessage(orderId, '👨‍🍳 Pedido em preparo').catch(() => null);

      toast.success('Iniciando preparação!');
      loadOrders();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao atualizar pedido');
    } finally {
      setProcessingId(null);
    }
  };

  const handleMarkReady = async (orderId: string) => {
    setProcessingId(orderId);
    try {
      const updatedOrder = await orderService.markReadyForPickup(orderId);
      const isService = updatedOrder.fulfillmentType === 'service';
      const isCustomerPickup = updatedOrder.fulfillmentType === 'pickup';

      // Historico e notificacao sao gerados por triggers do banco.

      chatService.sendSystemMessage(orderId, isService ? '✅ Serviço marcado como concluído pelo estabelecimento' : isCustomerPickup ? '🏪 Pedido pronto para retirada na loja' : '📦 Pedido pronto! Aguardando entregador').catch(() => null);

      // Distribuir entrega para entregadores próximos
      if (!isService && !isCustomerPickup) try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
          const functionUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/distribute-delivery`;
          await fetch(functionUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ orderId }),
          });
        }
      } catch (distError) {
        console.error('Erro ao distribuir entrega:', distError);
      }

      toast.success(isService ? 'Serviço concluído com sucesso.' : isCustomerPickup ? 'Pedido pronto. Agora valide o código quando o cliente chegar.' : 'Pedido pronto para entrega! Entregadores estão sendo notificados.');
      loadOrders();
    } catch (error: any) {
      toast.error(error.message || 'Erro ao atualizar pedido');
    } finally {
      setProcessingId(null);
    }
  };

  const handleCancelClick = (order: Order) => {
    setOrderToCancel(order);
    setCancelReason('');
    setCancelDialogOpen(true);
  };

  const handleConfirmCancel = async () => {
    if (!orderToCancel || !cancelReason.trim()) {
      toast.error('Informe o motivo do cancelamento');
      return;
    }
    
    setProcessingId(orderToCancel.id);
    try {
      const { data, error } = await supabase.functions.invoke('cancel-order', {
        body: { orderId: orderToCancel.id, reason: cancelReason },
      });
      if (error || !data?.success) throw new Error(data?.error || error?.message || 'Nao foi possivel cancelar o pedido');

      toast.success('Pedido cancelado');

      // Notificar cliente
      if (orderToCancel) {
        chatService.sendSystemMessage(
          orderToCancel.id, `❌ Pedido cancelado pela loja. Motivo: ${cancelReason}`
        ).catch(() => null);
      }

      loadOrders();
      setCancelDialogOpen(false);
    } catch (error: any) {
      toast.error(error.message || 'Erro ao cancelar pedido');
    } finally {
      setProcessingId(null);
      setOrderToCancel(null);
    }
  };

  // Abrir modal de confirmação de coleta
  const handleOpenPickupModal = (orderId: string, kind: 'courier' | 'customer' = 'courier', length: 4 | 6 = 6) => {
    setPickupCodeInput('');
    setPickupCodeError('');
    setPickupModal({ orderId, kind, length });
  };

  // Confirmar coleta: loja verifica que entregador mostrou o código correto
  const handleConfirmPickup = async () => {
    if (!pickupModal) return;
    setIsVerifying(true);
    try {
      const rpcName = pickupModal.kind === 'customer' ? 'confirm_customer_pickup' : 'confirm_pickup';
      const { data, error } = await supabase.rpc(rpcName, {
        p_order_id: pickupModal.orderId, p_code: pickupCodeInput.trim(),
      });
      if (error) throw error;
      if (data !== true) {
        setPickupCodeError(`Código incorreto. Confira os ${pickupModal.length} dígitos no app ${pickupModal.kind === 'customer' ? 'do cliente' : 'do entregador'}.`);
        return;
      }

      toast.success(pickupModal.kind === 'customer' ? 'Retirada confirmada e pedido concluído.' : 'Coleta confirmada! Pedido saiu para entrega. 🚴');
      setPickupModal(null);
      loadOrders();
    } catch (err: any) {
      toast.error(err.message || 'Erro ao confirmar coleta');
    } finally {
      setIsVerifying(false);
    }
  };

  const toggleExpand = (orderId: string) => {
    setExpandedOrders(prev => {
      const newSet = new Set(prev);
      if (newSet.has(orderId)) {
        newSet.delete(orderId);
      } else {
        newSet.add(orderId);
      }
      return newSet;
    });
  };

  const getStatusInfo = (status: string) => {
    return COMPANY_ORDER_STATUS[status] || { 
      label: ORDER_STATUS_LABELS[status as keyof typeof ORDER_STATUS_LABELS] || status, 
      color: 'bg-muted text-muted-foreground' 
    };
  };

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!companyId) {
    return (
      <div className="container py-8 text-center">
        <Package className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
        <h2 className="text-lg font-semibold">Nenhuma empresa cadastrada</h2>
        <p className="text-sm text-muted-foreground">
          Configure sua empresa para ver os pedidos.
        </p>
      </div>
    );
  }

  const newOrdersCount = orders.new.length;
  const preparingCount = orders.preparing.length;
  const readyCount = orders.ready.length;

  return (
    <div className="container py-4 pb-20">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="font-display text-lg font-bold text-foreground">Pedidos</h1>
        <Button variant="outline" size="sm" onClick={loadOrders}>
          <RefreshCw className="mr-1 h-3.5 w-3.5" /> Atualizar
        </Button>
      </div>

      {ordersLoadError && <div role="alert" className="mb-4 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-amber-800">{ordersLoadError}</div>}
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 text-sm">
        <Printer className="h-4 w-4" aria-hidden="true" />
        <span>Impressão automática: <strong>{receiptSettings.enabled ? 'ativada' : 'desativada'}</strong> · Bobina {receiptSettings.paper} mm</span>
        <Button asChild size="sm" variant="outline"><Link to="/business/settings">Configurar impressão e testar</Link></Button>
        <span className="w-full text-xs text-muted-foreground">Sem impressora? Use o botão Compartilhar de cada pedido para enviar a comanda pelo celular. Impressão Wi-Fi depende de uma impressora instalada e acessível pelo sistema operacional.</span>
      </div>
      {/* Notificação de novos pedidos */}
      {newOrdersCount > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-4 flex items-center gap-3 rounded-xl bg-warning/10 p-4"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-warning/20">
            <Bell className="h-5 w-5 text-warning" />
          </div>
          <div className="flex-1">
            <p className="font-semibold text-foreground">
              {newOrdersCount === 1 ? 'Novo pedido!' : `${newOrdersCount} novos pedidos!`}
            </p>
            <p className="text-xs text-muted-foreground">
              Aceite rapidamente para iniciar o preparo
            </p>
          </div>
          <Badge className="bg-warning text-warning-foreground">
            {newOrdersCount}
          </Badge>
        </motion.div>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-3 sm:grid-cols-6 h-auto gap-1">
          <TabsTrigger value="awaiting" className="text-xs">Aguardando ({orders.awaiting.length})</TabsTrigger>
          <TabsTrigger value="new" className="relative text-xs">
            Novos
            {newOrdersCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-warning text-[10px] font-bold text-warning-foreground">
                {newOrdersCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="preparing" className="relative text-xs">
            Preparando
            {preparingCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                {preparingCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="ready" className="relative text-xs">
            Prontos
            {readyCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-success text-[10px] font-bold text-success-foreground">
                {readyCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="delivery" className="text-xs">Entrega</TabsTrigger>
          <TabsTrigger value="history" className="text-xs">Histórico</TabsTrigger>
        </TabsList>

        <TabsContent value="awaiting" className="mt-4 space-y-3">
          <p className="text-sm text-muted-foreground">Pedidos criados que aguardam a confirmação de pagamento. A loja não pode preparar antes da confirmação.</p>
          {orders.awaiting.map(order=><OrderCard key={order.id} order={order} isExpanded={expandedOrders.has(order.id)} onToggleExpand={()=>toggleExpand(order.id)} statusInfo={{label:'Aguardando pagamento',color:'bg-amber-100 text-amber-800'}} showActions={false} actionType="history" />)}
        </TabsContent>

        {/* Novos Pedidos */}
        <TabsContent value="new" className="mt-4 space-y-3">
          {orders.new.some(order => order.is_advance_order) && (
            <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Há pedido(s) antecipado(s) já pagos. Confirme o aceite quando a loja abrir; até lá eles não devem seguir para preparo ou entrega.
            </div>
          )}
          {orders.new.length === 0 ? (
            <div className="flex min-h-[30vh] flex-col items-center justify-center text-center">
              <Bell className="mb-3 h-12 w-12 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">Nenhum pedido novo</p>
            </div>
          ) : (
            orders.new.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                isExpanded={expandedOrders.has(order.id)}
                onToggleExpand={() => toggleExpand(order.id)}
                statusInfo={order.is_advance_order ? { label: 'Pago • antecipado — confirmar após abertura', color: 'bg-amber-100 text-amber-800' } : getStatusInfo(order.status)}
                isProcessing={processingId === order.id}
                onAccept={() => handleAcceptOrder(order.id)}
                onCancel={() => handleCancelClick(order)}
                showActions={true}
                actionType="new"
              />
            ))
          )}
        </TabsContent>

        {/* Em Preparação */}
        <TabsContent value="preparing" className="mt-4 space-y-3">
          {orders.preparing.length === 0 ? (
            <div className="flex min-h-[30vh] flex-col items-center justify-center text-center">
              <Package className="mb-3 h-12 w-12 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">Nenhum pedido em preparação</p>
            </div>
          ) : (
            orders.preparing.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                isExpanded={expandedOrders.has(order.id)}
                onToggleExpand={() => toggleExpand(order.id)}
                statusInfo={getStatusInfo(order.status)}
                isProcessing={processingId === order.id}
                onStartPreparing={() => handleStartPreparing(order.id)}
                onReady={() => handleMarkReady(order.id)}
                onStoreDeliveryUpdated={loadOrders}
                onCancel={() => handleCancelClick(order)}
                showActions={true}
                actionType="preparing"
              />
            ))
          )}
        </TabsContent>

        {/* Prontos para Entrega */}
        <TabsContent value="ready" className="mt-4 space-y-3">
          {orders.ready.length === 0 ? (
            <div className="flex min-h-[30vh] flex-col items-center justify-center text-center">
              <CheckCircle2 className="mb-3 h-12 w-12 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">Nenhum pedido pronto para entrega</p>
            </div>
          ) : (
            orders.ready.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                isExpanded={expandedOrders.has(order.id)}
                onToggleExpand={() => toggleExpand(order.id)}
                statusInfo={getStatusInfo(order.status)}
                isProcessing={processingId === order.id}
                onCancel={() => handleCancelClick(order)}
                onConfirmPickup={() => handleOpenPickupModal(order.id, 'customer', order.customer_code_is_birth_date ? 4 : 6)}
                showActions={true}
                onStoreDeliveryUpdated={loadOrders}
                actionType="ready"
              />
            ))
          )}
        </TabsContent>

        {/* Em Entrega */}
        <TabsContent value="delivery" className="mt-4 space-y-3">
          {orders.onDelivery.length === 0 ? (
            <div className="flex min-h-[30vh] flex-col items-center justify-center text-center">
              <Package className="mb-3 h-12 w-12 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">Nenhum pedido em entrega</p>
            </div>
          ) : (
            orders.onDelivery.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                isExpanded={expandedOrders.has(order.id)}
                onToggleExpand={() => toggleExpand(order.id)}
                statusInfo={getStatusInfo(order.status)}
                onConfirmPickup={order.status === 'on_delivery' ? () => handleOpenPickupModal(order.id) : undefined}
                onStoreDeliveryUpdated={loadOrders}
                showActions={(order.status === 'on_delivery' && !order.customer_code_is_birth_date) || Boolean(order.store_delivery)}
                actionType="delivery"
              />
            ))
          )}
        </TabsContent>

        {/* Histórico */}
        <TabsContent value="history" className="mt-4 space-y-3">
          {orders.history.length === 0 ? (
            <div className="flex min-h-[30vh] flex-col items-center justify-center text-center">
              <Clock className="mb-3 h-12 w-12 text-muted-foreground/30" />
              <p className="text-sm text-muted-foreground">Nenhum pedido no histórico</p>
            </div>
          ) : (
            orders.history.map((order) => (
              <OrderCard
                key={order.id}
                order={order}
                isExpanded={expandedOrders.has(order.id)}
                onToggleExpand={() => toggleExpand(order.id)}
                statusInfo={getStatusInfo(order.status)}
                showActions={false}
                actionType="history"
              />
            ))
          )}
        </TabsContent>
      </Tabs>

      {/* Dialog de Cancelamento */}
      <AlertDialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-destructive" />
              Cancelar Pedido
            </AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja cancelar o pedido #{orderToCancel?.id.slice(0, 8)}?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4">
            <Label htmlFor="reason" className="text-sm font-medium">
              Motivo do cancelamento *
            </Label>
            <Textarea
              id="reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Informe o motivo do cancelamento..."
              className="mt-2"
              rows={3}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={processingId === orderToCancel?.id}>
              Voltar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmCancel}
              disabled={processingId === orderToCancel?.id || !cancelReason.trim()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {processingId === orderToCancel?.id ? 'Cancelando...' : 'Cancelar Pedido'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Modal: Confirmar Código de Coleta */}
      <Dialog open={!!pickupModal} onOpenChange={(open) => { if (!open) setPickupModal(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
               Confirmar {pickupModal?.kind === 'customer' ? 'Retirada do Cliente' : 'Código de Coleta'}
            </DialogTitle>
            <DialogDescription>
               Peça {pickupModal?.kind === 'customer' ? 'ao cliente' : 'ao entregador'} que exiba o código no app e confirme digitando abaixo.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
             <Label>Digite o código exibido {pickupModal?.kind === 'customer' ? 'pelo cliente' : 'pelo entregador'}</Label>
            <Input
              placeholder={`${pickupModal?.length ?? 6} dígitos`}
              value={pickupCodeInput}
              onChange={(e) => {
                setPickupCodeInput(e.target.value.replace(/\D/g, '').slice(0, pickupModal?.length ?? 6));
                setPickupCodeError('');
              }}
              className={`text-center font-mono text-xl tracking-[0.3em] ${pickupCodeError ? 'border-destructive' : ''}`}
              maxLength={pickupModal?.length ?? 6}
              autoFocus
            />
            {pickupCodeError && (
              <p className="text-xs text-destructive">{pickupCodeError}</p>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setPickupModal(null)} disabled={isVerifying}>
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmPickup}
              disabled={isVerifying || pickupCodeInput.length !== pickupModal?.length}
            >
              {isVerifying
                ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                : <ShieldCheck className="mr-2 h-4 w-4" />}
              {pickupModal?.kind === 'customer' ? 'Confirmar retirada' : 'Confirmar coleta'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}

// Componente do Card de Pedido
interface OrderCardProps {
  order: Order;
  isExpanded: boolean;
  onToggleExpand: () => void;
  statusInfo: { label: string; color: string };
  isProcessing?: boolean;
  onAccept?: () => void;
  onStartPreparing?: () => void;
  onReady?: () => void;
  onCancel?: () => void;
  onConfirmPickup?: () => void;
  onStoreDeliveryUpdated?: () => void;
  showActions: boolean;
  actionType: 'new' | 'preparing' | 'ready' | 'delivery' | 'history';
}

function OrderCard({
  order,
  isExpanded,
  onToggleExpand,
  statusInfo,
  isProcessing,
  onAccept,
  onStartPreparing,
  onReady,
  onCancel,
  onConfirmPickup,
  onStoreDeliveryUpdated,
  showActions,
  actionType,
}: OrderCardProps) {
  const deadline = getDeadlineInfo(order);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="rounded-xl border bg-card overflow-hidden"
    >
      {/* Header */}
      <div 
        className="flex items-center justify-between p-4 cursor-pointer"
        onClick={onToggleExpand}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
            <Package className="h-5 w-5 text-primary" />
          </div>
          <div>
            <p className="font-semibold text-foreground">
              #{order.id.slice(0, 8)}
            </p>
            <p className="text-xs text-muted-foreground">
              {getTimeAgo(order.created_at)} • {order.items.length} {order.items.length === 1 ? 'item' : 'itens'}
            </p>
            {deadline && <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${deadline.className}`}><Clock className="mr-1 h-3 w-3" />{deadline.label}</span>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" title="Compartilhar comanda no celular" aria-label={`Compartilhar pedido ${order.id.slice(0,8)}`} onClick={e=>{e.stopPropagation();window.dispatchEvent(new CustomEvent('ce-share-order',{detail:order.id}));}} className="rounded border p-2 hover:bg-muted"><Share2 className="h-4 w-4"/></button>
          <button type="button" title="Reimprimir comanda" aria-label={`Imprimir pedido ${order.id.slice(0,8)}`} onClick={e=>{e.stopPropagation();window.dispatchEvent(new CustomEvent('ce-print-order',{detail:order.id}));}} className="rounded border p-2 hover:bg-muted"><Printer className="h-4 w-4"/></button>
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusInfo.color}`}>
            {statusInfo.label}
          </span>
          {isExpanded ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
      </div>

      {/* Expanded Content */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="border-t px-4 py-3">
              <div className="mb-3 flex justify-end">
                <Button variant="outline" size="sm" asChild onClick={(event) => event.stopPropagation()}>
                  <Link to={`/business/orders/${order.id}`}>Ver detalhes completos</Link>
                </Button>
              </div>
              <SaleFinancialBreakdown orderId={order.id} />
              {/* Cliente */}
              <div className="mb-3">
                <p className="text-xs font-medium text-muted-foreground mb-1">Cliente</p>
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm font-medium">{order.client?.name || 'Cliente'}</span>
                  {order.client?.phone && (
                    <a 
                      href={`tel:${order.client.phone}`}
                      className="ml-auto text-primary"
                    >
                      <Phone className="h-4 w-4" />
                    </a>
                  )}
                </div>
              </div>

              {/* Endereço de Entrega */}
              {order.fulfillment_type === 'service' && order.scheduled_start_at && (
                <div className="mb-3 rounded-lg border border-primary/20 bg-primary/5 p-3">
                  <p className="mb-1 flex items-center gap-2 text-xs font-medium text-muted-foreground"><CalendarDays className="h-4 w-4 text-primary" />Horário confirmado</p>
                  <p className="text-sm font-semibold">{new Date(order.scheduled_start_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })}</p>
                </div>
              )}

              <div className="mb-3">
                <p className="text-xs font-medium text-muted-foreground mb-1">{order.fulfillment_type === 'service' ? 'Atendimento' : order.fulfillment_type === 'pickup' ? 'Modalidade' : 'Endereço de Entrega'}</p>
                <div className="flex items-start gap-2">
                  <MapPin className="h-4 w-4 text-muted-foreground mt-0.5" />
                  <span className="text-sm">{order.fulfillment_type === 'pickup' ? 'Retirada pelo cliente no estabelecimento' : order.delivery_address}</span>
                </div>
              </div>

              {order.notes?.includes('Pagamento em dinheiro') && (
                <p role="status" className="mb-3 rounded-lg border border-amber-400/50 bg-amber-50 p-3 text-sm font-medium text-amber-900">
                  {order.notes}
                </p>
              )}

              {/* Itens */}
              <div className="mb-3">
                <p className="text-xs font-medium text-muted-foreground mb-1">Itens do Pedido</p>
                <div className="space-y-1">
                  {order.items.map((item) => (
                    <div key={item.id} className="flex justify-between text-sm">
                      <span>
                        {item.quantity}x {item.product?.name || 'Produto'}
                      </span>
                      <span className="text-muted-foreground">
                        {formatPrice(item.price * item.quantity)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Totais */}
              <div className="border-t pt-3">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>{formatPrice(order.total_price - order.delivery_fee)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Taxa de entrega</span>
                  <span>{order.fulfillment_type === 'service' ? 'Não se aplica' : order.fulfillment_type === 'pickup' ? 'Grátis (retirada)' : formatPrice(order.delivery_fee)}</span>
                </div>
                <div className="flex justify-between font-bold mt-1">
                  <span>Total</span>
                  <span className="text-primary">{formatPrice(order.total_price)}</span>
                </div>
              </div>

              {/* Motivo do cancelamento se existir */}
              {order.cancellation_reason && (
                <div className="mt-3 rounded-lg bg-destructive/10 p-3">
                  <p className="text-xs font-medium text-destructive">Motivo do cancelamento:</p>
                  <p className="text-sm text-destructive">{order.cancellation_reason}</p>
                </div>
              )}

              {/* Chat inline — apenas para pedidos ativos */}
              {order.courier_id && ['on_delivery', 'picked_up'].includes(order.status) && (
                <div className="mt-4">
                  <CourierRouteTracking
                    courierId={order.courier_id}
                    status={order.status}
                    shop={order.company?.latitude != null && order.company?.longitude != null
                      ? { lat: Number(order.company.latitude), lng: Number(order.company.longitude) } : null}
                    destination={order.delivery_latitude != null && order.delivery_longitude != null
                      ? { lat: Number(order.delivery_latitude), lng: Number(order.delivery_longitude) } : null}
                    destinationAddress={order.delivery_address}
                  />
                </div>
              )}
              {!['delivered', 'cancelled'].includes(order.status) && (
                <div className="mt-4">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">Chat com cliente/entregador</p>
                  <p className="mb-2 text-xs text-muted-foreground">Faltou um complemento ou bebida? Informe aqui o item indisponível, proponha uma substituição e aguarde a confirmação do cliente. Mudanças de preço ou itens do pedido exigem atualização autorizada; não as faça apenas por mensagem.</p>
                  <OrderChat orderId={order.id} className="h-56" />
                </div>
              )}

              {/* Ações */}
              {showActions && (
                <div className="mt-4 flex gap-2">
                  {actionType === 'new' && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 border-destructive/30 text-destructive hover:bg-destructive/10"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCancel?.();
                        }}
                        disabled={isProcessing}
                      >
                        <XCircle className="mr-1 h-4 w-4" />
                        Recusar
                      </Button>
                      <Button
                        size="sm"
                        className="flex-1"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAccept?.();
                        }}
                        disabled={isProcessing}
                      >
                        <CheckCircle2 className="mr-1 h-4 w-4" />
                        {isProcessing ? 'Aceitando...' : 'Aceitar'}
                      </Button>
                    </>
                  )}
                  {actionType === 'preparing' && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1 border-destructive/30 text-destructive hover:bg-destructive/10"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCancel?.();
                        }}
                        disabled={isProcessing}
                      >
                        <XCircle className="mr-1 h-4 w-4" />
                        Cancelar
                      </Button>
                      {order.store_delivery && order.status === 'preparing' ? (
                        <StoreDeliveryButton orderId={order.id} companyId={order.company_id} action="start"
                          disabled={isProcessing} onUpdated={() => onStoreDeliveryUpdated?.()} />
                      ) : <Button
                        size="sm"
                        className="flex-1 bg-success hover:bg-success/90"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (order.status === 'accepted_by_store') onStartPreparing?.();
                          else onReady?.();
                        }}
                        disabled={isProcessing}
                      >
                        <CheckCircle2 className="mr-1 h-4 w-4" />
                        {isProcessing ? 'Atualizando...' : order.status === 'accepted_by_store' ? 'Iniciar preparo' : order.fulfillment_type === 'service' ? 'Concluir Serviço' : 'Pronto p/ Entrega'}
                      </Button>}
                    </>
                  )}
                  {actionType === 'ready' && (
                    <div className="flex flex-col gap-2 w-full">
                      {/* Destaque: aguardando entregador */}
                      <div className="flex items-center gap-2 rounded-lg bg-primary/8 px-3 py-2.5"
                        style={{ background: 'hsl(var(--primary)/0.08)' }}>
                        <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-primary">{order.fulfillment_type === 'pickup' ? 'Pronto para retirada' : order.store_delivery ? 'Entrega própria' : 'Aguardando entregador'}</p>
                          <p className="text-xs text-muted-foreground">{order.fulfillment_type === 'pickup' ? 'Confirme somente após conferir o código do cliente.' : order.store_delivery ? 'Registre a saída quando o entregador da loja levar o pedido.' : 'A coleta poderá ser confirmada após o aceite.'}</p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        {order.store_delivery && <StoreDeliveryButton orderId={order.id} companyId={order.company_id}
                          action="start" disabled={isProcessing} onUpdated={() => onStoreDeliveryUpdated?.()} />}
                        {order.fulfillment_type === 'pickup' && <Button size="sm" className="flex-1" onClick={(e) => { e.stopPropagation(); onConfirmPickup?.(); }}><ShieldCheck className="mr-1 h-4 w-4" />Confirmar retirada</Button>}
                        <Button
                          variant="outline"
                          size="sm"
                          className="flex-1 border-destructive/30 text-destructive hover:bg-destructive/10"
                          onClick={(e) => { e.stopPropagation(); onCancel?.(); }}
                          disabled={isProcessing}
                        >
                          <XCircle className="mr-1 h-4 w-4" /> Cancelar
                        </Button>
                      </div>
                    </div>
                  )}
                  {actionType === 'delivery' && order.store_delivery && (
                    <StoreDeliveryButton orderId={order.id} companyId={order.company_id} action="confirm"
                      codeLength={order.customer_code_is_birth_date ? 4 : 6}
                      onUpdated={() => onStoreDeliveryUpdated?.()} />
                  )}
                  {actionType === 'delivery' && order.status === 'on_delivery' && (
                    <Button size="sm" className="w-full"
                      onClick={(e) => { e.stopPropagation(); onConfirmPickup?.(); }}>
                      <ShieldCheck className="mr-1 h-4 w-4" /> Confirmar Coleta
                    </Button>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
