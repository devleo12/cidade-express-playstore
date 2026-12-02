import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

// ---------------------------------------------------------------------
// AUTENTICACAO E CORS
//
// Definidos aqui dentro, e nao numa pasta compartilhada, porque o deploy pelo
// painel do Supabase envia apenas o diretorio da propria funcao — um import
// de pasta irma quebra o bundle com "Module not found".
// ---------------------------------------------------------------------

const BASE_CORS: Record<string, string> = {
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, asaas-access-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
}

function isProduction(): boolean {
  return Deno.env.get('ASAAS_ENVIRONMENT') === 'production'
    || Deno.env.get('APP_ENV') === 'production'
}

/** CORS com origem validada — evita `*` liberando qualquer site em producao. */
function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? ''
  const list = (Deno.env.get('ALLOWED_ORIGINS') ?? 'https://www.cidadeexpress.com.br')
    .split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)

  if (list.length === 0) {
    return { ...BASE_CORS, 'Access-Control-Allow-Origin': isProduction() ? 'https://www.cidadeexpress.com.br' : '*' }
  }
  return {
    ...BASE_CORS,
    'Access-Control-Allow-Origin': list.includes(origin) ? origin : list[0],
  }
}

function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeadersFor(req) })
}

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' },
  })
}

type UserRole = 'client' | 'company' | 'courier' | 'admin'

interface AuthContext {
  userId: string
  email: string | null
  role: UserRole
  supabase: SupabaseClient
}

class AuthError extends Error {
  constructor(message: string, public status = 401) {
    super(message)
    this.name = 'AuthError'
  }
}

function serviceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) {
    throw new AuthError('SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY nao configurados', 500)
  }
  return createClient(url, key, { auth: { persistSession: false } })
}

/** Valida o JWT do header Authorization e resolve o papel do usuario. */
async function requireUser(req: Request): Promise<AuthContext> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!token) throw new AuthError('Nao autenticado: header Authorization ausente', 401)

  const supabase = serviceClient()
  const { data, error } = await supabase.auth.getUser(token)
  if (error || !data?.user) throw new AuthError('Token invalido ou expirado', 401)

  const { data: profile } = await supabase
    .from('users').select('user_type').eq('id', data.user.id).maybeSingle()

  return {
    userId: data.user.id,
    email: data.user.email ?? null,
    role: (profile?.user_type as UserRole) ?? 'client',
    supabase,
  }
}

// URLs da API do Asaas
const ASAAS_SANDBOX_URL = 'https://api-sandbox.asaas.com/v3'
const ASAAS_PRODUCTION_URL = 'https://api.asaas.com/v3'

function getAsaasUrl(): string {
  const env = Deno.env.get('ASAAS_ENVIRONMENT') || 'sandbox'
  return env === 'production' ? ASAAS_PRODUCTION_URL : ASAAS_SANDBOX_URL
}

function getHeaders(): HeadersInit {
  const apiKey = Deno.env.get('ASAAS_API_KEY')
  if (!apiKey) {
    throw new Error('ASAAS_API_KEY nao configurada. Configure o secret ASAAS_API_KEY no Supabase Edge Functions.')
  }
  const environment = Deno.env.get('ASAAS_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
  const expectedPrefix = environment === 'production' ? '$aact_prod_' : '$aact_hmlg_'
  if (!apiKey.startsWith(expectedPrefix)) throw new Error('ASAAS_KEY_ENVIRONMENT_MISMATCH')
  return {
    'access_token': apiKey,
    'Content-Type': 'application/json',
    'User-Agent': Deno.env.get('ASAAS_USER_AGENT') || 'CidadeExpress/1.0',
  }
}

/**
 * Acoes restritas a administradores.
 *
 * Antes desta lista, qualquer pessoa com a URL da funcao podia chamar
 * `create-transfer` e transferir o saldo da conta Asaas da plataforma, alem
 * de listar todos os clientes e cobrancas (vazamento de dados pessoais).
 */
const ADMIN_ONLY_ACTIONS = new Set([
  'get-status',
  'test-connection',
  'get-balance',
  'get-account-balance',
  'get-bank-account',
  'list-customers',
  'list-payments',
  'update-customer',
  'create-transfer',
  'get-transfer',
  'list-transfers',
  'cancel-payment',
  'create-subscription',
  'get-subscription',
  'cancel-subscription',
])

/** Acoes que exigem que o pedido referenciado pertenca ao usuario autenticado. */
const ORDER_SCOPED_ACTIONS = new Set(['create-payment'])

/**
 * Confere se o pedido pertence ao chamador e devolve o valor autoritativo
 * gravado no banco. Impede que o front envie um `value` menor que o pedido.
 */
async function assertOwnsOrderAndGetAmount(ctx: AuthContext, orderId: string) {
  if (!orderId) throw new AuthError('externalReference (orderId) e obrigatorio', 400)

  const { data: order, error } = await ctx.supabase
    .from('orders')
    .select('id, client_id, total_price, payment_status, status')
    .eq('id', orderId)
    .maybeSingle()

  if (error || !order) throw new AuthError('Pedido nao encontrado', 404)
  if (order.client_id !== ctx.userId && ctx.role !== 'admin') {
    throw new AuthError('Este pedido nao pertence a voce', 403)
  }
  if (order.payment_status === 'paid') {
    throw new AuthError('Este pedido ja foi pago', 409)
  }
  return Number(order.total_price)
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return preflight(req)
  }

  const corsHeaders = corsHeadersFor(req)

  try {
    // ---------------------------------------------------------------
    // AUTENTICACAO OBRIGATORIA
    // Nenhuma acao do Asaas pode ser executada anonimamente.
    // ---------------------------------------------------------------
    const ctx = await requireUser(req)

    // Parse request body
    let body: { action?: string; payload?: any } = {}
    const contentType = req.headers.get('content-type')
    
    if (contentType?.includes('application/json')) {
      const text = await req.text()
      if (text) {
        try {
          body = JSON.parse(text)
        } catch {
          console.error("[asaas] Failed to parse JSON body:", text)
        }
      }
    }

    // Support query parameter for action
    const url = new URL(req.url)
    const queryAction = url.searchParams.get('action')
    const action = body.action || queryAction
    const payload = body.payload

    console.log(`[asaas] Action: ${action}`, { correlationId: req.headers.get('x-correlation-id') })

    // Validate action
    if (!action) {
      return jsonResponse(req, { error: 'No action provided' }, 400)
    }

    // ---------------------------------------------------------------
    // AUTORIZACAO POR ACAO
    // ---------------------------------------------------------------
    if (ADMIN_ONLY_ACTIONS.has(action) && ctx.role !== 'admin') {
      console.warn(`[asaas] Acesso negado: ${ctx.userId} (${ctx.role}) tentou '${action}'`)
      return jsonResponse(req, {
        error: 'Acao restrita a administradores',
        errors: [{ description: 'Acao restrita a administradores' }],
      }, 403)
    }

    if (ORDER_SCOPED_ACTIONS.has(action)) {
      // Valor autoritativo vem do banco, nunca do payload do cliente.
      const authoritativeAmount = await assertOwnsOrderAndGetAmount(
        ctx,
        payload?.externalReference ?? payload?.orderId,
      )
      payload.value = authoritativeAmount
      payload.externalReference = payload?.externalReference ?? payload?.orderId
    }

    // Acoes de consulta de cobranca so podem ver cobrancas do proprio usuario.
    if (['get-payment', 'get-pix-qr-code', 'get-pix-info', 'get-identification-code',
         'get-boleto-barcode', 'get-boleto-detection', 'refresh-payment'].includes(action)
        && ctx.role !== 'admin') {
      const paymentId = payload?.paymentId
      const { data: owned } = await ctx.supabase
        .from('payments')
        .select('id')
        .eq('gateway_payment_id', paymentId)
        .eq('client_id', ctx.userId)
        .maybeSingle()
      if (!owned) {
        return jsonResponse(req, {
          error: 'Cobranca nao encontrada para este usuario',
          errors: [{ description: 'Cobranca nao encontrada para este usuario' }],
        }, 403)
      }
    }

    const baseUrl = getAsaasUrl()
    // get-status deve funcionar mesmo quando a chave ainda nao foi configurada.
    // Todas as demais acoes inicializam os headers a partir do secret server-side.
    const headers: HeadersInit = action === 'get-status' ? {} : getHeaders()
    let responseData: any
    let status = 200

    switch (action) {
      // ========== CONFIGURAÇÕES ==========
      case 'get-status': {
        const apiKey = Deno.env.get('ASAAS_API_KEY')
        const environment = Deno.env.get('ASAAS_ENVIRONMENT') || 'sandbox'
        
        responseData = {
          configured: !!apiKey,
          environment,
          message: apiKey 
            ? 'Asaas configurado com sucesso' 
            : 'Asaas não configurado. Configure a API Key nos secrets.'
        }
        break
      }

      case 'test-connection': {
        // A credencial e o ambiente vêm exclusivamente dos secrets da funcao.
        // Ignorar deliberadamente qualquer apiKey/environment enviado pelo cliente.
        const res = await fetch(`${baseUrl}/finance/balance`, { headers: getHeaders() })
        const json = await res.json()
        
        if (res.ok) {
          responseData = {
            success: true,
            message: 'Conexão estabelecida com sucesso!',
            environment: isProduction() ? 'production' : 'sandbox',
          }
        } else {
          responseData = {
            success: false,
            error: json.errors?.[0]?.description || 'Erro ao conectar com Asaas',
          }
          status = res.status
        }
        break
      }

      case 'get-balance': {
        const res = await fetch(`${baseUrl}/finance/balance`, { headers: getHeaders() })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== CLIENTES ==========
      case 'create-customer': {
        const res = await fetch(`${baseUrl}/customers`, {
          method: 'POST',
          headers: getHeaders(),
          body: JSON.stringify(payload)
        })
        responseData = await res.json()
        
        if (!res.ok) {
          console.error('[asaas] Create customer error:', {
            status: res.status,
            statusText: res.statusText,
            data: responseData
          })
        }
        
        status = res.status
        break
      }

      case 'get-customer': {
        const { customerId } = payload
        const res = await fetch(`${baseUrl}/customers/${customerId}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'list-customers': {
        const params = new URLSearchParams()
        if (payload?.limit) params.append('limit', String(payload.limit))
        if (payload?.offset) params.append('offset', String(payload.offset))
        if (payload?.email) params.append('email', payload.email)
        
        const res = await fetch(`${baseUrl}/customers?${params}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'update-customer': {
        const { customerId, ...updateData } = payload
        const res = await fetch(`${baseUrl}/customers/${customerId}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(updateData)
        })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== COBRANÇAS ==========
      case 'create-payment': {

        // remoteIp é obrigatório para cartão de crédito pela Asaas (PCI-DSS)
        // Obter IP real do cliente a partir dos headers da request
        const clientIp =
          req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
          req.headers.get('x-real-ip') ||
          req.headers.get('cf-connecting-ip') ||
          '127.0.0.1'

        // Injetar remoteIp sempre — obrigatório para CREDIT_CARD, ignorado para outros métodos
        if (!payload.remoteIp) {
          payload.remoteIp = clientIp
        }

        // Para CREDIT_CARD: dueDate deve ser hoje (cobrança imediata)
        if (payload.billingType === 'CREDIT_CARD' && !payload.dueDate) {
          payload.dueDate = new Date().toISOString().split('T')[0]
        }


        const res = await fetch(`${baseUrl}/payments`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        })
        responseData = await res.json()

        if (!res.ok) {
          console.error('[asaas] Create payment error:', {
            status: res.status,
            statusText: res.statusText,
            data: responseData
          })
        }

        status = res.status
        break
      }

      case 'get-payment': {
        const { paymentId } = payload
        const res = await fetch(`${baseUrl}/payments/${paymentId}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'list-payments': {
        const params = new URLSearchParams()
        if (payload?.customer) params.append('customer', payload.customer)
        if (payload?.status) params.append('status', payload.status)
        if (payload?.billingType) params.append('billingType', payload.billingType)
        if (payload?.limit) params.append('limit', String(payload.limit))
        if (payload?.offset) params.append('offset', String(payload.offset))
        
        const res = await fetch(`${baseUrl}/payments?${params}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'cancel-payment': {
        const { paymentId } = payload
        const res = await fetch(`${baseUrl}/payments/${paymentId}`, {
          method: 'DELETE',
          headers
        })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'refresh-payment': {
        const { paymentId } = payload
        const res = await fetch(`${baseUrl}/payments/${paymentId}/refresh`, {
          method: 'POST',
          headers
        })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== PIX ==========
      case 'get-pix-qr-code': {
        const { paymentId } = payload
        const res = await fetch(`${baseUrl}/payments/${paymentId}/pixQrCode`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'get-identification-code': {
        const { paymentId } = payload
        const res = await fetch(`${baseUrl}/payments/${paymentId}/identificationCode`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'get-pix-info': {
        const { pixKey } = payload
        const res = await fetch(`${baseUrl}/pix/keys/${pixKey}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== BOLETO ==========
      case 'get-boleto-barcode': {
        const { paymentId } = payload
        const res = await fetch(`${baseUrl}/payments/${paymentId}/boletoBarcode`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'get-boleto-detection': {
        const { paymentId } = payload
        const res = await fetch(`${baseUrl}/payments/${paymentId}/boletoDetection`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== CARTÃO ==========
      case 'create-card-token': {
        const res = await fetch(`${baseUrl}/card/tokenize`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'create-card': {
        const res = await fetch(`${baseUrl}/cards`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== ASSINATURAS ==========
      case 'create-subscription': {
        const res = await fetch(`${baseUrl}/subscriptions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'get-subscription': {
        const { subscriptionId } = payload
        const res = await fetch(`${baseUrl}/subscriptions/${subscriptionId}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'cancel-subscription': {
        const { subscriptionId } = payload
        const res = await fetch(`${baseUrl}/subscriptions/${subscriptionId}`, {
          method: 'DELETE',
          headers
        })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== TRANSFERÊNCIAS ==========
      case 'create-transfer': {
        const res = await fetch(`${baseUrl}/transfers`, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'get-transfer': {
        const { transferId } = payload
        const res = await fetch(`${baseUrl}/transfers/${transferId}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'list-transfers': {
        const params = new URLSearchParams()
        if (payload?.limit) params.append('limit', String(payload.limit))
        if (payload?.offset) params.append('offset', String(payload.offset))
        if (payload?.status) params.append('status', payload.status)
        
        const res = await fetch(`${baseUrl}/transfers?${params}`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      // ========== EXTRATO ==========
      case 'get-account-balance': {
        const res = await fetch(`${baseUrl}/finance/balance`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      case 'get-bank-account': {
        const res = await fetch(`${baseUrl}/bankAccounts`, { headers })
        responseData = await res.json()
        status = res.status
        break
      }

      default:
        return jsonResponse(req, { error: `Acao '${action}' nao suportada` }, 400)
    }

    // Sempre retornar 200 da edge function para que supabase.functions.invoke
    // não jogue o body fora. O erro real do Asaas fica em responseData.errors[].
    // O cliente (asaasService.ts) lê errors[] e lança a mensagem correta.
    const responseBody = {
      ...responseData,
      _asaas_status: status,
    };

    return new Response(
      JSON.stringify(responseBody),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error: any) {
    if (error instanceof AuthError) {
      console.warn("[asaas] Auth:", error.message)
      return jsonResponse(req, {
        error: error.message,
        errors: [{ description: error.message }],
      }, error.status)
    }
    console.error("[asaas] Error:", error)
    return jsonResponse(req, {
      error: error.message,
      errors: [{ description: error.message }],
    }, 500)
  }
})
