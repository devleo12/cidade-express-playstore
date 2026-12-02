// BEGIN EMBEDDED _shared/cors.ts
/**
 * CORS compartilhado entre as Edge Functions.
 *
 * Em vez de `Access-Control-Allow-Origin: *` (que permite que qualquer site
 * chame as funcoes a partir do navegador do usuario), a origem e validada
 * contra a lista em ALLOWED_ORIGINS.
 *
 * Secret opcional:
 *   ALLOWED_ORIGINS = "https://www.cidadeexpress.com.br"
 *
 * Se nao configurado, cai para "*" apenas fora de producao.
 */

const PRODUCTION_ORIGINS = [
  'https://www.cidadeexpress.com.br',
  'https://cidadeexpress.com.br',
  // Capacitor usa o hostname de producao configurado no aplicativo. Os dois
  // esquemas abaixo mantêm compatibilidade com builds nativos anteriores.
  'capacitor://localhost',
  'https://localhost',
];

const BASE_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, asaas-access-token, traceparent, tracestate, baggage',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
};

function normalizeOrigin(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '').replace(/\/$/, '');
}

function allowedOrigins(): string[] {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

  // Cidade Express production origin is an explicit safe default. This also
  // prevents a harmless trailing slash/quote in the secret from breaking CORS.
  return [...new Set([...PRODUCTION_ORIGINS, ...configured])];
}

function isProduction(): boolean {
  return Deno.env.get('ASAAS_ENVIRONMENT') === 'production' ||
    Deno.env.get('APP_ENV') === 'production';
}

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = normalizeOrigin(req.headers.get('origin') ?? '');
  const list = allowedOrigins();

  if (list.length === 0) return { ...BASE_HEADERS };

  return {
    ...BASE_HEADERS,
    ...(list.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
  };
}

/** Resposta padrao para preflight OPTIONS. */
function preflight(req: Request): Response {
  const headers = corsHeadersFor(req);
  const hasOrigin = !req.headers.get('origin') || Boolean(headers['Access-Control-Allow-Origin']);
  return new Response(null, { status: hasOrigin ? 204 : 403, headers });
}

/** Resposta JSON ja com os headers de CORS aplicados. */
function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' },
  });
}
// END EMBEDDED _shared/cors.ts
Deno.serve((req) =>
  req.method === "OPTIONS"
    ? preflight(req)
    : new Response(
        JSON.stringify({
          error:
            "Utilize a nova gestÃ£o de convites da equipe. Atualize a aplicaÃ§Ã£o.",
        }),
        {
          status: 410,
          headers: {
            ...corsHeadersFor(req),
            "Content-Type": "application/json",
          },
        },
      ),
);
