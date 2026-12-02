import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

function validCnpj(value: string) {
  if (!/^\d{14}$/.test(value) || /^(\d)\1+$/.test(value)) return false;
  const calc = (base: string, weights: number[]) => {
    const sum = weights.reduce((total, weight, index) => total + Number(base[index]) * weight, 0);
    const remainder = sum % 11;
    return remainder < 2 ? 0 : 11 - remainder;
  };
  const digit1 = calc(value.slice(0, 12), [5,4,3,2,9,8,7,6,5,4,3,2]);
  const digit2 = calc(value.slice(0, 12) + digit1, [6,5,4,3,2,9,8,7,6,5,4,3,2]);
  return value.endsWith(`${digit1}${digit2}`);
}

type ProviderResult = { ok: boolean; status: number; data?: Record<string, unknown>; provider: string };

async function fetchProvider(url: string, provider: string): Promise<ProviderResult> {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        // A BrasilAPI pode bloquear o User-Agent padrao de runtimes server-side.
        'User-Agent': 'CidadeExpress/1.0 (consulta cadastral)',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) return { ok: false, status: response.status, provider };
    return { ok: true, status: 200, provider, data: await response.json() };
  } catch {
    return { ok: false, status: 0, provider };
  }
}

function normalizedResponse(cnpj: string, data: Record<string, unknown>, source: string) {
  const text = (key: string) => typeof data[key] === 'string' ? String(data[key]) : '';
  return {
    cnpj,
    legalName: text('razao_social'),
    tradeName: text('nome_fantasia') || text('razao_social'),
    phone: text('ddd_telefone_1') || text('ddd_telefone_2'),
    email: text('email'),
    cep: String(data.cep || ''),
    address: [text('descricao_tipo_de_logradouro'), text('logradouro'), text('numero'), text('bairro')].filter(Boolean).join(' '),
    city: text('municipio'),
    state: text('uf'),
    status: text('descricao_situacao_cadastral'),
    source,
  };
}

function formattedCnpj(value: string) {
  return value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

async function companyAlreadyRegistered(cnpj: string): Promise<{ registered: boolean; checked: boolean }> {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) return { registered: false, checked: false };

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin
    .from('companies')
    .select('id')
    .in('cnpj', [cnpj, formattedCnpj(cnpj)])
    .limit(1);

  if (error) {
    console.error('[lookup-cnpj] Falha ao verificar CNPJ já cadastrado', { code: error.code });
    return { registered: false, checked: false };
  }
  return { registered: Boolean(data?.length), checked: true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return reply({ error: 'Método não permitido' }, 405);

  let cnpj = '';
  let checkOnly = false;
  try {
    const body = await req.json();
    cnpj = String(body.cnpj || '').replace(/\D/g, '');
    checkOnly = body.checkOnly === true;
  } catch {
    return reply({ error: 'Corpo da requisição inválido' }, 400);
  }
  if (!validCnpj(cnpj)) return reply({ error: 'CNPJ inválido' }, 400);

  const availability = await companyAlreadyRegistered(cnpj);
  if (availability.registered) {
    return reply({
      available: false,
      code: 'CNPJ_ALREADY_REGISTERED',
      error: 'Este CNPJ já possui uma loja cadastrada. Entre na conta existente ou fale com o suporte.',
    }, 409);
  }
  if (checkOnly) {
    if (!availability.checked) {
      return reply({
        code: 'CNPJ_AVAILABILITY_UNAVAILABLE',
        error: 'Não foi possível confirmar o CNPJ agora. Aguarde alguns instantes e tente novamente.',
        retryable: true,
      }, 503);
    }
    return reply({ available: true });
  }

  const brasilApi = await fetchProvider(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, 'BrasilAPI');
  if (brasilApi.ok && brasilApi.data) return reply(normalizedResponse(cnpj, brasilApi.data, 'BrasilAPI/Minha Receita'));
  if (brasilApi.status === 404) return reply({ error: 'CNPJ não encontrado' }, 404);

  // Contingência passiva: consulta a mesma base pública diretamente quando o agregador falha.
  const minhaReceita = await fetchProvider(`https://minhareceita.org/${cnpj}`, 'Minha Receita');
  if (minhaReceita.ok && minhaReceita.data) return reply(normalizedResponse(cnpj, minhaReceita.data, 'Minha Receita'));
  if (minhaReceita.status === 404) return reply({ error: 'CNPJ não encontrado' }, 404);

  console.warn('[lookup-cnpj] Provedores indisponíveis', {
    brasilApiStatus: brasilApi.status,
    minhaReceitaStatus: minhaReceita.status,
  });
  return reply({
    error: 'A consulta automática está temporariamente indisponível. Tente novamente ou preencha os dados manualmente.',
    code: 'CNPJ_PROVIDER_UNAVAILABLE',
    retryable: true,
    manualEntryAllowed: true,
  }, 503);
});
