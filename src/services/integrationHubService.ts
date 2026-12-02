import { supabase } from '@/integrations/supabase/client';

export type IntegrationProvider = {
  id: 'comzyra';
  name: string;
  description: string;
  connected: boolean;
  entitled: boolean;
  accessSource?: 'city_express' | 'comzyra_pro' | 'comzyra_permanent' | null;
  connection: null | {
    id: string;
    status: 'active' | 'error';
    accountName: string;
    scopes: string[];
    connectedAt: string;
    lastCheckedAt?: string | null;
    lastSyncAt?: string | null;
    lastError?: string | null;
  };
};

export type ComzyraSubscription = {
  amountCents: 6300;
  currency: 'BRL';
  interval: 'month';
  status: 'not_subscribed' | 'pending' | 'authorized' | 'paused' | 'past_due' | 'cancelled';
  entitled: boolean;
  checkoutUrl: string | null;
  paidThrough: string | null;
  complimentary?: boolean;
};

async function invoke<T>(action: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('integration-hub', { body: { action } });
  if (error) {
    let message = error.message || 'Falha no painel de integrações.';
    const response = (error as { context?: Response }).context;
    if (response?.json) try { const body = await response.json() as { error?: string }; if (body.error) message = body.error; } catch { /* sem JSON */ }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

async function invokeSubscription<T>(action: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke('comzyra-subscription', { body: { action } });
  if (error) {
    let message = error.message || 'Falha ao gerenciar a assinatura Comzyra.';
    const response = (error as { context?: Response }).context;
    if (response?.json) try { const body = await response.json() as { error?: string }; if (body.error) message = body.error; } catch { /* sem JSON */ }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export const integrationHubService = {
  status: () => invoke<{ providers: IntegrationProvider[] }>('status'),
  connectExisting: () => invoke<{ authorizationUrl: string }>('connect_existing'),
  connect: () => invoke<{ authorizationUrl: string }>('connect'),
  disconnect: () => invoke<{ ok: true }>('disconnect'),
  test: () => invoke<{ ok: true; productCount: number }>('test'),
  catalogApi: <T = unknown>(endpoint: string, method = 'GET', payload?: unknown) => {
    return supabase.functions.invoke('integration-hub', { body: { action: 'catalog_api', endpoint, method, payload } }).then(async ({ data, error }) => {
      if (error) { let message = error.message; const response = (error as {context?: Response}).context; if (response?.json) try {const e = await response.json(); message = e?.error || message;} catch {/* noop */} throw new Error(message); }
      if (data?.error) throw new Error(data.error?.message || data.error);
      return data as T;
    });
  },
  operationsApi: async <T=unknown>(endpoint:string,method='GET',payload?:unknown,requestId?:string) => {
    const {data,error}=await supabase.functions.invoke('integration-hub',{body:{action:'operations_api',endpoint,method,payload,requestId}});
    if(error){const response=(error as {context?:Response}).context;let message=error.message;if(response?.json)try{const body=await response.json();message=body?.error||message;}catch{/* no-op */}throw new Error(message);}
    if(data?.error)throw new Error(data.error?.message||data.error);
    return data as T;
  },
  syncCatalog: () => invoke<{created:number;updated:number;unchanged:number;failed:number;errors:string[];total:number;note:string}>('sync_catalog'),
  catalogPreview: () => invoke<{ products: Array<{ id: string; nome: string; preco: number; estoque_atual?: number; ativo?: boolean }> }>('catalog_preview'),
  subscriptionStatus: () => invokeSubscription<{ subscription: ComzyraSubscription }>('status'),
  refreshSubscription: () => invokeSubscription<{ subscription: ComzyraSubscription }>('refresh'),
  subscriptionCheckout: () => invokeSubscription<{ checkoutUrl?: string; subscription: ComzyraSubscription; alreadyActive?: boolean }>('checkout'),
  cancelSubscription: () => invokeSubscription<{ subscription: ComzyraSubscription }>('cancel'),
};
