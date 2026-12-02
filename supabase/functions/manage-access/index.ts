import { createClient } from "https://esm.sh/@supabase/supabase-js@2.116.0";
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

Deno.serve(async (req) => {
  const headers = {
    ...corsHeadersFor(req),
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST")
    return reply({ error: "MÃ©todo nÃ£o permitido" }, 405);
  if (Number(req.headers.get("content-length") || 0) > 16384)
    return reply({ error: "SolicitaÃ§Ã£o muito grande" }, 413);
  const url = Deno.env.get("SUPABASE_URL")!;
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const authorization = req.headers.get("authorization") || "";
  const actor = createClient(url, publicKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const {
      data: { user },
      error: authError,
    } = await actor.auth.getUser();
    if (authError || !user)
      return reply({ error: "Entre novamente para continuar." }, 401);
    const body = await req.json();
    if (body.action === "accept") {
      const inviteId = String(body.inviteId || "");
      if (!/^[0-9a-f-]{36}$/i.test(inviteId))
        return reply({ error: "Convite invÃ¡lido." }, 400);
      const { data: details, error: detailsError } = await actor.rpc(
        "ce_invitation_details",
        { p_invite: inviteId },
      );
      if (detailsError || !details)
        return reply({ error: "Convite indisponÃ­vel ou destinado a outra conta." }, 403);
      if (details.needs_password) {
        const password = String(body.password || "");
        const strong = password.length >= 8 && /[A-Z]/.test(password) &&
          /[a-z]/.test(password) && /\d/.test(password) &&
          /[^A-Za-z0-9]/.test(password);
        if (!strong)
          return reply({
            error: "A senha deve ter ao menos 8 caracteres, com letra maiÃºscula, minÃºscula, nÃºmero e sÃ­mbolo.",
          }, 400);
        const passwordResult = await admin.auth.admin.updateUserById(user.id, {
          password,
        });
        if (passwordResult.error)
          return reply({ error: "NÃ£o foi possÃ­vel definir a senha desta conta." }, 400);
        const { error: markError } = await admin.from("access_invitations")
          .update({ password_setup_completed_at: new Date().toISOString() })
          .eq("id", inviteId)
          .eq("email", user.email?.toLowerCase() || "")
          .eq("password_setup_required", true)
          .is("password_setup_completed_at", null);
        if (markError)
          return reply({ error: "Senha definida, mas o convite nÃ£o foi concluÃ­do. Tente novamente." }, 500);
      }
      const { data, error } = await actor.rpc("ce_accept_invitation", {
        p_invite: inviteId,
      });
      if (error)
        return reply({ error: "NÃ£o foi possÃ­vel aceitar o convite." }, 400);
      return reply({ ok: true, result: data });
    }
    if (body.action === "revoke") {
      const { error } = await actor.rpc("ce_revoke_invitation", {
        p_invite: body.inviteId,
      });
      if (error)
        return reply(
          { error: "NÃ£o foi possÃ­vel cancelar o convite. Confira seu acesso." },
          403,
        );
      return reply({ ok: true });
    }
    if (body.action === "member") {
      const { error } = await actor.rpc("ce_set_member", {
        p_scope: body.scope,
        p_company: body.companyId || null,
        p_user: body.userId,
        p_active: body.active === true,
        p_permissions: body.permissions,
      });
      if (error)
        return reply(
          {
            error:
              "NÃ£o foi possÃ­vel atualizar o acesso. Confira os dados e suas permissÃµes.",
          },
          403,
        );
      return reply({ ok: true });
    }
    let inviteId: string;
    if (body.action === "invite") {
      const { data, error } = await actor.rpc("ce_create_invitation", {
        p_scope: body.scope,
        p_company: body.companyId || null,
        p_email: body.email,
        p_name: body.fullName,
        p_permissions: body.permissions,
      });
      if (error)
        return reply(
          {
            error:
              "Convite nÃ£o criado. Confira e-mail, permissÃµes, limite de envio e seu acesso.",
          },
          400,
        );
      inviteId = data;
    } else if (body.action === "enroll-store") {
      const { data, error } = await actor.rpc("ce_create_prospect", {
        p_data: body.registration,
      });
      if (error)
        return reply(
          {
            error:
              "Cadastro nÃ£o criado. Confira os campos, plano, promoÃ§Ã£o e sua permissÃ£o.",
          },
          400,
        );
      inviteId = data;
    } else if (body.action === "resend") {
      // Read with the actor's RLS before using the service client. Resends create a fresh,
      // rate-limited invitation and revoke the old one so links do not accumulate.
      const { data: prior, error } = await actor
        .from("access_invitations")
        .select("*")
        .eq("id", body.inviteId)
        .single();
      if (error || !prior || prior.accepted_at || prior.revoked_at)
        return reply({ error: "Convite indisponÃ­vel." }, 403);
      const { data, error: createError } =
        prior.scope === "merchant"
          ? await actor.rpc("ce_reissue_merchant_invitation", {
              p_invite: prior.id,
            })
          : await actor.rpc("ce_create_invitation", {
              p_scope: prior.scope,
              p_company: prior.company_id,
              p_email: prior.email,
              p_name: prior.full_name,
              p_permissions: prior.permissions,
            });
      if (createError)
        return reply(
          { error: "Sem permissÃ£o ou limite de reenvio atingido." },
          403,
        );
      inviteId = data;
    } else return reply({ error: "AÃ§Ã£o invÃ¡lida" }, 400);
    const { data: invite, error: readError } = await admin
      .from("access_invitations")
      .select("id,email,full_name")
      .eq("id", inviteId)
      .single();
    if (readError || !invite)
      return reply({ error: "NÃ£o foi possÃ­vel preparar o envio." }, 500);
    const redirectTo = `https://www.cidadeexpress.com.br/convites?convite=${invite.id}`;
    const { data: existing, error: lookupError } = await admin.rpc(
      "ce_lookup_invitee",
      { p_email: invite.email },
    );
    if (lookupError)
      return reply(
        { error: "Convite salvo, mas o serviÃ§o de e-mail nÃ£o estÃ¡ pronto." },
        503,
      );
    const { data: pendingPasswordInvite } = await admin
      .from("access_invitations")
      .select("id")
      .eq("email", invite.email)
      .eq("password_setup_required", true)
      .is("password_setup_completed_at", null)
      .limit(1)
      .maybeSingle();
    const passwordSetupRequired = !existing || Boolean(pendingPasswordInvite);
    if (passwordSetupRequired) {
      const { error: setupFlagError } = await admin
        .from("access_invitations")
        .update({ password_setup_required: true })
        .eq("id", invite.id);
      if (setupFlagError)
        return reply({ error: "Convite salvo, mas a definiÃ§Ã£o inicial de senha nÃ£o foi preparada." }, 500);
    }
    const sent = existing
      ? await admin.auth.signInWithOtp({
          email: invite.email,
          options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
        })
      : await admin.auth.admin.inviteUserByEmail(invite.email, {
          data: { name: invite.full_name, user_type: "client" },
          redirectTo,
        });
    const { error: deliveryError } = await admin
      .from("access_invitations")
      .update({ delivery_status: sent.error ? "failed" : "sent" })
      .eq("id", invite.id);
    if (sent.error || deliveryError)
      return reply(
        {
          error:
            "Convite salvo, mas o e-mail nÃ£o foi confirmado como enviado. Revise SMTP e configuraÃ§Ã£o de autenticaÃ§Ã£o antes de reenviar.",
          inviteId,
        },
        503,
      );
    return reply({ ok: true, inviteId });
  } catch {
    return reply({ error: "NÃ£o foi possÃ­vel concluir a solicitaÃ§Ã£o." }, 400);
  }
});
