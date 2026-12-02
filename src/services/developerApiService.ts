import { supabase } from '@/integrations/supabase/client';

export type DeveloperApiKey = {
  id: string;
  key_prefix: string;
  last_four: string;
  name: string;
  created_at: string;
  last_used_at?: string | null;
  revoked_at?: string | null;
  expires_at?: string | null;
};

export type DeveloperWebhook = {
  id: string;
  url: string;
  description: string;
  events: string[];
  is_active: boolean;
  created_at: string;
};

export type DeveloperStatus = {
  company: { id: string; name: string };
  app: { id: string; client_id: string; status: string; approved_at: string } | null;
  request?: { id: string; status: string; created_at: string; updated_at?: string } | null;
  keys: DeveloperApiKey[];
  webhooks: DeveloperWebhook[];
};

async function invoke<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('developer-portal', {
    body: { action, ...payload },
  });
  if (error) {
    let message = error.message || 'Falha no modulo de API';
    const response = (error as { context?: Response }).context;
    if (response?.json) {
      try {
        const body = await response.json() as { error?: string };
        if (body?.error) message = body.error;
      } catch { /* resposta sem JSON */ }
    }
    if (/failed to send|fetch/i.test(message)) {
      message = 'O serviço de integrações está temporariamente indisponível. Tente novamente em instantes.';
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export const developerApiService = {
  status: () => invoke<DeveloperStatus>('status'),
  requestAccess: (useCase: string) => invoke<{ ticket?: { id: string }; alreadyPending?: boolean }>('request_access', { useCase }),
  createKey: (name: string, validity: string) => invoke<{ secret: string; warning: string }>('create_key', { name, validity }),
  revokeKey: (keyId: string, confirmation: string) => invoke<{ ok: true }>('revoke_key', { keyId, confirmation }),
  createWebhook: (input: { url: string; description: string; events: string[] }) =>
    invoke<{ signingSecret: string; warning: string }>('create_webhook', input),
  toggleWebhook: (endpointId: string, active: boolean) => invoke<{ ok: true }>('toggle_webhook', { endpointId, active }),
  deleteWebhook: (endpointId: string) => invoke<{ ok: true }>('delete_webhook', { endpointId }),
  rotateWebhookSecret: (endpointId: string) => invoke<{ signingSecret: string }>('rotate_webhook_secret', { endpointId }),
  adminRequests: () => invoke<{ requests: Array<any> }>('admin_requests'),
  approveAccess: (ticketId: string) => invoke<{ app: { client_id: string } }>('approve_access', { ticketId }),
  publicApiBaseUrl: () => 'https://api.cidadeexpress.com.br',
};
