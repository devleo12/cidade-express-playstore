/**
 * Edge Function para criar pagamento de um pedido
 * Integra com Asaas para criar cobranças
 * 
 * Secrets necessários:
 * - ASAAS_API_KEY: Chave API do Asaas
 * - ASAAS_ENVIRONMENT: 'sandbox' ou 'production'
 */

import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { selectBestPaymentProvider, type PaymentRoutingContext } from '../_shared/payments/routing.ts'

type ServiceClient = {
  rpc: (name: string, params: Record<string, unknown>) => PromiseLike<{
    data: unknown
    error: { message?: string } | null
  }>
}

interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

async function sha256Subject(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(
    new Uint8Array(digest),
    byte => byte.toString(16).padStart(2, '0'),
  ).join('')
}

async function consumeRateLimit(
  client: ServiceClient,
  scope: string,
  subject: string,
  maxRequests: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const subjectHash = await sha256Subject(subject)
  const { data, error } = await client.rpc('consume_rate_limit', {
    p_scope: scope,
    p_subject_hash: subjectHash,
    p_max_requests: maxRequests,
    p_window_seconds: windowSeconds,
  })

  if (error) {
    throw new Error(`RATE_LIMIT_UNAVAILABLE:${error.message ?? 'unknown'}`)
  }

  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
  if (!row) {
    throw new Error('RATE_LIMIT_UNAVAILABLE:empty_response')
  }

  return {
    allowed: row.allowed === true,
    remaining: Number(row.remaining ?? 0),
    retryAfterSeconds: Number(row.retry_after_seconds ?? windowSeconds),
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ASAAS_SANDBOX_URL = 'https://api-sandbox.asaas.com/v3'
const ASAAS_PRODUCTION_URL = 'https://api.asaas.com/v3'

const toCents = (value: unknown) => Math.round(Number(value || 0) * 100)
const fromCents = (cents: number) => cents / 100

function floorPercent4(numeratorCents: number, denominatorCents: number): number {
  if (denominatorCents <= 0 || numeratorCents <= 0) return 0
  // Asaas aceita no maximo quatro casas no percentual. Arredondar para baixo
  // impede que um centavo residual transforme a participacao em > 100%.
  return Math.floor((numeratorCents * 100 * 10_000) / denominatorCents) / 10_000
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    // Autenticar usuário
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response('Unauthorized', { 
        status: 401, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Verificar token JWT
    const token = authHeader.replace('Bearer ', '')
    const { data: { user }, error: authError } = await supabase.auth.getUser(token)
    
    if (authError || !user) {
      return new Response('Unauthorized', { 
        status: 401, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      })
    }

    // Contador compartilhado no Postgres: continua correto com varias
    // instancias da Edge Function e falha fechado se o limitador indisponibilizar.
    const paymentLimit = await consumeRateLimit(supabase, 'create-payment:user', user.id, 8, 60)
    if (!paymentLimit.allowed) {
      return new Response(
        JSON.stringify({ error: 'Muitas tentativas de pagamento. Aguarde antes de tentar novamente.' }),
        { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Retry-After': String(paymentLimit.retryAfterSeconds) } },
      )
    }

    // Corpo lido UMA unica vez.
    // O codigo anterior chamava `req.json()` de novo dentro do bloco de
    // cartao (`req.json().creditCardNumber`), o que devolve uma Promise —
    // todos os campos do cartao iam como `undefined` e o pagamento por
    // cartao nunca funcionou.
    const body = await req.json()
    const {
      orderId,
      billingType,
      installmentCount = 1,
      creditCardNumber,
      creditCardHolderName,
      expiryMonth,
      expiryYear,
      ccv,
      cpf,
      postalCode,
      addressNumber,
      addressComplement,
      savedCardId,
      saveCard,
    } = body

    if (!orderId || !['PIX', 'CREDIT_CARD'].includes(billingType)) {
      return new Response(
        JSON.stringify({ error: 'Pedido e forma de pagamento válidos são obrigatórios' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Buscar dados do pedido
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select(`
        id,
        total_price,
        delivery_fee,
        courier_id,
        company_id,
        client_id,
        payment_status,
        companies!inner(name, owner_id, delivery_payer)
      `)
      .eq('id', orderId)
      .single()

    if (orderError || !order) {
      return new Response(
        JSON.stringify({ error: 'Pedido não encontrado' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // A coluna e `client_id` — `order.user_id` era sempre undefined, entao
    // esta checagem de propriedade nunca reprovava ninguem.
    if (order.client_id !== user.id) {
      return new Response('Unauthorized', { 
        status: 403, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      })
    }

    const companyOwnerId = (order.companies as any)?.owner_id
    const { data: companyOwner } = companyOwnerId
      ? await supabase.from('users').select('asaas_wallet_id').eq('id', companyOwnerId).maybeSingle()
      : { data: null }
    // A loja pode vender antes da aprovação da subconta. Nesse caso a cobrança
    // permanece temporariamente na conta principal e a obrigação da loja é
    // registrada no ledger até que uma subconta seja vinculada.
    const hasStoreSubaccount = Boolean(companyOwner?.asaas_wallet_id)

    // Verificar se o pedido já foi pago
    if (order.payment_status === 'paid') {
      return new Response(
        JSON.stringify({ error: 'Este pedido já foi pago' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { data: previousPayment, error: previousError } = await supabase
      .from('payments').select('*').eq('order_id', orderId).maybeSingle()
    if (previousError) throw previousError
    if (previousPayment?.gateway_payment_id) {
      if (previousPayment.payment_method !== billingType) {
        return new Response(JSON.stringify({ error: 'Este pedido já possui uma cobrança. Conclua ou cancele a cobrança anterior antes de trocar o método.' }),
          { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
      }
      if (billingType === 'PIX' && !previousPayment.pix_qr_code) {
        const asaasApiKey = Deno.env.get('ASAAS_API_KEY')
        if (!asaasApiKey) throw new Error('Configuração de pagamento indisponível')
        const baseUrl = Deno.env.get('ASAAS_ENVIRONMENT') === 'production'
          ? ASAAS_PRODUCTION_URL : ASAAS_SANDBOX_URL
        const pixRes = await fetch(`${baseUrl}/payments/${previousPayment.gateway_payment_id}/pixQrCode`, {
          headers: { access_token: asaasApiKey },
        })
        if (!pixRes.ok) throw new Error('Não foi possível recuperar o PIX existente')
        const pixData = await pixRes.json()
        const { data: refreshedPayment, error: refreshError } = await supabase
          .from('payments').update({
            pix_qr_code: pixData.payload,
            pix_qr_code_image: pixData.encodedImage,
            pix_expiration_date: pixData.expirationDate,
          }).eq('id', previousPayment.id).select('*').single()
        if (refreshError) throw refreshError
        return new Response(JSON.stringify({ success: true, payment: refreshedPayment }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ success: true, payment: previousPayment }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // Buscar dados do cliente
    const { data: client, error: clientError } = await supabase
      .from('users')
      .select('name, email, phone, cpf, cep, address, address_number, address_complement, neighborhood, city, state, asaas_customer_id')
      .eq('id', user.id)
      .single()

    if (clientError || !client) {
      return new Response(
        JSON.stringify({ error: 'Dados do cliente não encontrados' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('cpf, phone, email, postal_code, address, address_number, address_complement, neighborhood, city, state')
      .eq('id', user.id)
      .maybeSingle()

    const accountCpf = String(profile?.cpf || client.cpf || '').replace(/\D/g, '')
    const accountPhone = String(profile?.phone || client.phone || '').replace(/\D/g, '')
    const accountPostalCode = String(profile?.postal_code || client.cep || '').replace(/\D/g, '')
    const accountAddressNumber = String(profile?.address_number || client.address_number || '').trim()
    const accountAddressComplement = profile?.address_complement || client.address_complement || null

    if (accountCpf.length !== 11) {
      return new Response(JSON.stringify({ error: 'Complete e valide o CPF no seu perfil antes de pagar.' }),
        { status: 422, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // Obter API key do Asaas
    const asaasApiKey = Deno.env.get('ASAAS_API_KEY')
    if (!asaasApiKey) {
      return new Response(
        JSON.stringify({ error: 'Configuração de pagamento indisponível' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const environment = Deno.env.get('ASAAS_ENVIRONMENT') || 'sandbox'
    const baseUrl = environment === 'production' ? ASAAS_PRODUCTION_URL : ASAAS_SANDBOX_URL

    const expectedKeyPrefix = environment === 'production' ? '$aact_prod_' : '$aact_hmlg_'
    if (!asaasApiKey.startsWith(expectedKeyPrefix)) {
      throw new Error('Configuração Asaas incompatível com o ambiente')
    }
    const headers = {
      'access_token': asaasApiKey,
      'Content-Type': 'application/json',
      'User-Agent': Deno.env.get('ASAAS_USER_AGENT') || 'CidadeExpress/1.0',
    }

    // Criar ou buscar cliente no Asaas
    let asaasCustomerId = client.asaas_customer_id

    if (!asaasCustomerId) {
      // Criar novo cliente no Asaas
      const customerPayload = {
        name: client.name || 'Cliente',
        email: profile?.email || client.email,
        mobilePhone: accountPhone || undefined,
        cpfCnpj: accountCpf,
        postalCode: accountPostalCode || undefined,
        address: profile?.address || client.address || undefined,
        addressNumber: accountAddressNumber || undefined,
        complement: accountAddressComplement || undefined,
        province: profile?.neighborhood || client.neighborhood || undefined,
        externalReference: user.id,
        notificationDisabled: true,
      }

      const customerRes = await fetch(`${baseUrl}/customers`, {
        method: 'POST',
        headers,
        body: JSON.stringify(customerPayload)
      })

      const customerData = await customerRes.json()

      if (!customerRes.ok) {
        console.error('[create-payment] Error creating customer:', customerData)
        return new Response(
          JSON.stringify({ error: 'Erro ao criar cliente de pagamento' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      asaasCustomerId = customerData.id
      const { error: customerSaveError } = await supabase.from('users')
        .update({ asaas_customer_id: asaasCustomerId }).eq('id', user.id)
      if (customerSaveError) throw customerSaveError
    }

    // Evitar mensageria opcional tarifada da plataforma de cobrança.
    // Para clientes novos o campo já consta no cadastro inicial.
    const notificationsResponse = await fetch(`${baseUrl}/customers/${encodeURIComponent(asaasCustomerId)}`, {
      method: 'PUT', headers, body: JSON.stringify({ notificationDisabled: true }),
    })
    if (!notificationsResponse.ok) {
      return new Response(JSON.stringify({ error: 'Não foi possível confirmar a desativação da mensageria tarifada do banco. A cobrança não foi criada.', code: 'ASAAS_NOTIFICATIONS_UNVERIFIED' }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // Criar pagamento no Asaas
    const deliveryPayer = (order.companies as any)?.delivery_payer || 'client'
    const orderTotalCents = toCents(order.total_price)
    const deliveryFeeCents = toCents(order.delivery_fee)
    const productsCents = Math.max(0, orderTotalCents - deliveryFeeCents)
    // O valor final é sempre o que foi apresentado no pedido ao consumidor.
    const paymentCents = orderTotalCents
    if (paymentCents <= 0) {
      return new Response(JSON.stringify({ error: 'O valor da cobrança precisa ser maior que zero.' }),
        { status: 422, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }
    const count = Number(installmentCount);
    if (!Number.isInteger(count) || count < 1 || count > 12 || (billingType === 'PIX' && count !== 1))
      return new Response(JSON.stringify({error:'Parcelamento inválido'}),{status:422,headers:{...corsHeaders,'Content-Type':'application/json'}});
    const {data:rates,error:ratesError}=await supabase.from('ce_payment_fee_rates')
      .select('fixed_cents,percent_bps').eq('method',billingType).lte('min_installments',count).gte('max_installments',count).limit(1).maybeSingle();
    if(ratesError || !rates) return new Response(JSON.stringify({error:'Tabela de tarifas indisponível; cobrança não realizada.'}),{status:503,headers:{...corsHeaders,'Content-Type':'application/json'}});
    const fixed=Number(rates.fixed_cents),bps=Number(rates.percent_bps);
    if (!Number.isInteger(fixed) || !Number.isInteger(bps) || bps<0 || bps>=10000)
      throw new Error('Configuração de taxas inválida');
    // Taxa de serviço da plataforma: 10% da soma real dos produtos e da entrega.
    // Custos bancários são despesas internas, não valores adicionais para o cliente.
    const feeChargedCents = Math.round(paymentCents * 0.10)
    const chargedCents = paymentCents + feeChargedCents
    const paymentValue = fromCents(chargedCents)

    // Stage 1: the router runs in shadow mode and never changes the real provider
    // until all three flags are enabled, the store is approved and contracted
    // rates are active. Public advertised rates are intentionally ineligible.
    const { data: gatewayFlags } = await supabase.from('payment_gateway_flags').select('*').eq('id', true).maybeSingle()
    const { data: gatewayRates } = await supabase.from('payment_gateway_fee_versions').select('*')
      .eq('method', billingType).eq('installments', count).eq('enabled', true)
      .lte('valid_from', new Date().toISOString()).order('valid_from', { ascending: false })
    const { data: abacateAccount } = await supabase.from('store_gateway_accounts').select('*')
      .eq('company_id', order.company_id).eq('provider', 'abacatepay').eq('environment', environment).maybeSingle()
    const configuredSchedules = (gatewayRates || []).map((rate: any) => ({
      provider: rate.provider, method: rate.method, installments: Number(rate.installments), version: rate.version,
      fixedCents: Number(rate.fixed_cents), percentBps: Number(rate.percent_bps),
      splitPerRecipientCents: Number(rate.split_per_recipient_cents), withdrawalCents: Number(rate.withdrawal_cents),
      transferCents: Number(rate.transfer_cents), refundCents: Number(rate.refund_cents),
      receivableDays: Number(rate.receivable_days), contracted: rate.contracted === true,
    }))
    const routingContext: PaymentRoutingContext = {
      amountCents: chargedCents, method: billingType, installments: count,
      splitRecipients: hasStoreSubaccount ? 1 : 0,
      courierRequired: deliveryFeeCents > 0, courierKnown: Boolean(order.courier_id),
      multigatewayEnabled: gatewayFlags?.multigateway_enabled === true,
      intelligentRoutingEnabled: gatewayFlags?.intelligent_routing_enabled === true,
      shadowMode: gatewayFlags?.shadow_mode !== false,
      schedules: [
        { provider: 'asaas', method: billingType, installments: count, version: 'ce_payment_fee_rates-current',
          fixedCents: fixed, percentBps: bps, splitPerRecipientCents: 0, withdrawalCents: 0,
          transferCents: 0, refundCents: 0, receivableDays: 0, contracted: true },
        ...configuredSchedules.filter((schedule: any) => schedule.provider === 'abacatepay'),
      ],
      eligibility: [
        { provider: 'asaas', enabled: true, operational: true, storeEligible: true,
          splitEnabled: hasStoreSubaccount, supportsMethod: true, supportsDeferredCourierPayout: true },
        { provider: 'abacatepay', enabled: gatewayFlags?.abacatepay_enabled === true,
          operational: abacateAccount?.status === 'APPROVED', storeEligible: abacateAccount?.enabled === true,
          splitEnabled: abacateAccount?.split_enabled === true, supportsMethod: billingType === 'PIX',
          supportsDeferredCourierPayout: false },
      ],
    }
    const routingDecision = selectBestPaymentProvider(routingContext)
    // This checkout remains on Asaas until a separately homologated activation.
    // Failing closed here prevents a flag change from silently moving real money.
    if (routingDecision.selectedProvider !== 'asaas') {
      return new Response(JSON.stringify({ error: 'AbacatePay ainda requer homologação operacional antes da ativação real.',
        code: 'ABACATEPAY_HOMOLOGATION_REQUIRED' }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }
    const dueDate = new Date()
    dueDate.setDate(dueDate.getDate() + 3) // Vencimento em 3 dias

    const paymentPayload: Record<string, unknown> = {
      customer: asaasCustomerId,
      billingType: billingType || 'PIX',
      value: paymentValue,
      dueDate: dueDate.toISOString().split('T')[0],
      externalReference: order.id,
      description: `Pedido #${order.id.slice(0, 8)} - ${order.companies?.[0]?.name || 'Loja'}`,
    }

    // Split real do Asaas: a loja recebe sua parte diretamente na subconta.
    // O entregador ainda nao e conhecido nesta etapa; sua transferencia e
    // criada na conclusao da entrega. Sem walletId configurado, mantemos o
    // ledger interno e nao enviamos um UUID local invalido ao Asaas.
    const platformFeeCents = feeChargedCents
    const courierReserveCents = deliveryFeeCents
    // Se a loja subsidia a entrega, a reserva do entregador sai da parte
    // economica da loja. Se o cliente paga, o frete ja compoe a cobranca.
    // O cliente cobre a tarifa via acréscimo por transação; a loja não deve pagá-la novamente.
    // Regra anterior: a loja absorve a taxa de processamento;
    // a plataforma retém integralmente a comissão e a reserva da entrega.
    // Os valores abaixo são reservas CONSERVADORAS, não tarifas contratadas.
    // A loja recebe os produtos sem novo desconto de comissão: a plataforma
    // já cobra sua única taxa no total pago pelo cliente.
    const companyGrossCents = productsCents
    if (companyGrossCents <= 0 || chargedCents < companyGrossCents + courierReserveCents) {
      return new Response(JSON.stringify({error:'Valor insuficiente para distribuir os repasses.',code:'INVALID_FINANCIAL_ALLOCATION'}),{status:422,headers:{...corsHeaders,'Content-Type':'application/json'}});
    }
    const companyPercent = floorPercent4(companyGrossCents,Math.max(1,chargedCents));
    if (hasStoreSubaccount) {
      paymentPayload['split'] = [{
        walletId: companyOwner!.asaas_wallet_id,
        fixedValue: fromCents(companyGrossCents),
        externalReference: `order:${order.id}:company`,
        description: `Repasse loja pedido #${order.id.slice(0, 8)}`,
      }]
    }

    if (billingType==='CREDIT_CARD' && count>1) { paymentPayload['installmentCount']=count; paymentPayload['totalValue']=paymentValue; delete paymentPayload['value']; }

    // Adicionar campos especificos por tipo de pagamento
    if (billingType === 'CREDIT_CARD') {
      let existingToken: string | null = null
      if (savedCardId) {
        const { data: saved, error: cardError } = await supabase.from('ce_saved_payment_cards')
          .select('token,asaas_customer_id').eq('id', String(savedCardId)).eq('user_id',user.id).maybeSingle()
        if (cardError || !saved || saved.asaas_customer_id !== asaasCustomerId) {
          return new Response(JSON.stringify({error:'Cartão salvo indisponível para este cliente.'}), {status:403,headers:{...corsHeaders,'Content-Type':'application/json'}})
        }
        existingToken = saved.token
      } else if (!creditCardNumber || !expiryMonth || !expiryYear || !ccv) {
        return new Response(JSON.stringify({error:'Dados do cartão incompletos'}), {status:400,headers:{...corsHeaders,'Content-Type':'application/json'}})
      }
      if (accountPostalCode.length !== 8 || !accountAddressNumber || accountPhone.length < 10) {
        return new Response(
          JSON.stringify({ error: 'Complete CEP, número e telefone no seu perfil antes de pagar com cartão.' }),
          { status: 422, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }

      if (existingToken) {
        paymentPayload['creditCardToken'] = existingToken
      } else {
        paymentPayload['creditCard'] = {
          holderName: creditCardHolderName || client.name,
          number: String(creditCardNumber).replace(/\D/g, ''),
          expiryMonth: String(expiryMonth), expiryYear: String(expiryYear), ccv: String(ccv),
        }
        paymentPayload['creditCardHolderInfo'] = {
          name: creditCardHolderName || client.name,
          email: profile?.email || client.email, cpfCnpj: accountCpf,
          postalCode: accountPostalCode, addressNumber: accountAddressNumber,
          addressComplement: accountAddressComplement, phone: accountPhone,
        }
      }
      // remoteIp e exigido pela Asaas para cobranca no cartao (PCI-DSS).
      const remoteIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
        || req.headers.get('x-real-ip')
      if (!remoteIp) {
        throw new Error('Não foi possível identificar o IP para a cobrança por cartão')
      }
      paymentPayload['remoteIp'] = remoteIp
      // Cartao compensa na hora — vencimento e hoje.
      paymentPayload['dueDate'] = new Date().toISOString().split('T')[0]
    }

    const paymentRes = await fetch(`${baseUrl}/payments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(paymentPayload)
    })

    const paymentData = await paymentRes.json()

    if (!paymentRes.ok) {
      console.error('[create-payment] Erro de processamento Asaas:', paymentData?.errors?.[0]?.code || paymentRes.status)
      return new Response(
        JSON.stringify({ 
          error: paymentData.errors?.[0]?.description || 'Erro ao criar pagamento' 
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Se o valor líquido real divergir, cancelar cobrança antes de oferecê-la.
    const actualNetCents = paymentData.netValue == null ? null : toCents(paymentData.netValue)
    if (actualNetCents === null || actualNetCents < companyGrossCents + courierReserveCents) {
      const cancel = await fetch(`${baseUrl}/payments/${encodeURIComponent(paymentData.id)}`, { method: 'DELETE', headers })
      if (!cancel.ok) {
        console.error('[create-payment] Revisão financeira necessária; cobrança não cancelada', { orderId: order.id, paymentId: paymentData.id })
        return new Response(JSON.stringify({ error: 'A cobrança foi criada mas precisa de conferência. Não tente pagar ou criar outra cobrança; contate o suporte.', code: 'PAYMENT_RECONCILIATION_REQUIRED' }),
          { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ error: 'As taxas efetivas do banco superaram a reserva prevista. A cobrança foi cancelada.', code: 'BANK_FEES_EXCEED_RESERVE' }),
        { status: 422, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // Tokenização opcional: guardar somente token retornado pela Asaas após cobrança aprovada.
    // Se a conta não estiver habilitada para tokenização, o checkout continua sem salvar cartão.
    let cardSaved = false
    if (billingType === 'CREDIT_CARD' && saveCard === true && !savedCardId &&
        paymentData.creditCardToken && ['CONFIRMED','RECEIVED'].includes(paymentData.status)) {
      const digits = String(creditCardNumber || '').replace(/\D/g, '')
      const { error: tokenSaveError } = await supabase.from('ce_saved_payment_cards').insert({
        user_id: user.id, asaas_customer_id: asaasCustomerId,
        token: String(paymentData.creditCardToken), last4: digits.slice(-4),
        brand: String(paymentData.creditCard?.creditCardBrand || 'Cartão').slice(0,30),
        expiry_month: String(expiryMonth).padStart(2,'0'), expiry_year: String(expiryYear),
      })
      if (tokenSaveError) console.error('[create-payment] Falha ao salvar token do cartão:', tokenSaveError.code)
      else cardSaved = true
    }

    // Salvar antes de responder ao cliente. Nunca fingir sucesso se a
    // cobranca foi criada no gateway mas nao ficou vinculada ao pedido.
    const mappedStatus = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(paymentData.status)
      ? 'confirmed' : 'pending'
    const { data: savedPayment, error: paymentInsertError } = await supabase
      .from('payments')
      .upsert({
        ...(previousPayment?.id ? { id: previousPayment.id } : {}),
        order_id: order.id,
        client_id: user.id,
        gateway: 'asaas',
        gateway_payment_id: paymentData.id,
        gateway_customer_id: asaasCustomerId,
        amount: paymentValue,
        status: mappedStatus,
        payment_method: billingType || 'PIX',
        billing_type: billingType || 'PIX',
        installment_count: count
      }, { onConflict: 'order_id' }).select('*').single()

    if (paymentInsertError || !savedPayment) {
      console.error('[create-payment] Error saving payment:', paymentInsertError)
      throw new Error('Cobrança criada, mas não foi possível registrá-la. Contate o suporte com o número do pedido antes de tentar novamente.')
    }

    const asaasQuote = routingDecision.quotes.find(quote => quote.provider === 'asaas')
    const winnerQuote = routingDecision.quotes.find(quote => quote.provider === routingDecision.economicWinner)
    const estimatedSavingsCents = asaasQuote?.totalCostCents != null && winnerQuote?.totalCostCents != null
      ? Math.max(0, asaasQuote.totalCostCents - winnerQuote.totalCostCents) : 0
    const { error: routingLogError } = await supabase.from('payment_routing_decisions').insert({
      order_id: order.id, payment_id: savedPayment.id, method: billingType, installments: count,
      amount_cents: chargedCents, selected_provider: routingDecision.selectedProvider,
      economic_winner: routingDecision.economicWinner, shadow_mode: routingDecision.shadowMode,
      reason: routingDecision.reason, quotes: routingDecision.quotes,
      discarded_providers: routingDecision.quotes.filter(quote => !quote.eligible),
      estimated_savings_cents: estimatedSavingsCents,
    })
    if (routingLogError) throw routingLogError

    // Snapshot imutavel da regra usada na cobranca. O valor efetivo do split
    // e do netValue sera conciliado pelo webhook; aqui guardamos a intencao
    // em centavos sem fingir que o bruto equivale ao liquidado.
    const { error: allocationError } = await supabase.from('payment_allocations').upsert({
      payment_id: savedPayment.id,
      order_id: order.id,
      delivery_payer: deliveryPayer,
      charged_amount: paymentValue,
      products_amount: fromCents(productsCents),
      delivery_liability: fromCents(courierReserveCents),
      platform_fee_expected: fromCents(platformFeeCents),
      company_gross_expected: fromCents(companyGrossCents),
      company_split_percent: companyPercent,
      provider_net_amount: paymentData.netValue ?? null,
      provider_fee_amount: paymentData.netValue == null ? null : fromCents(chargedCents - toCents(paymentData.netValue)),
      company_split_actual: hasStoreSubaccount ? fromCents(companyGrossCents) : 0,
      payout_route: hasStoreSubaccount ? 'SUBACCOUNT_SPLIT' : 'PLATFORM_CUSTODY',
      store_subaccount_required: !hasStoreSubaccount,
      store_payout_status: hasStoreSubaccount ? 'SPLIT_PENDING' : 'PENDING_SUBACCOUNT',
      status: mappedStatus === 'confirmed' ? 'CONFIRMED' : 'CREATED',
    }, { onConflict: 'payment_id' })
    if (allocationError) throw allocationError

    // Retornar dados do pagamento
    let extraData: Record<string, string> = {}

    if (billingType === 'PIX' || !billingType) {
      // Buscar QR Code do PIX
      try {
        const pixRes = await fetch(`${baseUrl}/payments/${paymentData.id}/pixQrCode`, { headers })
        const pixData = await pixRes.json()
        if (pixRes.ok) {
          extraData = {
            pixQrCode: pixData.payload,
            pixQrCodeImage: pixData.encodedImage,
            pixExpirationDate: pixData.expirationDate
          }
        }
      } catch (e) {
        console.error('[create-payment] Error getting PIX QR:', e)
      }
    }

    if (billingType === 'PIX' && extraData['pixQrCode']) {
      const { error: qrSaveError } = await supabase.from('payments').update({
        pix_qr_code: extraData['pixQrCode'],
        pix_qr_code_image: extraData['pixQrCodeImage'],
        pix_expiration_date: extraData['pixExpirationDate'],
      }).eq('id', savedPayment.id)
      if (qrSaveError) throw qrSaveError
    }

    if (mappedStatus === 'confirmed') {
      const { error: orderUpdateError } = await supabase.from('orders')
        .update({ status: 'paid', payment_status: 'paid' })
        .eq('id', order.id).eq('status', 'pending')
      if (orderUpdateError) throw orderUpdateError
    }

    return new Response(
      JSON.stringify({
        success: true,
        cardSaved,
        cardSaveUnavailable: billingType === 'CREDIT_CARD' && saveCard === true && !cardSaved,
        payment: { ...savedPayment, ...extraData },
        storePayout: hasStoreSubaccount
          ? { route: 'SUBACCOUNT_SPLIT', subaccountRequired: false }
          : { route: 'PLATFORM_CUSTODY', subaccountRequired: true },
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )

  } catch (error: any) {
    console.error('[create-payment] Error:', error)
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
