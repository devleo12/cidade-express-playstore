import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const cors = { 'Access-Control-Allow-Origin': 'https://www.cidadeexpress.com.br',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
})
const digits = (value: unknown) => String(value || '').replace(/\D/g, '')
// Link de KYC não é parte garantida do schema público de SubAccount.
// Apenas URLs HTTPS efetivamente retornadas pela API em domínio oficial são aceitas.
const providerOnboardingUrl = (data: any): string | null => {
  const candidates = [
    data?.onboardingUrl, data?.onboarding_url, data?.kycUrl,
    data?.verificationUrl, data?.verification_url,
    data?.onboarding?.url, data?.kyc?.url, data?.verification?.url,
  ]
  for (const value of candidates) {
    if (typeof value !== 'string' || value.length > 2048) continue
    try {
      const parsed = new URL(value)
      if (parsed.protocol === 'https:' &&
        (parsed.hostname === 'abacatepay.com' || parsed.hostname.endsWith('.abacatepay.com'))) return parsed.toString()
    } catch { /* URL inválida */ }
  }
  return null
}

serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return reply({ error: 'Método não permitido' }, 405)
  const authorization = req.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ') || authorization.length < 30) return reply({ error: 'Sessão não enviada. Entre novamente no Cidade Express antes de gerenciar subcontas.', code: 'SESSION_REQUIRED', origin: 'cidade_express' }, 401)
  try {
    const url = Deno.env.get('SUPABASE_URL') || ''
    const anon = Deno.env.get('SUPABASE_ANON_KEY') || ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    const apiKey = Deno.env.get('ABACATEPAY_API_KEY') || ''
    const environment = Deno.env.get('ABACATEPAY_ENVIRONMENT') === 'production' ? 'production' : 'sandbox'
    if (!apiKey) return reply({ error: 'AbacatePay não configurada' }, 503)
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } } })
    const service = createClient(url, serviceKey)
    const { data: { user }, error: authError } = await userClient.auth.getUser(authorization.slice(7))
    if (authError || !user) return reply({ error: 'Sua sessão expirou. Atualize o login no Cidade Express e tente novamente.', code: 'SESSION_EXPIRED', origin: 'cidade_express' }, 401)
    const body = await req.json().catch(() => ({}))
    const ownerType = body.ownerType === 'courier' ? 'courier' : 'company'
    const ownerId = String(body.ownerId || '')
    const action = body.action === 'get' ? 'get' : 'create'
    if (!ownerId) return reply({ error: 'Participante obrigatório' }, 400)
    if (action === 'create') return reply({success:false,code:'SUBACCOUNTS_DISABLED',error:'Cadastro de subcontas desativado; recebimento centralizado no Cidade Express.'},410)

    const { data: actor } = await service.from('users').select('user_type').eq('id', user.id).maybeSingle()
    const isAdmin = actor?.user_type === 'admin'
    let name = ''; let taxId = ''; let authorized = isAdmin
    if (ownerType === 'company') {
      const { data: company } = await service.from('companies').select('id,owner_id,name,legal_name,cnpj')
        .eq('id', ownerId).maybeSingle()
      if (!company) return reply({ error: 'Loja não encontrada' }, 404)
      authorized ||= company.owner_id === user.id
      name = company.legal_name || company.name; taxId = digits(company.cnpj)
    } else {
      const { data: courier } = await service.from('couriers').select('id,user_id').eq('id', ownerId).maybeSingle()
      if (!courier) return reply({ error: 'Entregador não encontrado' }, 404)
      authorized ||= courier.user_id === user.id
      const { data: profile } = await service.from('users').select('name,cpf').eq('id', courier.user_id).maybeSingle()
      name = profile?.name || 'Entregador'; taxId = digits(profile?.cpf)
    }
    if (!authorized) return reply({ error: 'Acesso negado' }, 403)
    if (![11, 14].includes(taxId.length)) return reply({ error: 'CPF/CNPJ precisa estar completo e validado' }, 422)

    const accountQuery = service.from('financial_accounts').select('*').eq('owner_type', ownerType)
      .eq(ownerType === 'company' ? 'company_id' : 'courier_id', ownerId)
      .eq('provider', 'abacatepay').eq('environment', environment)
    const { data: localAccount } = await accountQuery.maybeSingle()
    if (action === 'get' && !localAccount?.provider_account_id) return reply({ success: true, exists: false, account: null, activationRequired: true, message: 'Subconta ainda não cadastrada. Clique em Criar subconta para iniciar.' })
    // Não solicitar uma segunda subconta quando já existe uma vinculação local.
    if (action === 'create' && localAccount?.provider_account_id) {
      return reply({ success: true, exists: true, account: {
        id: localAccount.provider_account_id,
        status: localAccount.account_status || 'PENDING',
        balance: null,
      }, activationRequired: localAccount.account_status !== 'APPROVED', alreadyExists: true,
        onboardingUrl: localAccount.onboarding_url || null,
        onboardingLinkAvailable: Boolean(localAccount.onboarding_url) })
    }

    const endpoint = action === 'get' ? `/sub-accounts/get?id=${encodeURIComponent(localAccount.provider_account_id)}`
      : '/sub-accounts/create'
    const providerResponse = await fetch(`https://api.abacatepay.com/v2${endpoint}`, {
      method: action === 'get' ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: action === 'get' ? undefined : JSON.stringify({ name, taxId, externalId: `${ownerType}:${ownerId}`,
        metadata: { participantType: ownerType, participantId: ownerId } }),
    })
    const envelope = await providerResponse.json().catch(() => ({}))
    if (!providerResponse.ok || envelope.success !== true || !envelope.data?.id) {
      const providerCode = typeof envelope?.error?.code === 'string' ? envelope.error.code.slice(0,70)
        : typeof envelope?.code === 'string' ? envelope.code.slice(0,70) : null
      // Não registrar token, CPF/CNPJ ou payload integral da resposta.
      console.error('[manage-abacatepay-subaccount] provider_failure', {
        action, environment, httpStatus: providerResponse.status, providerCode,
      })
      if (providerResponse.status === 401 || providerResponse.status === 403) {
        return reply({
          error: 'A sessão do Cidade Express foi aceita, mas a AbacatePay recusou a autenticação ou permissão desta chave para subcontas. Verifique as permissões de SUBACCOUNT:CREATE/READ da chave v2 de produção.',
          code: 'ABACATEPAY_SUBACCOUNT_PERMISSION_DENIED', origin: 'abacatepay',
          providerStatus: providerResponse.status, providerCode
        }, 424)
      }
      return reply({
        error: 'A AbacatePay não concluiu a operação de subconta. Verifique a permissão e os dados cadastrais da loja.',
        code: 'ABACATEPAY_SUBACCOUNT_PROVIDER_ERROR', origin: 'abacatepay',
        providerStatus: providerResponse.status, providerCode,
      }, providerResponse.status === 422 ? 422 : 502)
    }
    if (typeof envelope.data.devMode === 'boolean' && envelope.data.devMode !== (environment === 'sandbox')) {
      return reply({ error: 'Chave AbacatePay incompatível com o ambiente' }, 503)
    }
    const onboardingUrl = providerOnboardingUrl(envelope.data) || localAccount?.onboarding_url || null
    const checkedAt = new Date().toISOString()
    if (action === 'get') {
      // Sem status de KYC oficial, não habilitar cobranças ou repasses automaticamente.
      const values: Record<string, unknown> = { provider_checked_at: checkedAt, updated_at: checkedAt }
      if (onboardingUrl) values.onboarding_url = onboardingUrl
      if (localAccount?.id) {
        const {error:checkError}=await service.from('financial_accounts').update(values).eq('id',localAccount.id)
        if(checkError) console.error('[manage-abacatepay-subaccount] failed_to_persist_check')
      }
      return reply({success:true,exists:true,account:{
        id:envelope.data.id,status:localAccount.account_status || 'PENDING',
        balance:envelope.data.balance ?? null
      },onboardingUrl,onboardingLinkAvailable:Boolean(onboardingUrl),
      activationRequired: localAccount.account_status !== 'APPROVED',
      providerCheckedAt: checkedAt, providerStatus:localAccount.provider_status || null})
    }
    const accountValues = { owner_type: ownerType, company_id: ownerType === 'company' ? ownerId : null,
      courier_id: ownerType === 'courier' ? ownerId : null, provider: 'abacatepay', environment,
      provider_account_id: envelope.data.id, recipient_id: envelope.data.id,
      account_status: 'PENDING', provider_status: envelope.data.status || 'CREATED',
      onboarding_status: 'REQUIRES_KYC_AND_SPLIT_APPROVAL', onboarding_url:onboardingUrl,
      provider_checked_at: checkedAt,updated_at: checkedAt }
    const saveResult = localAccount?.id
      ? await service.from('financial_accounts').update(accountValues).eq('id', localAccount.id)
      : await service.from('financial_accounts').insert(accountValues)
    const saveError = saveResult.error
    if (saveError) return reply({ error: 'Subconta criada/consultada, mas o vínculo local requer reconciliação',
      code: 'ABACATEPAY_LOCAL_SAVE_FAILED' }, 500)
    if (ownerType === 'company') await service.from('store_gateway_accounts').upsert({ company_id: ownerId,
      provider: 'abacatepay', environment, provider_account_id: envelope.data.id, recipient_id: envelope.data.id,
      status: 'PENDING', kyc_status: 'PENDING', split_enabled: false, enabled: false },
      { onConflict: 'company_id,provider,environment' })
    return reply({ success: true, exists: true, account: { id: envelope.data.id, status: 'PENDING',
      balance: envelope.data.balance }, activationRequired: true, onboardingUrl,
      onboardingLinkAvailable:Boolean(onboardingUrl), providerCheckedAt:checkedAt })
  } catch (error) {
    console.error('[manage-abacatepay-subaccount]', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Não foi possível processar a subconta agora' }, 500)
  }
})
