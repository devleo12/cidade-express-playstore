import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.116.0";
import {
  evolutionConfig,
  evolutionRequest,
  safeFileName,
} from "../_shared/evolution.ts";
import { timingSafeEqual } from "../_shared/auth.ts";

type Json = Record<string, unknown>;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

interface AutomationSettings {
  outside_hours_enabled: boolean;
  outside_hours_message: string;
  business_timezone: string;
  business_hours: Record<string, { enabled?: boolean; start?: string; end?: string; lunch_enabled?: boolean; lunch_start?: string; lunch_end?: string }>;
  lunch_enabled?: boolean;
  lunch_message?: string;
  document_trigger_enabled?: boolean;
  ai_enabled?: boolean;
  ai_scheduling_enabled?: boolean;
}

function servicePeriod(settings: AutomationSettings, instant: Date): "open" | "lunch" | "outside" {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: settings.business_timezone || "America/Sao_Paulo",
      weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(instant);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo",
      weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(instant);
  }
  const value = (type: string) => parts.find((part) => part.type === type)?.value || "";
  const day = ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as Record<string, number>)[value("weekday")];
  const schedule = settings.business_hours?.[String(day)];
  if (!schedule?.enabled) return "outside";
  const minutes = Number(value("hour")) * 60 + Number(value("minute"));
  const toMinutes = (time = "00:00") => {
    const [hour, minute] = time.split(":").map(Number);
    return hour * 60 + minute;
  };
  const start = toMinutes(schedule.start);
  const end = toMinutes(schedule.end);
  const outside = start <= end ? minutes < start || minutes >= end : minutes >= end && minutes < start;
  if (outside) return "outside";
  const lunchStart = toMinutes(String(schedule.lunch_start || "12:00"));
  const lunchEnd = toMinutes(String(schedule.lunch_end || "13:00"));
  if (settings.lunch_enabled && schedule.lunch_enabled !== false && minutes >= lunchStart && minutes < lunchEnd) return "lunch";
  return "open";
}

async function sendOutsideHoursReply(
  admin: SupabaseClient,
  settings: AutomationSettings,
  instanceId: string,
  instanceName: string,
  conversationId: string,
  remoteJid: string,
  inboundId: string,
  timestamp: string,
) {
  const period = servicePeriod(settings, new Date(timestamp));
  if (period === "open" || (period === "outside" && !settings.outside_hours_enabled) || (period === "lunch" && !settings.lunch_enabled)) return;
  if (Math.abs(Date.now() - new Date(timestamp).getTime()) > 5 * 60 * 1000) return;
  const { data: claimed } = await admin.rpc("ce_whatsapp_claim_auto_reply", { p_conversation: conversationId });
  if (!claimed) return;
  const phone = remoteJid.split("@")[0].split(":")[0];
  const automaticMessage = period === "lunch" ? String(settings.lunch_message || settings.outside_hours_message) : settings.outside_hours_message;
  const result = await evolutionRequest<Json>(`/message/sendText/${encodeURIComponent(instanceName)}`, {
    method: "POST",
    body: JSON.stringify({ number: phone, text: automaticMessage, linkPreview: false }),
  });
  const key = result.key as Json | undefined;
  const evolutionId = String(key?.id || result.messageId || `auto:${inboundId}`);
  const sentAt = new Date().toISOString();
  await admin.from("whatsapp_messages").upsert({
    instance_id: instanceId,
    conversation_id: conversationId,
    evolution_message_id: evolutionId,
    remote_jid: remoteJid,
    direction: "outbound",
    message_type: "text",
    body: automaticMessage,
    delivery_status: "sent",
    sent_by_name: "Resposta automática",
    message_timestamp: sentAt,
    metadata: { automation: period === "lunch" ? "lunch-hours" : "outside-hours", reply_to: inboundId },
  }, { onConflict: "instance_id,evolution_message_id" });
  await admin.from("whatsapp_conversations").update({
    last_message_preview: automaticMessage.slice(0, 240),
    last_message_at: sentAt,
  }).eq("id", conversationId);
}

function canonicalRemoteJid(data: Json) {
  const key = (data.key || {}) as Json;
  const candidates = [key.remoteJidAlt, data.remoteJidAlt, data.senderPn, key.participantAlt, data.participantPn, key.remoteJid, data.remoteJid, data.id]
    .map((value) => String(value || "").trim()).filter(Boolean);
  const phoneJid = candidates.find((jid) => /^(?:\d{8,20})(?:@s\.whatsapp\.net|@c\.us)$/.test(jid));
  if (phoneJid) return { canonical: phoneJid.replace(/@c\.us$/, "@s.whatsapp.net"), alias: candidates.find((jid) => jid.endsWith("@lid")) || null };
  const first = candidates[0] || "";
  if (!first || first.endsWith("@lid")) return null;
  return { canonical: first, alias: null };
}

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function eventName(value: unknown) {
  return String(value || "").replace(/[.-]/g, "_").toUpperCase();
}

function messageContent(data: Json): Json {
  let content = (data.message || {}) as Json;
  // Baileys / Evolution may wrap content in more than one envelope.
  for (let i = 0; i < 6; i++) {
    const wrapperName = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage", "editedMessage"].find((name) => {
      const wrapper = content[name] as Json | undefined;
      return wrapper && typeof wrapper.message === "object" && wrapper.message !== null;
    });
    if (!wrapperName) break;
    content = ((content[wrapperName] as Json).message || {}) as Json;
  }
  return content;
}

function parseMessage(data: Json) {
  const content = messageContent(data);
  const extended = content.extendedTextMessage as Json | undefined;
  const image = content.imageMessage as Json | undefined;
  const audio = content.audioMessage as Json | undefined;
  const video = content.videoMessage as Json | undefined;
  const document = content.documentMessage as Json | undefined;
  const sticker = content.stickerMessage as Json | undefined;
  const contact = (content.contactMessage || content.contactsArrayMessage) as Json | undefined;
  const location = (content.locationMessage || content.liveLocationMessage) as Json | undefined;
  const interactive = (content.buttonsResponseMessage || content.listResponseMessage || content.templateButtonReplyMessage || content.interactiveResponseMessage) as Json | undefined;
  const reaction = content.reactionMessage as Json | undefined;
  const poll = (content.pollCreationMessage || content.pollCreationMessageV2 || content.pollCreationMessageV3) as Json | undefined;
  const protocol = content.protocolMessage as Json | undefined;
  if (typeof content.conversation === "string") return { type: "text", body: content.conversation };
  if (extended) return { type: "text", body: String(extended.text || "") };
  if (image) return { type: "image", caption: String(image.caption || ""), media: image };
  if (audio) return { type: "audio", media: audio };
  if (video) return { type: "video", caption: String(video.caption || ""), media: video };
  if (document) return { type: "document", caption: String(document.caption || ""), media: document };
  if (sticker) return { type: "sticker", media: sticker };
  if (contact) return { type: "contact", body: String(contact.displayName || contact.vcard || "Contato compartilhado") };
  if (location) return { type: "location", body: [location.name, location.address].filter(Boolean).join(" · ") || "Localização compartilhada" };
  if (interactive) {
    const interactiveBody = interactive.body as Json | undefined;
    return { type: "text", body: String(interactive.selectedDisplayText || interactive.title || interactiveBody?.text || interactive.selectedButtonId || "Resposta interativa") };
  }
  if (reaction) return { type: "text", body: String(reaction.text || "Reação removida") };
  if (poll) return { type: "text", body: `Enquete: ${String(poll.name || "sem título")}` };
  if (protocol) return { type: "unknown", body: "Evento de controle do WhatsApp (sem conteúdo exibível)" };
  const kinds = Object.keys(content).filter((key) => key.endsWith("Message"));
  return { type: "unknown", body: "Formato de mensagem ainda não compatível", unsupported_kind: kinds[0] || "unknown" };
}

function bytesFromBase64(value: string) {
  const source = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  const binary = atob(source);
  if (binary.length > MAX_MEDIA_BYTES) throw new Error("media-too-large");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

async function sendTriggeredDocument(admin: SupabaseClient, settings: AutomationSettings, instanceId: string, instanceName: string, conversationId: string, remoteJid: string, inboundText: string) {
  if (!settings.document_trigger_enabled || !inboundText.trim()) return;
  const normalized = inboundText.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const { data: documents } = await admin.from("whatsapp_documents").select("*").eq("active", true);
  const document = (documents || []).find((item) => (item.trigger_keywords || []).some((keyword: string) => normalized.includes(String(keyword).toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, ""))));
  if (!document) return;
  const downloaded = await admin.storage.from("whatsapp-documents").download(document.storage_path);
  if (downloaded.error) throw downloaded.error;
  const media = `data:application/pdf;base64,${toBase64(new Uint8Array(await downloaded.data.arrayBuffer()))}`;
  const result = await evolutionRequest<Json>(`/message/sendMedia/${encodeURIComponent(instanceName)}`, { method: "POST", body: JSON.stringify({ number: remoteJid.split("@")[0], mediatype: "document", mimetype: "application/pdf", caption: document.description || document.name, media, fileName: document.file_name }) });
  const key = result.key as Json | undefined;
  await admin.from("whatsapp_messages").insert({ instance_id: instanceId, conversation_id: conversationId, evolution_message_id: String(key?.id || result.messageId || `document:${crypto.randomUUID()}`), remote_jid: remoteJid, direction: "outbound", message_type: "document", caption: document.description || document.name, mime_type: "application/pdf", file_name: document.file_name, delivery_status: "sent", sent_by_name: "Automação de documentos", message_timestamp: new Date().toISOString(), metadata: { automation: "document-trigger", document_id: document.id } });
}

function extension(mime: string) {
  return ({
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
    "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/webm": "webm",
    "video/mp4": "mp4", "application/pdf": "pdf", "text/plain": "txt",
  } as Record<string, string>)[mime] || "bin";
}

async function upsertConversation(
  admin: SupabaseClient,
  instanceId: string,
  remoteJid: string,
  displayName: string,
  inbound = false,
) {
  const phone = remoteJid.split("@")[0].split(":")[0].replace(/\D/g, "");
  let contactId: string | null = null;
  const safeName = /^(você|voce|you|me|eu)$/i.test(displayName.trim()) ? "" : displayName.trim();
  if (phone.length >= 8 && phone.length <= 20) {
    const { data: found } = await admin.from("whatsapp_contacts")
      .select("id,push_name,display_name,remote_jid")
      .eq("instance_id", instanceId).eq("phone_number", phone).maybeSingle();
    if (found) {
      contactId = found.id;
      if (safeName && !found.push_name) await admin.from("whatsapp_contacts").update({ push_name: safeName }).eq("id", found.id);
    } else {
      const { data: contact } = await admin.from("whatsapp_contacts").upsert({
        instance_id: instanceId, remote_jid: remoteJid, phone_number: phone,
        ...(safeName ? { push_name: safeName } : {}),
      }, { onConflict: "instance_id,remote_jid" }).select("id").single();
      contactId = contact?.id || null;
    }
  }
  const existing = await admin.from("whatsapp_conversations")
    .select("id,unread_count,display_name,crm_status")
    .eq("instance_id", instanceId).eq("remote_jid", remoteJid).maybeSingle();
  const { data: conversation, error } = await admin.from("whatsapp_conversations").upsert({
    instance_id: instanceId,
    remote_jid: remoteJid,
    contact_id: contactId,
    display_name: (existing.data?.display_name && !/^(você|voce|you|me|eu)$/i.test(existing.data.display_name.trim()) ? existing.data.display_name : null) || (inbound ? safeName : "") || phone || remoteJid,
    unread_count: (existing.data?.unread_count || 0) + (inbound ? 1 : 0),
    ...(inbound && existing.data?.crm_status === "closed" ? {
      crm_status: "open",
      crm_stage: "in_progress",
      kanban_visible: false,
      closed_at: null,
      closed_by: null,
    } : {}),
  }, { onConflict: "instance_id,remote_jid" }).select("id,contact_id").single();
  if (error || !conversation) throw new Error("conversation-upsert-failed");
  return conversation;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Método não permitido" }, 405);
  try {
    if (Number(req.headers.get("content-length") || 0) > 25 * 1024 * 1024) {
      return reply({ error: "Payload muito grande" }, 413);
    }
    const config = evolutionConfig();
    const url = new URL(req.url);
    const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const supplied = bearer || url.searchParams.get("token") || req.headers.get("x-webhook-secret") || "";
    if (!timingSafeEqual(supplied, config.webhookSecret)) return reply({ error: "Não autorizado" }, 401);

    const payload = await req.json() as Json;
    if (String(payload.instance || "") !== config.instanceName) return reply({ error: "Instância desconhecida" }, 403);
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data: instance } = await admin.from("whatsapp_instances")
      .select("id,status,outside_hours_enabled,outside_hours_message,business_timezone,business_hours,lunch_enabled,lunch_message,document_trigger_enabled,ai_enabled,ai_scheduling_enabled")
      .eq("instance_name", config.instanceName).maybeSingle();
    if (!instance) return reply({ error: "Instância não provisionada" }, 409);

    const event = eventName(payload.event);
    const raw = payload.data;
    const records = Array.isArray(raw) ? raw as Json[] : [raw as Json];

    if (event === "CONNECTION_UPDATE") {
      const data = records[0] || {};
      const state = String(data.state || data.statusReason || "unknown");
      const safeState = ["open", "connecting", "close", "disconnected"].includes(state) ? state : "unknown";
      const ownerJid = String(data.wuid || data.ownerJid || "");
      await admin.from("whatsapp_instances").update({
        status: safeState,
        phone_number: ownerJid ? ownerJid.split("@")[0].split(":")[0] : null,
        connected_at: safeState === "open" ? new Date().toISOString() : null,
        last_event_at: new Date().toISOString(),
      }).eq("id", instance.id);
      return reply({ ok: true });
    }

    if (event.startsWith("CONTACTS_")) {
      for (const data of records) {
        const resolved = canonicalRemoteJid(data);
        const remoteJid = resolved?.canonical || "";
        if (!remoteJid || remoteJid.includes("@g.us") || remoteJid.includes("@broadcast")) continue;
        await upsertConversation(admin, instance.id, remoteJid, String(data.pushName || data.name || ""));
      }
      return reply({ ok: true });
    }

    if (event.startsWith("CHATS_")) {
      if (event !== "CHATS_DELETE") {
        for (const data of records) {
          const resolved = canonicalRemoteJid(data);
          const remoteJid = resolved?.canonical || "";
          if (!remoteJid || remoteJid.includes("@g.us") || remoteJid.includes("@broadcast")) continue;
          await upsertConversation(admin, instance.id, remoteJid, String(data.name || data.pushName || ""));
        }
      }
      return reply({ ok: true });
    }

    if (["MESSAGES_UPDATE", "MESSAGES_DELETE"].includes(event)) {
      for (const data of records) {
        const key = (data.key || {}) as Json;
        const id = String(key.id || data.id || "");
        if (!id) continue;
        const statusValue = event === "MESSAGES_DELETE" ? "deleted" : String(data.status || "sent").toLowerCase();
        const statusMap: Record<string, string> = {
          pending: "queued", server_ack: "sent", delivery_ack: "delivered", read: "read", played: "read",
          sent: "sent", delivered: "delivered", failed: "failed", deleted: "deleted",
        };
        await admin.from("whatsapp_messages").update({ delivery_status: statusMap[statusValue] || "sent" })
          .eq("instance_id", instance.id).eq("evolution_message_id", id);
      }
      return reply({ ok: true });
    }

    if (["MESSAGES_SET", "MESSAGES_UPSERT", "SEND_MESSAGE"].includes(event)) {
      for (const data of records) {
        const key = (data.key || {}) as Json;
        const resolved = canonicalRemoteJid(data);
        const remoteJid = resolved?.canonical || "";
        if (!remoteJid || remoteJid.includes("@g.us") || remoteJid.includes("@broadcast")) continue;
        if (resolved?.alias) await admin.from("whatsapp_jid_aliases").upsert({
          instance_id: instance.id, alias_jid: resolved.alias, canonical_jid: remoteJid,
          phone_number: remoteJid.split("@")[0],
        }, { onConflict: "instance_id,alias_jid" });
        const id = String(key.id || data.id || "");
        if (!id) continue;
        const direction = key.fromMe === true ? "outbound" : "inbound";
        // Historical sync events must not reopen a finished attendance or add unread items.
        const isNewInbound = event === "MESSAGES_UPSERT" && direction === "inbound";
        const parsed = parseMessage(data);
        const displayName = direction === "inbound" ? String(data.pushName || data.senderName || "") : "";
        const conversation = await upsertConversation(admin, instance.id, remoteJid, displayName, isNewInbound);
        const numericTimestamp = Number(data.messageTimestamp || data.timestamp || 0);
        const timestamp = numericTimestamp > 0
          ? new Date(numericTimestamp * (numericTimestamp > 10_000_000_000 ? 1 : 1000)).toISOString()
          : new Date().toISOString();
        const media = parsed.media as Json | undefined;
        const mimeType = media ? String(media.mimetype || "application/octet-stream").split(";")[0] : null;
        const fileName = media
          ? safeFileName(media.fileName, `${id}.${extension(mimeType || "")}`)
          : null;
        const preview = parsed.type === "text" ? String(parsed.body || "") : `[${parsed.type}] ${parsed.caption || ""}`;
        const { data: stored, error } = await admin.from("whatsapp_messages").upsert({
          instance_id: instance.id,
          conversation_id: conversation.id,
          evolution_message_id: id,
          remote_jid: remoteJid,
          direction,
          message_type: parsed.type,
          body: parsed.body || null,
          caption: parsed.caption || null,
          mime_type: mimeType,
          file_name: fileName,
          delivery_status: "sent",
          quoted_message_id: String((((media || {}) as Json).contextInfo as Json | undefined)?.stanzaId || "") || null,
          message_timestamp: timestamp,
          metadata: { source: "evolution-webhook", ...(parsed.unsupported_kind ? { unsupported_kind: parsed.unsupported_kind } : {}) },
        }, { onConflict: "instance_id,evolution_message_id" }).select("id,media_path").single();
        if (error || !stored) throw new Error("message-upsert-failed");

        let mediaPath = stored.media_path as string | null;
        if (media && !mediaPath) {
          try {
            const fetched = await evolutionRequest<Json>(
              `/chat/getBase64FromMediaMessage/${encodeURIComponent(config.instanceName)}`,
              { method: "POST", body: JSON.stringify({ message: data, convertToMp4: false }) },
            );
            const base64 = String(fetched.base64 || fetched.data || "");
            if (base64) {
              const bytes = bytesFromBase64(base64);
              mediaPath = `${instance.id}/${conversation.id}/${safeFileName(id, "message")}/${fileName}`;
              const uploaded = await admin.storage.from("whatsapp-media").upload(mediaPath, bytes, {
                contentType: mimeType || "application/octet-stream",
                upsert: false,
              });
              if (!uploaded.error) {
                await admin.from("whatsapp_messages").update({ media_path: mediaPath }).eq("id", stored.id);
              }
            }
          } catch (mediaError) {
            console.error("whatsapp media retrieval failed", id, mediaError instanceof Error ? mediaError.message : "unknown");
          }
        }
        await admin.from("whatsapp_conversations").update({
          last_message_preview: preview.slice(0, 240),
          last_message_at: timestamp,
          ...(direction === "inbound" ? { last_customer_message_at: timestamp, unanswered_handled_at: null } : { last_staff_reply_at: timestamp }),
        }).eq("id", conversation.id);
        if (event === "MESSAGES_UPSERT" && direction === "inbound") {
          try {
            await sendOutsideHoursReply(
              admin,
              instance as unknown as AutomationSettings,
              instance.id,
              config.instanceName,
              conversation.id,
              remoteJid,
              id,
              timestamp,
            );
          } catch (automationError) {
            console.error("outside-hours reply failed", automationError instanceof Error ? automationError.message : "unknown");
          }
          try {
            if (parsed.type === "text") await sendTriggeredDocument(admin, instance as unknown as AutomationSettings, instance.id, config.instanceName, conversation.id, remoteJid, String(parsed.body || ""));
          } catch (documentError) {
            console.error("document trigger failed", documentError instanceof Error ? documentError.message : "unknown");
          }
          const normalizedText = String(parsed.body || "").toLocaleLowerCase("pt-BR");
          if (parsed.type === "text" && instance.ai_enabled && instance.ai_scheduling_enabled && /\b(agendar|agendamento|marcar|hor[aá]rio|retorno)\b/i.test(normalizedText)) {
            await admin.from("whatsapp_automation_jobs").insert({
              instance_id: instance.id, conversation_id: conversation.id, job_type: "ai_scheduling",
              payload: { source_message_id: id },
            });
          }
        }
      }
      await admin.from("whatsapp_instances").update({ last_event_at: new Date().toISOString() }).eq("id", instance.id);
    }
    return reply({ ok: true });
  } catch (error) {
    console.error("evolution webhook failed", error instanceof Error ? error.message : "unknown");
    return reply({ error: "Falha ao processar webhook" }, 500);
  }
});
