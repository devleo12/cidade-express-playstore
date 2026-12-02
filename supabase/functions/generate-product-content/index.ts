import { serve } from 'https://deno.land/std@0.190.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

const cors = {
  'Access-Control-Allow-Origin': 'https://www.cidadeexpress.com.br',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
})

const schema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    short_description: { type: 'string' },
    full_description: { type: 'string' },
    category: { type: 'string' },
    item_type: { type: 'string', enum: ['product', 'service'] },
    unit_label: { type: 'string' },
    suggested_price_brl: { type: 'number' },
    suggested_stock: { type: 'integer' },
    service_duration_minutes: { type: 'integer' },
    variations: {
      type: 'array', maxItems: 6,
      items: {
        type: 'object', additionalProperties: false,
        properties: { name: { type: 'string' }, price_adjustment: { type: 'number' } },
        required: ['name', 'price_adjustment'],
      },
    },
    addons: {
      type: 'array', maxItems: 6,
      items: {
        type: 'object', additionalProperties: false,
        properties: { name: { type: 'string' }, price: { type: 'number' } },
        required: ['name', 'price'],
      },
    },
    confidence: { type: 'number' },
    review_notes: { type: 'array', maxItems: 5, items: { type: 'string' } },
  },
  required: ['name', 'short_description', 'full_description', 'category', 'item_type', 'unit_label',
    'suggested_price_brl', 'suggested_stock', 'service_duration_minutes', 'variations', 'addons',
    'confidence', 'review_notes'],
}

function cleanText(value: unknown, max: number) {
  return [...String(value || '')]
    .map(char => {
      const code = char.codePointAt(0) ?? 0
      return code < 32 || code === 127 ? ' ' : char
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (req.method !== 'POST') return json({ error: 'Método não permitido' }, 405)

  const authorization = req.headers.get('Authorization') || ''
  if (!authorization.startsWith('Bearer ')) return json({ error: 'Não autenticado' }, 401)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    const groqKey = (Deno.env.get('GROQ_API_KEY') || '').trim()
    if (!groqKey) return json({ error: 'A automação ainda não foi configurada pelo administrador.' }, 503)

    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } })
    const service = createClient(supabaseUrl, serviceKey)
    const { data: { user }, error: authError } = await userClient.auth.getUser(authorization.slice(7))
    if (authError || !user) return json({ error: 'Sessão inválida' }, 401)

    const { data: actor } = await service.from('users').select('user_type').eq('id', user.id).maybeSingle()
    let allowed = actor?.user_type === 'company' || actor?.user_type === 'admin'
    if (!allowed && actor?.user_type === 'staff') {
      const { data: staffAllowed } = await userClient.rpc('staff_has_permission', { p_permission: 'products' })
      allowed = staffAllowed === true
    }
    if (!allowed) return json({ error: 'Acesso restrito à gestão de produtos da loja.' }, 403)

    const encoder = new TextEncoder()
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(user.id))
    const subjectHash = Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('')
    const { data: limitData, error: limitError } = await service.rpc('consume_rate_limit', {
      p_scope: 'generate-product-content:user', p_subject_hash: subjectHash,
      p_max_requests: 10, p_window_seconds: 600,
    })
    const limit = Array.isArray(limitData) ? limitData[0] : limitData
    if (limitError || !limit) return json({ error: 'Não foi possível validar o limite de uso.' }, 503)
    if (limit.allowed !== true) return json({ error: 'Limite de gerações atingido. Aguarde alguns minutos.' }, 429)

    const body = await req.json().catch(() => ({}))
    const image = String(body.image || '')
    const dataImage = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)
    let trustedRemoteImage = false
    if (image.startsWith('https://')) {
      try { trustedRemoteImage = new URL(image).hostname === 'emfaildhgfmjqvznktmy.supabase.co' } catch { trustedRemoteImage = false }
    }
    if (!dataImage && !trustedRemoteImage) return json({ error: 'Envie uma imagem JPG, PNG ou WebP válida.' }, 422)
    if (dataImage && image.length > 8_000_000) return json({ error: 'A imagem é grande demais para análise.' }, 413)

    const hint = body.itemTypeHint === 'service' ? 'serviço profissional' : 'produto ou alimento'
    const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(35_000),
      headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('GROQ_VISION_MODEL') || 'qwen/qwen3.8-27b',
        temperature: 0.2,
        max_completion_tokens: 2200,
        messages: [
          {
            role: 'system',
            content: `Você é um redator publicitário brasileiro especializado em anúncios de marketplace.
Use a imagem apenas para identificar o item e extrair características verificáveis. A resposta final deve parecer um anúncio pronto para vender, nunca um relato da análise da foto.

REGRAS OBRIGATÓRIAS:
- O nome deve ser um título comercial direto, como "Suporte Veicular para Celular", sem frases como "isso é", "parece ser" ou "na imagem".
- A descrição curta deve destacar a principal utilidade e o benefício para o comprador.
- A descrição completa deve apresentar o produto, funções, características visíveis, situações de uso e benefícios em linguagem persuasiva, natural e objetiva.
- Nunca mencione foto, imagem, caixa, embalagem, rótulo, texto visível, processo de análise ou incerteza dentro de name, short_description ou full_description.
- Não use primeira pessoa e não escreva "na caixa diz", "é possível ver", "o produto aparenta" ou equivalentes.
- Não invente marca, material, medida, composição, peso, compatibilidade, certificação, garantia ou benefício médico não verificável. Dúvidas e estimativas pertencem somente a review_notes.
- Preços são estimativas conservadoras em BRL e devem ser sinalizados em review_notes.
- Se não houver item comercial identificável, use confidence 0 e explique em review_notes.`,
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: `Transforme o item identificado em um anúncio comercial de ${hint} pronto para publicação. Escreva como vendedor profissional: título objetivo, descrição curta orientada ao benefício e descrição completa com características, funções, utilidades e motivos para comprar. Não descreva o ato de observar a foto ou ler a embalagem. A descrição curta deve ter até 140 caracteres e a completa até 900. Para campos inaplicáveis, use zero ou lista vazia. Sugira no máximo seis variações e seis complementos somente quando forem plausíveis e verificáveis.` },
              { type: 'image_url', image_url: { url: image } },
            ],
          },
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'product_catalog_content', strict: true, schema } },
      }),
    })

    const groqEnvelope = await groqResponse.json().catch(() => ({}))
    if (!groqResponse.ok) {
      console.error('[generate-product-content] Groq recusou', groqResponse.status, groqEnvelope?.error?.code || 'unknown')
      const status=groqResponse.status;
      const msg=status===401?'Credencial de IA inválida. Consulte o suporte.':
        status===429?'Limite temporário de solicitações de IA. Aguarde e tente novamente.':
        status===400?'A IA rejeitou os dados da imagem. Tente outra foto JPG/PNG/WebP mais clara.':
        'O serviço de IA está indisponível. Tente novamente em instantes.';
      return json({ error: msg, code: 'VISION_PROVIDER_'+status }, status===429?429:502)
    }
    const raw = groqEnvelope?.choices?.[0]?.message?.content
    if (typeof raw !== 'string') return json({ error: 'A automação não retornou conteúdo utilizável.' }, 502)
    let parsed:Record<string,unknown>;
    try { parsed=JSON.parse(raw) } catch { return json({error:'A IA não retornou um cadastro válido. Tente novamente.',code:'VISION_INVALID_JSON'},502) }
    const content = {
      name: cleanText(parsed.name, 120),
      shortDescription: cleanText(parsed.short_description, 140),
      description: cleanText(parsed.full_description, 900),
      category: cleanText(parsed.category, 80),
      itemType: parsed.item_type === 'service' ? 'service' : 'product',
      unitLabel: cleanText(parsed.unit_label, 40) || (parsed.item_type === 'service' ? 'serviço' : 'unidade'),
      price: Math.min(1_000_000, Math.max(0, Number(parsed.suggested_price_brl) || 0)),
      stock: Math.min(999_999, Math.max(0, Math.trunc(Number(parsed.suggested_stock) || 0))),
      serviceDurationMinutes: Math.min(10_080, Math.max(0, Math.trunc(Number(parsed.service_duration_minutes) || 0))),
      variations: (Array.isArray(parsed.variations) ? parsed.variations : []).slice(0, 6).map((item: Record<string, unknown>) => ({
        name: cleanText(item.name, 80), priceAdjustment: String(Math.max(0, Number(item.price_adjustment) || 0)),
      })).filter((item: { name: string }) => item.name),
      addons: (Array.isArray(parsed.addons) ? parsed.addons : []).slice(0, 6).map((item: Record<string, unknown>) => ({
        name: cleanText(item.name, 80), price: String(Math.max(0, Number(item.price) || 0)),
      })).filter((item: { name: string }) => item.name),
      confidence: Math.min(1, Math.max(0, Number(parsed.confidence) || 0)),
      reviewNotes: (Array.isArray(parsed.review_notes) ? parsed.review_notes : []).slice(0, 5).map((item: unknown) => cleanText(item, 180)),
    }
    if (!content.name || content.confidence < 0.25) return json({ error: 'Não consegui identificar o item com segurança. Use uma foto mais clara e aproximada.' }, 422)
    return json({ success: true, content })
  } catch (error) {
    console.error('[generate-product-content]', error instanceof Error ? error.message : 'unknown')
    return json({ error: 'Não foi possível gerar o conteúdo agora.' }, 500)
  }
})
