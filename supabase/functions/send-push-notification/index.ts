import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

interface PushPayload {
  title: string;
  body?: string;
  icon?: string;
  badge?: string;
  data?: Record<string, any>;
  tag?: string;
  actions?: Array<{ action: string; title: string }>;
}

const PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
]);

function allowedPushEndpoint(value: unknown): URL | null {
  try {
    const url = new URL(String(value ?? ''));
    const host = url.hostname.toLowerCase();
    const microsoft = host.endsWith('.notify.windows.com');
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
    if (!PUSH_HOSTS.has(host) && !microsoft) return null;
    return url;
  } catch {
    return null;
  }
}

// Função para enviar notificação push usando a API VAPID
async function sendWebPush(subscription: any, payload: string) {
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') || '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') || '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@cidadeexpress.com.br';
  
  if (!vapidPublicKey || !vapidPrivateKey) {
    console.log('[send-push-notification] VAPID keys não configuradas, pulando push');
    return { success: false, error: 'VAPID not configured' };
  }

  try {
    // Decodificar a subscription endpoint
    const endpointUrl = allowedPushEndpoint(subscription.endpoint);
    const endpoint = endpointUrl?.toString();
    
    // Obter as chaves
    const p256dh = subscription.keys?.p256dh;
    const auth = subscription.keys?.auth;
    
    if (!endpoint || !p256dh || !auth) {
      return { success: false, error: 'Invalid subscription' };
    }

    // Criar payload VAPID
    const vapidHeaders = {
      'TPR': vapidPublicKey,
      'Authorization': `Vapid t=${await getVapidToken(endpoint, vapidPublicKey, vapidSubject, vapidPrivateKey)}`,
    };

    // Enviar notificação (simplificado - em produção use biblioteca web-push completa)
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'TTL': '86400',
        ...vapidHeaders,
      },
      body: payload,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });

    if (response.status === 410 || response.status === 404) {
      return { success: false, error: 'Subscription expired', statusCode: response.status };
    }

    return { success: response.ok };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

// Gerar token VAPID (simplificado)
async function getVapidToken(endpoint: string, publicKey: string, subject: string, privateKey: string): Promise<string> {
  // Em produção, isso deve ser feito com a biblioteca web-push completa
  // Por agora, retornamos uma string vazia que será tratada pelo servidor
  const crypto = await import('crypto');
  const encoder = new TextEncoder();
  
  const header = {
    alg: 'ES256',
    typ: 'VAPID',
  };
  
  const payload = {
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 43200,
    sub: subject,
  };

  // Note: This is a simplified version - in production use proper VAPID library
  return 'simplified-token';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  console.log("[send-push-notification] Processando envio de push");

  try {
    // -----------------------------------------------------------------
    // O codigo anterior so conferia se o header existia — nunca validava o
    // token. Qualquer valor em `Authorization` permitia disparar um push
    // com titulo e link arbitrarios para qualquer `userId` (phishing).
    // -----------------------------------------------------------------
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return new Response(JSON.stringify({ error: 'Nao autenticado' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Token invalido' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const { userId, notification } = await req.json() as { userId: string; notification: PushPayload };

    // Enviar push para outra pessoa e privilegio de admin.
    if (userId !== user.id) {
      const { data: caller } = await supabase
        .from('users').select('user_type').eq('id', user.id).maybeSingle();
      if (caller?.user_type !== 'admin') {
        return new Response(JSON.stringify({ error: 'Sem permissao para notificar outro usuario' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }
    }

    if (!userId || !notification?.title) {
      return new Response(JSON.stringify({ error: 'Parâmetros inválidos' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    console.log("[send-push-notification] Enviando para usuário:", userId);

    // Buscar subscriptions do usuário
    const { data: subscriptions, error: subsError } = await supabase
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', userId);

    if (subsError) {
      console.error("[send-push-notification] Erro ao buscar subscriptions:", subsError);
    }

    const pushPayload = JSON.stringify({
      notification: {
        title: notification.title,
        body: notification.body,
        icon: notification.icon || '/icon-192x192.png',
        badge: notification.badge || '/badge-72x72.png',
        tag: notification.tag,
        data: notification.data,
        actions: notification.actions,
        vibrate: [100, 50, 100],
        requireInteraction: false,
        renotify: true,
      }
    });

    const results = {
      sent: 0,
      failed: 0,
      errors: [] as string[],
      note: 'Push notifications require VAPID keys configuration'
    };

    // Enviar para cada subscription
    if (subscriptions && subscriptions.length > 0) {
      for (const sub of subscriptions) {
        const result = await sendWebPush(sub, pushPayload);
        
        if (result.success) {
          results.sent++;
        } else {
          results.failed++;
          results.errors.push(result.error || 'Unknown error');
          
          // Se subscription expirou, remover
          if (result.statusCode === 410 || result.statusCode === 404) {
            console.log("[send-push-notification] Removendo subscription expirada");
            await supabase
              .from('push_subscriptions')
              .delete()
              .eq('endpoint', sub.endpoint);
          }
        }
      }
    }

    console.log("[send-push-notification] Resultado:", results);

    return new Response(JSON.stringify({
      success: true,
      ...results
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error("[send-push-notification] Erro:", error);
    return new Response(JSON.stringify({ error: 'Erro interno' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
