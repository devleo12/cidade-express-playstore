const DEFAULT_TIMEOUT_MS = 15_000;

export class EvolutionError extends Error {
  constructor(
    message: string,
    public status = 502,
    public detail?: unknown,
  ) {
    super(message);
    this.name = "EvolutionError";
  }
}

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new EvolutionError(`${name} não configurado`, 503);
  return value;
}

export function evolutionConfig() {
  return {
    baseUrl: required("EVOLUTION_API_URL").replace(/\/$/, ""),
    apiKey: required("EVOLUTION_API_KEY"),
    instanceName: Deno.env.get("EVOLUTION_INSTANCE_NAME")?.trim() ||
      "cidade-express",
    webhookSecret: required("EVOLUTION_WEBHOOK_SECRET"),
  };
}

export async function evolutionRequest<T = Record<string, unknown>>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const config = evolutionConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(
    new DOMException(`Evolution API excedeu ${DEFAULT_TIMEOUT_MS / 1000}s.`, 'TimeoutError'),
  ), DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetch(`${config.baseUrl}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        apikey: config.apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(init.headers || {}),
      },
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text.slice(0, 500);
    }
    if (!response.ok) {
      const detailText = JSON.stringify(body ?? "").toLowerCase();
      let friendlyMessage = "O WhatsApp recusou o envio. Confirme se a conexão está ativa e tente novamente.";
      if (response.status === 503) {
        friendlyMessage = "O serviço do WhatsApp está temporariamente indisponível. Tente novamente em instantes.";
      } else if (/instance|connection|not connected|disconnected|logged out/.test(detailText)) {
        friendlyMessage = "O WhatsApp está desconectado. Reconecte a instância e tente novamente.";
      } else if (/media|file|document|mimetype|url|download/.test(detailText)) {
        friendlyMessage = "O PDF não pôde ser lido pelo WhatsApp. Gere o arquivo novamente ou tente outro PDF.";
      } else if (/number|jid|recipient|phone/.test(detailText)) {
        friendlyMessage = "O número desta conversa não foi aceito pelo WhatsApp.";
      }
      throw new EvolutionError(
        friendlyMessage,
        response.status === 429 ? 429 : 502,
        body,
      );
    }
    return body as T;
  } catch (error) {
    if (error instanceof EvolutionError) throw error;
    if (["AbortError", "TimeoutError"].includes((error as Error).name)) {
      throw new EvolutionError("Tempo limite da Evolution API excedido.", 504);
    }
    throw new EvolutionError("Não foi possível alcançar a Evolution API.", 502);
  } finally {
    clearTimeout(timer);
  }
}

export const evolutionEvents = [
  "QRCODE_UPDATED",
  "MESSAGES_SET",
  "MESSAGES_UPSERT",
  "MESSAGES_UPDATE",
  "MESSAGES_DELETE",
  "SEND_MESSAGE",
  "CONTACTS_SET",
  "CONTACTS_UPSERT",
  "CONTACTS_UPDATE",
  "CHATS_SET",
  "CHATS_UPSERT",
  "CHATS_UPDATE",
  "CHATS_DELETE",
  "CONNECTION_UPDATE",
] as const;

export function normalizePhone(value: unknown): string {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) {
    throw new EvolutionError(
      "Informe o telefone com DDI e DDD (apenas números).",
      400,
    );
  }
  return digits;
}

export function safeFileName(value: unknown, fallback: string): string {
  const cleaned = String(value || fallback)
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 120);
  return cleaned || fallback;
}
