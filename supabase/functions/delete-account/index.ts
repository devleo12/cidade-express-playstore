// BEGIN EMBEDDED _shared/deletion-guard.ts
/** No storage or logging of credentials. Pure request validation for the destructive endpoint. */
function validateDeletionRequest(body: Record<string, unknown>) {
  if (body.confirmation !== "EXCLUIR MINHA CONTA") return false;
  if (
    typeof body.captchaToken !== "string" ||
    body.captchaToken.length < 10 ||
    body.captchaToken.length > 4096
  )
    return false;
  if (body.action === "verify")
    return (
      typeof body.password === "string" &&
      body.password.length > 0 &&
      body.password.length <= 1024
    );
  return (
    body.action === "delete" &&
    typeof body.proof === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      body.proof,
    )
  );
}
function acceptedCaptcha(
  result: { success?: boolean; hostname?: string; action?: string },
  allowed: string[],
) {
  return (
    result.success === true &&
    result.action === "reauth" &&
    !!result.hostname &&
    allowed.includes(result.hostname)
  );
}
// END EMBEDDED _shared/deletion-guard.ts
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.116.0";

const allowedOrigins = new Set([
  "https://www.cidadeexpress.com.br",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
]);
const headers = (req: Request) => {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": allowedOrigins.has(origin)
      ? origin
      : "https://www.cidadeexpress.com.br",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
};
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: headers(req) });

function publicStoragePath(url: string | null | undefined, bucket: string) {
  if (!url) return null;
  try {
    const marker = `/storage/v1/object/public/${bucket}/`;
    const index = new URL(url).pathname.indexOf(marker);
    return index >= 0
      ? decodeURIComponent(new URL(url).pathname.slice(index + marker.length))
      : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: headers(req) });
  if (req.method !== "POST")
    return json(req, { error: "MÃ©todo nÃ£o permitido" }, 405);

  try {
    if (Number(req.headers.get("content-length") || 0) > 16384)
      return json(req, { error: "SolicitaÃ§Ã£o muito grande" }, 413);
    const body = await req.json();
    if (!validateDeletionRequest(body))
      return json(req, { error: "ConfirmaÃ§Ã£o invÃ¡lida" }, 400);

    const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return json(req, { error: "NÃ£o autenticado" }, 401);

    const url = Deno.env.get("SUPABASE_URL")!;
    const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(url, secret, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const {
      data: { user },
      error: userError,
    } = await admin.auth.getUser(token);
    if (userError || !user) return json(req, { error: "SessÃ£o invÃ¡lida" }, 401);

    const { data: account, error: accountLookupError } = await admin
      .from("users")
      .select("user_type,avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    if (accountLookupError || !account)
      return json(req, { error: "NÃ£o foi possÃ­vel verificar a conta." }, 503);
    if (account?.user_type === "admin" || account?.user_type === "staff")
      return json(
        req,
        {
          error:
            "Contas administrativas devem ser desativadas pelo administrador principal.",
        },
        403,
      );

    const { data: staff, error: staffLookupError } = await admin
      .from("staff_members")
      .select("user_id")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle();
    if (staffLookupError)
      return json(
        req,
        { error: "NÃ£o foi possÃ­vel verificar o acesso da equipe." },
        503,
      );
    if (staff)
      return json(
        req,
        { error: "A equipe deve ser desativada pelo administrador principal." },
        403,
      );
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const actor = createClient(url, publicKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    if (body.action === "verify") {
      // Supabase Auth verifies the password and first CAPTCHA using the public key,
      // never a privileged login that could bypass the provider's bot protection.
      const verifier = createClient(url, publicKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const checked = await verifier.auth.signInWithPassword({
        email: user.email!,
        password: body.password,
        options: { captchaToken: body.captchaToken },
      });
      if (
        checked.error ||
        checked.data.user?.id !== user.id ||
        !checked.data.session
      ) {
        if (checked.data.session)
          await admin.auth.admin.signOut(
            checked.data.session.access_token,
            "local",
          );
        return json(
          req,
          { error: "Senha ou verificaÃ§Ã£o de seguranÃ§a invÃ¡lida." },
          403,
        );
      }
      const ephemeralLogout = await admin.auth.admin.signOut(
        checked.data.session.access_token,
        "local",
      );
      if (ephemeralLogout.error)
        return json(
          req,
          { error: "NÃ£o foi possÃ­vel concluir a verificaÃ§Ã£o." },
          503,
        );
      const { data: claims, error: claimsError } =
        await actor.auth.getClaims(token);
      if (claimsError || !claims?.claims?.session_id)
        return json(req, { error: "SessÃ£o invÃ¡lida" }, 401);
      const proof = await admin.rpc("ce_issue_deletion_proof", {
        p_user: user.id,
        p_session: claims.claims.session_id,
      });
      if (proof.error)
        return json(
          req,
          { error: "NÃ£o foi possÃ­vel confirmar sua identidade." },
          403,
        );
      return json(req, { ok: true, proof: proof.data, expiresIn: 120 });
    }
    // A second, fresh token is validated independently at the server. The first token
    // was already consumed by Auth and MUST NOT be reused with Siteverify.
    const captchaSecret = Deno.env.get("TURNSTILE_SECRET_KEY");
    if (!captchaSecret)
      return json(
        req,
        { error: "ExclusÃ£o temporariamente indisponÃ­vel. Contate o suporte." },
        503,
      );
    const captchaResponse = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          secret: captchaSecret,
          response: body.captchaToken,
        }),
      },
    );
    if (!captchaResponse.ok)
      return json(
        req,
        { error: "VerificaÃ§Ã£o de seguranÃ§a indisponÃ­vel." },
        503,
      );
    const captcha = await captchaResponse.json();
    const hosts = (
      Deno.env.get("TURNSTILE_ALLOWED_HOSTNAMES") || "www.cidadeexpress.com.br"
    )
      .split(",")
      .map((value) => value.trim());
    if (!acceptedCaptcha(captcha, hosts))
      return json(
        req,
        { error: "Conclua uma nova verificaÃ§Ã£o de seguranÃ§a." },
        403,
      );
    const consumed = await actor.rpc("ce_consume_deletion_proof", {
      p_proof: body.proof,
    });
    if (consumed.error || consumed.data !== true)
      return json(
        req,
        {
          error:
            "ConfirmaÃ§Ã£o de senha expirada ou jÃ¡ utilizada. Valide novamente.",
        },
        403,
      );
    // Inactivate delegated access before destroying the identity. Fail closed.
    const blocked = await admin
      .from("users")
      .update({ is_blocked: true })
      .eq("id", user.id);
    if (blocked.error)
      return json(req, { error: "NÃ£o foi possÃ­vel preparar a exclusÃ£o." }, 503);

    const [{ data: profile }, { data: companies }, { data: courier }] =
      await Promise.all([
        admin
          .from("profiles")
          .select("avatar_url")
          .eq("id", user.id)
          .maybeSingle(),
        admin
          .from("companies")
          .select("id,logo_url,banner_url")
          .eq("owner_id", user.id),
        admin
          .from("couriers")
          .select("foto_cnh,selfie")
          .eq("user_id", user.id)
          .maybeSingle(),
      ]);
    const companyIds = (companies || []).map((item) => item.id);
    const { data: products } = companyIds.length
      ? await admin
          .from("products")
          .select("image_url")
          .in("company_id", companyIds)
      : { data: [] as Array<{ image_url: string | null }> };

    const avatarObjects = await admin.storage
      .from("avatars")
      .list(user.id, { limit: 100 });
    const avatarPaths = (avatarObjects.data || []).map(
      (item) => `${user.id}/${item.name}`,
    );
    if (avatarPaths.length)
      await admin.storage.from("avatars").remove(avatarPaths);

    const imageUrls = [
      courier?.foto_cnh,
      courier?.selfie,
      ...(companies || []).flatMap((item) => [item.logo_url, item.banner_url]),
      ...(products || []).map((item) => item.image_url),
    ];
    const imagePaths = imageUrls
      .map((value) => publicStoragePath(value, "images"))
      .filter((value): value is string => Boolean(value));
    if (imagePaths.length)
      await admin.storage.from("images").remove([...new Set(imagePaths)]);

    // Primeiro revoga todas as sessÃµes e encerra a identidade. Assim, mesmo
    // que uma anonimizaÃ§Ã£o posterior precise de intervenÃ§Ã£o, a conta jÃ¡ nÃ£o
    // consegue voltar a acessar o sistema.
    const { error: revokeError } = await admin.auth.admin.signOut(
      token,
      "global",
    );
    if (revokeError) throw new Error("Falha ao encerrar sessÃµes");
    const { error: deleteError } = await admin.auth.admin.deleteUser(
      user.id,
      true,
    );
    if (deleteError) throw deleteError;

    const deletedEmail = `deleted-${user.id}@deleted.invalid`;
    const delegatedCleanup = await Promise.all([
      admin
        .from("company_team_members")
        .update({
          is_active: false,
          full_name: "Conta excluÃ­da",
          email: deletedEmail,
        })
        .eq("user_id", user.id),
      admin
        .from("access_invitations")
        .update({ revoked_at: new Date().toISOString() })
        .eq("created_by", user.id)
        .is("accepted_at", null),
      admin
        .from("access_invitations")
        .update({
          full_name: "Conta excluÃ­da",
          email: deletedEmail,
          revoked_at: new Date().toISOString(),
        })
        .eq("email", user.email!.toLowerCase()),
      admin
        .from("merchant_prospects")
        .update({ owner_email: deletedEmail })
        .eq("owner_email", user.email!.toLowerCase()),
    ]);
    if (delegatedCleanup.some((result) => result.error))
      throw new Error("Falha ao anonimizar vÃ­nculos");

    if (companyIds.length) {
      await admin
        .from("products")
        .update({ is_available: false })
        .in("company_id", companyIds);
      const { error } = await admin
        .from("companies")
        .update({
          name: "Empresa removida",
          legal_name: null,
          cnpj: null,
          phone: null,
          email: null,
          address: null,
          cep: null,
          logo_url: null,
          banner_url: null,
          status: "bloqueado",
          is_open: false,
        })
        .eq("owner_id", user.id);
      if (error) throw error;
    }
    if (courier) {
      const { error } = await admin
        .from("couriers")
        .update({
          nome: "Entregador removido",
          telefone: null,
          cpf: null,
          cnh_number: null,
          foto_cnh: null,
          selfie: null,
          placa: null,
          bank_agency: null,
          bank_account: null,
          pix_key: null,
          status: "bloqueado",
          is_online: false,
          availability_status: "offline",
          latitude: null,
          longitude: null,
        })
        .eq("user_id", user.id);
      if (error) throw error;
    }

    const { error: profileError } = await admin
      .from("profiles")
      .update({
        first_name: null,
        last_name: null,
        email: null,
        phone: null,
        cpf: null,
        postal_code: null,
        address: null,
        address_number: null,
        address_complement: null,
        neighborhood: null,
        city: null,
        state: null,
        avatar_url: null,
        biometric_provider_id: null,
      })
      .eq("id", user.id);
    if (profileError) throw profileError;
    const { error: accountError } = await admin
      .from("users")
      .update({
        name: "Conta excluÃ­da",
        email: deletedEmail,
        phone: null,
        cpf: null,
        address: null,
        city: null,
        state: null,
        avatar_url: null,
        asaas_customer_id: null,
      })
      .eq("id", user.id);
    if (accountError) throw accountError;

    return json(req, { ok: true });
  } catch (error) {
    return json(
      req,
      {
        error:
          "NÃ£o foi possÃ­vel concluir a exclusÃ£o. Contate o suporte para verificar o andamento.",
      },
      400,
    );
  }
});
