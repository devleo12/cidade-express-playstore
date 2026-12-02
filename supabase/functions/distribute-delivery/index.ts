import {
  createClient,
  type SupabaseClient,
} from "https://esm.sh/@supabase/supabase-js@2.116.0";
// CORS local de proposito: o deploy isolado pelo Dashboard do Supabase envia apenas
// esta funcao e nao inclui ../_shared. Manter este helper no proprio index.ts evita
// falha de bundle sem abrir CORS indiscriminadamente em producao.
const PRODUCTION_ORIGINS = ["https://www.cidadeexpress.com.br"];
const BASE_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, asaas-access-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
  Vary: "Origin",
};
function normalizeOrigin(value: string): string {
  return value
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/\/$/, "");
}
function corsHeadersFor(req: Request): Record<string, string> {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);
  const allowed = [...new Set([...PRODUCTION_ORIGINS, ...configured])];
  const origin = normalizeOrigin(req.headers.get("origin") ?? "");
  return {
    ...BASE_CORS_HEADERS,
    ...(allowed.includes(origin)
      ? { "Access-Control-Allow-Origin": origin }
      : {}),
  };
}
function preflight(req: Request): Response {
  const headers = corsHeadersFor(req);
  const permitted =
    !req.headers.get("origin") ||
    Boolean(headers["Access-Control-Allow-Origin"]);
  return new Response(null, { status: permitted ? 204 : 403, headers });
}
function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), "Content-Type": "application/json" },
  });
}

type UserRole = "client" | "company" | "courier" | "admin";
class AuthError extends Error {
  constructor(
    message: string,
    public status = 401,
  ) {
    super(message);
  }
}
function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new AuthError("Supabase nao configurado", 500);
  return createClient(url, key, { auth: { persistSession: false } });
}
async function requireUser(req: Request) {
  const token = (req.headers.get("Authorization") ?? "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  if (!token) throw new AuthError("Nao autenticado", 401);
  const supabase = serviceClient();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user)
    throw new AuthError("Token invalido ou expirado", 401);
  const { data: profile } = await supabase
    .from("users")
    .select("user_type,is_blocked")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profile?.is_blocked) throw new AuthError("Conta indisponível", 403);
  return {
    userId: data.user.id,
    role: (profile?.user_type as UserRole) ?? "client",
    supabase,
  };
}

const STAGES = [
  { radiusKm: 3, limit: 3, waitSeconds: 45 },
  { radiusKm: 7, limit: 6, waitSeconds: 60 },
  { radiusKm: 15, limit: 12, waitSeconds: 90 },
] as const;

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const rad = (n: number) => (n * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  try {
    const { userId, role, supabase } = await requireUser(req);
    const { orderId } = await req.json();
    if (!orderId)
      return jsonResponse(req, { error: "orderId e obrigatorio" }, 400);
    const { data: order } = await supabase
      .from("orders")
      .select(
        "id,company_id,status,fulfillment_type,delivery_fee,company:companies(name,owner_id,address,latitude,longitude,city_id)",
      )
      .eq("id", orderId)
      .maybeSingle();
    if (!order)
      return jsonResponse(req, { error: "Pedido nao encontrado" }, 404);
    const company = Array.isArray(order.company)
      ? order.company[0]
      : order.company;
    if (role !== "admin") {
      const actor = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        {
          global: {
            headers: { Authorization: req.headers.get("Authorization") || "" },
          },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      );
      const allowed = await actor.rpc("ce_store_can", {
        p_company: order.company_id,
        p_permission: "orders.manage",
      });
      if (allowed.error || allowed.data !== true)
        return jsonResponse(req, { error: "Acesso negado" }, 403);
    }
    if (order.fulfillment_type === "service")
      return jsonResponse(
        req,
        { error: "Servicos nao utilizam entregador" },
        400,
      );
    if (order.status !== "waiting_courier")
      return jsonResponse(req, {
        message: "Pedido fora da fila",
        status: order.status,
      });

    const { count } = await supabase
      .from("dispatch_attempts")
      .select("id", { count: "exact", head: true })
      .eq("order_id", order.id);
    const attempt = Math.min(count ?? 0, STAGES.length - 1);
    const stage = STAGES[attempt];
    const { data: couriers, error } = await supabase
      .from("couriers")
      .select(
        "id,user_id,approval_status,availability_status,latitude,longitude,rating,punctuality_score,vehicle_type,user:users(name,city_id)",
      )
      .eq("approval_status", "aprovado")
      .eq("availability_status", "online");
    if (error) throw error;

    const pickupValid =
      Number.isFinite(Number(company?.latitude)) &&
      Number.isFinite(Number(company?.longitude));
    const candidates = (couriers ?? [])
      .map((courier) => {
        const located =
          pickupValid &&
          Number.isFinite(Number(courier.latitude)) &&
          Number.isFinite(Number(courier.longitude));
        const distance = located
          ? distanceKm(
              Number(company?.latitude),
              Number(company?.longitude),
              Number(courier.latitude),
              Number(courier.longitude),
            )
          : null;
        const user = Array.isArray(courier.user)
          ? courier.user[0]
          : courier.user;
        const sameCity =
          !company?.city_id ||
          !user?.city_id ||
          company.city_id === user.city_id;
        const score =
          (distance == null ? -25 : Math.max(0, 60 - distance * 6)) +
          Math.min(25, Number(courier.rating ?? 0) * 5) +
          Math.min(20, Number(courier.punctuality_score ?? 100) * 0.2);
        return { ...courier, user, distance, sameCity, score };
      })
      .filter(
        (c) =>
          c.sameCity && (c.distance == null || c.distance <= stage.radiusKm),
      )
      .sort((a, b) => b.score - a.score)
      .slice(0, stage.limit);

    const expiresAt = new Date(
      Date.now() + stage.waitSeconds * 1000,
    ).toISOString();
    const { error: attemptError } = await supabase
      .from("dispatch_attempts")
      .insert({
        order_id: order.id,
        attempt_number: attempt,
        radius_km: stage.radiusKm,
        candidate_ids: candidates.map((c) => c.id),
        expires_at: expiresAt,
      });
    if (attemptError?.code === "23505")
      return jsonResponse(req, { message: "Etapa ja distribuida", attempt });
    if (attemptError) throw attemptError;
    if (!candidates.length)
      return jsonResponse(req, {
        nearbyCouriers: 0,
        attempt,
        nextRetryAfter: expiresAt,
      });

    await supabase
      .from("notifications")
      .insert(
        candidates.map((c) => ({
          user_id: c.user_id,
          title: "Nova entrega disponivel",
          message: `Entrega de ${company?.name ?? "loja"} - R$ ${Number(order.delivery_fee ?? 0).toFixed(2)}`,
          type: "new_delivery",
          data: {
            orderId: order.id,
            attempt,
            expiresAt,
            distanceKm:
              c.distance == null ? null : Number(c.distance.toFixed(2)),
          },
        })),
      );
    return jsonResponse(req, {
      success: true,
      attempt,
      radiusKm: stage.radiusKm,
      nextRetryAfter: expiresAt,
      couriers: candidates.map((c) => ({
        id: c.id,
        score: c.score,
        distanceKm: c.distance,
      })),
    });
  } catch (error) {
    return jsonResponse(
      req,
      { error: error instanceof Error ? error.message : "Erro interno" },
      error instanceof AuthError ? error.status : 500,
    );
  }
});
