import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const cors = {
  'Access-Control-Allow-Origin': 'https://www.cidadeexpress.com.br',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const cleanDigits = (value: unknown) => String(value ?? '').replace(/\D/g, '')
const cleanText = (value: unknown) => String(value ?? '').trim()

function firstNonEmpty(...values: unknown[]) {
  for (const value of values) {
    const text = cleanText(value)
    if (text) return text
  }
  return ''
}

function asaasErrorMessage(result: any, status: number) {
  const descriptions = Array.isArray(result?.errors)
    ? result.errors.map((item: any) => cleanText(item?.description || item?.message)).filter(Boolean)
    : []

  if (descriptions.length) return descriptions.join(' ')
  if (cleanText(result?.message)) return cleanText(result.message)
  return `O Asaas recusou a criação da subconta (HTTP ${status}).`
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return json({ error: 'Método não permitido' }, 405)

  const auth = req.headers.get('Authorization') || ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'Não autenticado' }, 401)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const service = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    })

    const { data: { user }, error: authError } = await userClient.auth.getUser(auth.slice(7))
    if (authError || !user) return json({ error: 'Sessão inválida' }, 401)

    const { data: account } = await service
      .from('users')
      .select('user_type,name,email,phone,cpf,cep,address,address_number,address_complement,neighborhood,city,state')
      .eq('id', user.id)
      .maybeSingle()

    if (!account || !['company', 'courier', 'admin', 'staff'].includes(account.user_type)) {
      return json({ error: 'Somente lojas, entregadores e equipe autorizada podem criar subcontas.' }, 403)
    }

    const [{ data: profile }, { data: company }] = await Promise.all([
      service
        .from('profiles')
        .select('email,phone,cpf,postal_code,address,address_number,address_complement,neighborhood,city,state')
        .eq('id', user.id)
        .maybeSingle(),
      service
        .from('companies')
        .select('name,legal_name,email,phone,cnpj,cep,address,city,state,owner_id')
        .eq('owner_id', user.id)
        .maybeSingle(),
    ])

    const body = await req.json().catch(() => ({}))
    const incomeValue = Number(body?.incomeValue)
    if (!Number.isFinite(incomeValue) || incomeValue <= 0) {
      return json({ error: 'Informe o faturamento mensal estimado.' }, 400)
    }

    const cpfCnpj = cleanDigits(company?.cnpj || body?.cpfCnpj || account?.cpf || profile?.cpf)
    if (cpfCnpj.length !== 14) {
      return json({ error: 'A criação de subconta exige CNPJ válido com 14 dígitos. Entregadores CPF devem usar a chave PIX.' }, 400)
    }

    const payload: Record<string, unknown> = {
      name: firstNonEmpty(company?.legal_name, company?.name, account?.name, body?.name),
      email: firstNonEmpty(company?.email, account?.email, profile?.email, user.email, body?.email),
      cpfCnpj,
      // The Asaas API distinguishes landline (`phone`) from mandatory cellphone (`mobilePhone`).
      // Never promote a 10-digit company landline to mobilePhone. User-entered values take precedence.
      mobilePhone: cleanDigits(firstNonEmpty(
        body?.mobilePhone,
        cleanDigits(account?.phone).length === 11 ? account?.phone : '',
        cleanDigits(profile?.phone).length === 11 ? profile?.phone : '',
        cleanDigits(company?.phone).length === 11 ? company?.phone : '',
      )),
      phone: cleanDigits(firstNonEmpty(
        body?.phone,
        cleanDigits(company?.phone).length === 10 ? company?.phone : '',
      )) || undefined,
      incomeValue,
      address: firstNonEmpty(body?.address, company?.address, account?.address, profile?.address),
      addressNumber: firstNonEmpty(body?.addressNumber, account?.address_number, profile?.address_number),
      complement: firstNonEmpty(body?.complement, account?.address_complement, profile?.address_complement) || undefined,
      province: firstNonEmpty(body?.province, account?.neighborhood, profile?.neighborhood),
      postalCode: cleanDigits(firstNonEmpty(body?.postalCode, company?.cep, account?.cep, profile?.postal_code)),
    }

    // Asaas accepts only these official enum values for legal entities.
    // Never infer the legal type from the CNPJ: require an explicit selection in the UI.
    const allowedCompanyTypes = new Set(['MEI', 'LIMITED', 'INDIVIDUAL', 'ASSOCIATION'])
    const companyType = cleanText(body?.companyType).toUpperCase()
    if (!companyType) {
      return json({ error: 'Selecione o tipo da empresa antes de criar a subconta.' }, 400)
    }
    if (!allowedCompanyTypes.has(companyType)) {
      return json({ error: 'Tipo de empresa inválido. Selecione uma das opções disponíveis no formulário.' }, 400)
    }
    payload.companyType = companyType

    if (Array.isArray(body?.webhooks) && body.webhooks.length > 0) payload.webhooks = body.webhooks

    const required: Array<[string, string]> = [
      ['name', 'Nome/Razão social'],
      ['email', 'E-mail'],
      ['mobilePhone', 'Celular'],
      ['address', 'Endereço'],
      ['addressNumber', 'Número'],
      ['province', 'Bairro'],
      ['postalCode', 'CEP'],
    ]
    const missing = required.filter(([key]) => !cleanText(payload[key])).map(([, label]) => label)
    if (missing.length) {
      return json({ error: `Complete os dados cadastrais antes de criar a subconta: ${missing.join(', ')}.` }, 400)
    }
    if (cleanDigits(payload.mobilePhone).length !== 11) {
      return json({ error: 'Informe um celular válido com DDD (11 dígitos). O telefone fixo não pode ser usado como celular no Asaas.' }, 400)
    }
    if (cleanDigits(payload.postalCode).length !== 8) {
      return json({ error: 'Informe um CEP válido com 8 dígitos no cadastro da empresa.' }, 400)
    }

    const environment = Deno.env.get('ASAAS_ENVIRONMENT') || 'sandbox'
    if (!['sandbox', 'production'].includes(environment)) {
      return json({ error: 'ASAAS_ENVIRONMENT inválido no servidor.' }, 503)
    }

    const apiKey = Deno.env.get('ASAAS_API_KEY')
    if (!apiKey) return json({ error: 'API Asaas não configurada no servidor.' }, 503)

    if (environment === 'sandbox' && !apiKey.startsWith('$aact_hmlg_')) {
      return json({ error: 'A chave ASAAS_API_KEY não corresponde ao ambiente Sandbox.' }, 503)
    }
    if (environment === 'production' && !apiKey.startsWith('$aact_prod_')) {
      return json({ error: 'A chave ASAAS_API_KEY não corresponde ao ambiente de Produção.' }, 503)
    }

    const base = environment === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'
    const asaasHeaders = {
      access_token: apiKey,
      'Content-Type': 'application/json',
      'User-Agent': Deno.env.get('ASAAS_USER_AGENT') || 'CidadeExpress/1.0',
    }

    const { data: existing } = await service
      .from('asaas_subaccounts')
      .select('wallet_id,status')
      .eq('user_id', user.id)
      .eq('environment', environment)
      .maybeSingle()

    if (existing) {
      const { data: linkedAccount, error: linkError } = await service
        .from('users')
        .update({ asaas_wallet_id: existing.wallet_id })
        .eq('id', user.id)
        .select('id,asaas_wallet_id')
        .maybeSingle()
      if (linkError || linkedAccount?.asaas_wallet_id !== existing.wallet_id) {
        console.error('[create-asaas-subaccount] existing wallet link failed', {
          userId: user.id,
          environment,
          databaseError: linkError?.message || 'wallet_not_confirmed',
        })
        return json({
          error: 'A subconta existe, mas não foi possível vinculá-la ao perfil da loja. Tente novamente ou contate o suporte.',
          code: 'ASAAS_WALLET_LINK_FAILED',
        }, 500)
      }
      return json({ success: true, alreadyExists: true, walletId: existing.wallet_id, status: existing.status })
    }

    // Also check Asaas itself. This protects against a prior successful creation followed
    // by a local DB failure, which would otherwise cause confusing duplicate-account 400s.
    const lookupResponse = await fetch(`${base}/accounts?cpfCnpj=${encodeURIComponent(cpfCnpj)}&limit=10`, {
      method: 'GET',
      headers: asaasHeaders,
    })
    if (lookupResponse.ok) {
      const lookup = await lookupResponse.json().catch(() => ({}))
      const remote = Array.isArray(lookup?.data) ? lookup.data[0] : null
      if (remote?.walletId) {
        console.error('[create-asaas-subaccount] remote account exists without local credential', {
          userId: user.id,
          environment,
          providerAccountId: remote.id,
          walletId: remote.walletId,
        })
        return json({
          error: 'Já existe uma subconta Asaas para este CNPJ, mas ela não está vinculada corretamente ao Cidade Express. Não crie outra conta; regularize a credencial da subconta no painel administrativo.',
          code: 'ASAAS_REMOTE_ACCOUNT_NOT_LINKED',
        }, 409)
      }
    }

    const response = await fetch(`${base}/accounts`, {
      method: 'POST',
      headers: asaasHeaders,
      body: JSON.stringify(payload),
    })

    const responseText = await response.text()
    let result: any = {}
    try {
      result = responseText ? JSON.parse(responseText) : {}
    } catch {
      result = { raw: responseText }
    }

    if (!response.ok || !result?.walletId) {
      const providerMessage = asaasErrorMessage(result, response.status)
      console.error('[create-asaas-subaccount] Asaas rejected request', {
        status: response.status,
        userId: user.id,
        environment,
        // Do not log API keys or the full request body.
        providerErrors: result?.errors ?? result?.message ?? 'unknown',
      })
      return json({ error: providerMessage, code: 'ASAAS_SUBACCOUNT_REJECTED' }, response.status >= 400 && response.status < 500 ? response.status : 502)
    }

    if (!result?.apiKey) {
      console.error('[create-asaas-subaccount] Asaas created account without apiKey in response', {
        userId: user.id,
        environment,
        providerAccountId: result?.id,
        walletId: result?.walletId,
      })
      return json({
        error: 'O Asaas criou a subconta, mas não retornou a credencial de acesso esperada. Não tente criar novamente; revise a conta no painel administrativo.',
        code: 'ASAAS_API_KEY_MISSING',
      }, 502)
    }

    const { error: saveError } = await service.from('asaas_subaccounts').insert({
      user_id: user.id,
      provider_account_id: result.id,
      wallet_id: result.walletId,
      api_key: result.apiKey,
      environment,
      status: result.status || 'pending',
    })

    if (saveError) {
      console.error('[create-asaas-subaccount] local persistence failed after remote creation', {
        userId: user.id,
        environment,
        providerAccountId: result.id,
        walletId: result.walletId,
        databaseError: saveError.message,
      })
      return json({
        error: 'A subconta foi criada no Asaas, mas o vínculo local falhou. Não tente criar novamente; o administrador precisa reconciliar essa conta.',
        code: 'ASAAS_CREATED_LOCAL_SAVE_FAILED',
      }, 500)
    }

    const { data: linkedAccount, error: walletSaveError } = await service
      .from('users')
      .update({ asaas_wallet_id: result.walletId })
      .eq('id', user.id)
      .select('id,asaas_wallet_id')
      .maybeSingle()
    if (walletSaveError || linkedAccount?.asaas_wallet_id !== result.walletId) {
      console.error('[create-asaas-subaccount] wallet profile link failed', {
        userId: user.id,
        environment,
        providerAccountId: result.id,
        walletId: result.walletId,
        databaseError: walletSaveError?.message || 'wallet_not_confirmed',
      })
      return json({
        error: 'A subconta foi criada, mas a walletId ainda não foi vinculada ao perfil. Tente novamente para concluir o vínculo; não crie outra subconta.',
        code: 'ASAAS_WALLET_LINK_FAILED',
      }, 500)
    }
    return json({ success: true, walletId: result.walletId, status: result.status || 'pending', activationRequired: true })
  } catch (error) {
    console.error('[create-asaas-subaccount]', error)
    return json({ error: 'Não foi possível criar a subconta agora.' }, 500)
  }
})
