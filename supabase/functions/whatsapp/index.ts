import { createClient } from "https://esm.sh/@supabase/supabase-js@2.116.0";
import { corsHeadersFor, preflight } from "../_shared/cors.ts";
import {
  EvolutionError,
  evolutionConfig,
  evolutionEvents,
  evolutionRequest,
  normalizePhone,
  safeFileName,
} from "../_shared/evolution.ts";

type Json = Record<string, unknown>;

const CRM_STAGES = new Set(["new", "in_progress", "waiting_customer", "follow_up", "won", "closed"]);
const PROSPECT_STATUSES = new Set([
  "pending", "contacted", "no_whatsapp", "no_number", "no_answer", "responded",
  "interested", "not_interested", "follow_up", "converted",
]);
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const MAX_MEDIA_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "audio/ogg", "audio/mpeg", "audio/mp4", "audio/webm",
  "video/mp4", "application/pdf", "text/plain", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

function response(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeadersFor(req),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function decodeBase64(value: string): Uint8Array {
  const source = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
  const binary = atob(source);
  if (binary.length > MAX_MEDIA_BYTES) {
    throw new EvolutionError("Arquivo maior que 15 MB.", 413);
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function evolutionMessageId(result: Json, fallback: string) {
  const key = result.key as Json | undefined;
  return String(key?.id || result.messageId || fallback);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight(req);
  if (req.method !== "POST") return response(req, { error: "Método não permitido" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const publicKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const authorization = req.headers.get("authorization") || "";
    const actor = createClient(url, publicKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await actor.auth.getUser();
    if (authError || !authData.user) {
      return response(req, { error: "Entre novamente para continuar." }, 401);
    }
    const [{ data: permitted }, { data: principal }] = await Promise.all([
      actor.rpc("staff_has_permission", { p_permission: "whatsapp.manage" }),
      actor.rpc("ce_is_principal"),
    ]);
    if (!permitted) return response(req, { error: "Acesso ao WhatsApp não liberado." }, 403);

    const body = await req.json() as Json;
    const action = String(body.action || "");
    const config = evolutionConfig();
    const instanceName = config.instanceName;
    const instanceRow = async () => {
      let result = await admin.from("whatsapp_instances")
        .select("id,instance_name,status,phone_number,profile_name,connected_at,last_event_at,show_sender_name,outside_hours_enabled,outside_hours_message,business_timezone,business_hours,lunch_enabled,lunch_message,unanswered_enabled,unanswered_minutes,unanswered_action,unanswered_message,document_trigger_enabled,ai_enabled,ai_model,ai_follow_up_enabled,ai_remarketing_enabled,remarketing_after_days,ai_scheduling_enabled,ai_system_prompt")
        .eq("instance_name", instanceName).maybeSingle();
      if (!result.data && !result.error) {
        result = await admin.from("whatsapp_instances")
          .insert({ instance_name: instanceName, created_by: authData.user.id })
        .select("id,instance_name,status,phone_number,profile_name,connected_at,last_event_at,show_sender_name,outside_hours_enabled,outside_hours_message,business_timezone,business_hours,lunch_enabled,lunch_message,unanswered_enabled,unanswered_minutes,unanswered_action,unanswered_message,document_trigger_enabled,ai_enabled,ai_model,ai_follow_up_enabled,ai_remarketing_enabled,remarketing_after_days,ai_scheduling_enabled,ai_system_prompt")
        .single();
      }
      if (result.error || !result.data) throw new EvolutionError("Estrutura do WhatsApp não implantada.", 503);
      return result.data;
    };
    const audit = async (auditAction: string, entityType: string, entityId?: string, details: Json = {}) => {
      await admin.from("whatsapp_audit_logs").insert({
        actor_id: authData.user.id,
        actor_name: authData.user.email || "Usuário",
        action: auditAction,
        entity_type: entityType,
        entity_id: entityId || null,
        details,
        ip_address: (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null,
        user_agent: (req.headers.get("user-agent") || "").slice(0, 500) || null,
      });
    };

    if (["initialize", "connect", "configure-webhook", "update-settings"].includes(action) && !principal) {
      return response(req, { error: "Somente o administrador principal altera a integração e as automações." }, 403);
    }

    if (action === "initialize") {
      const instance = await instanceRow();
      const webhookUrl = `${url}/functions/v1/evolution-whatsapp-webhook?token=${encodeURIComponent(config.webhookSecret)}`;
      let created: Json | null = null;
      const existing = await evolutionRequest<unknown[]>(
        `/instance/fetchInstances?instanceName=${encodeURIComponent(instanceName)}`,
        { method: "GET" },
      );
      if (!Array.isArray(existing) || existing.length === 0) {
        created = await evolutionRequest<Json>("/instance/create", {
          method: "POST",
          body: JSON.stringify({
            instanceName,
            integration: "WHATSAPP-BAILEYS",
            qrcode: true,
            groupsIgnore: true,
            readMessages: false,
            readStatus: false,
            syncFullHistory: true,
            webhook: {
              url: webhookUrl,
              byEvents: false,
              base64: false,
              headers: { authorization: `Bearer ${config.webhookSecret}` },
              events: evolutionEvents,
            },
          }),
        });
      }
      await evolutionRequest(`/webhook/set/${encodeURIComponent(instanceName)}`, {
        method: "POST",
        body: JSON.stringify({
          enabled: true,
          url: webhookUrl,
          webhookByEvents: false,
          webhookBase64: false,
          events: evolutionEvents,
        }),
      });
      await admin.from("whatsapp_instances").update({ status: "connecting" }).eq("id", instance.id);
      return response(req, {
        ok: true,
        instance: { ...instance, status: "connecting" },
        qrCode: created?.qrcode || null,
      });
    }

    if (action === "connect") {
      const instance = await instanceRow();
      const result = await evolutionRequest<Json>(`/instance/connect/${encodeURIComponent(instanceName)}`, { method: "GET" });
      await admin.from("whatsapp_instances").update({ status: "connecting" }).eq("id", instance.id);
      return response(req, { ok: true, qrCode: result });
    }

    if (action === "status") {
      const instance = await instanceRow();
      let state = instance.status;
      try {
        const current = await evolutionRequest<Json>(`/instance/connectionState/${encodeURIComponent(instanceName)}`, { method: "GET" });
        const nested = current.instance as Json | undefined;
        state = String(nested?.state || current.state || state || "unknown");
        await admin.from("whatsapp_instances").update({
          status: ["open", "connecting", "close", "disconnected"].includes(state) ? state : "unknown",
          connected_at: state === "open" ? new Date().toISOString() : instance.connected_at,
        }).eq("id", instance.id);
      } catch (error) {
        if ((error as EvolutionError).status !== 502) throw error;
      }
      return response(req, { ok: true, instance: { ...instance, status: state } });
    }

    if (action === "settings") {
      const instance = await instanceRow();
      return response(req, {
        ok: true,
        settings: {
          show_sender_name: instance.show_sender_name,
          outside_hours_enabled: instance.outside_hours_enabled,
          outside_hours_message: instance.outside_hours_message,
          business_timezone: instance.business_timezone,
          business_hours: instance.business_hours,
          lunch_enabled: instance.lunch_enabled,
          lunch_message: instance.lunch_message,
          unanswered_enabled: instance.unanswered_enabled,
          unanswered_minutes: instance.unanswered_minutes,
          unanswered_action: instance.unanswered_action,
          unanswered_message: instance.unanswered_message,
          document_trigger_enabled: instance.document_trigger_enabled,
          ai_enabled: instance.ai_enabled,
          ai_model: instance.ai_model,
          ai_follow_up_enabled: instance.ai_follow_up_enabled,
          ai_remarketing_enabled: instance.ai_remarketing_enabled,
          remarketing_after_days: instance.remarketing_after_days,
          ai_scheduling_enabled: instance.ai_scheduling_enabled,
          ai_system_prompt: instance.ai_system_prompt,
        },
      });
    }

    if (action === "update-settings") {
      const instance = await instanceRow();
      const message = String(body.outsideHoursMessage || "").trim();
      const timezone = String(body.businessTimezone || "America/Sao_Paulo").trim();
      const hours = body.businessHours as Json | undefined;
      const lunchMessage = String(body.lunchMessage || "").trim();
      const unansweredMessage = String(body.unansweredMessage || "").trim();
      const unansweredMinutes = Number(body.unansweredMinutes || 30);
      const unansweredAction = String(body.unansweredAction || "notify");
      if (!message || message.length > 2000 || !hours || typeof hours !== "object") {
        return response(req, { error: "Configuração de atendimento inválida." }, 400);
      }
      for (let day = 0; day <= 6; day += 1) {
        const schedule = hours[String(day)] as Json | undefined;
        if (!schedule || typeof schedule.enabled !== "boolean" ||
          !TIME_PATTERN.test(String(schedule.start || "")) || !TIME_PATTERN.test(String(schedule.end || "")) ||
          !TIME_PATTERN.test(String(schedule.lunch_start || "12:00")) || !TIME_PATTERN.test(String(schedule.lunch_end || "13:00"))) {
          return response(req, { error: "Revise os horários de atendimento." }, 400);
        }
      }
      if (!/^[A-Za-z_]+\/[A-Za-z_+/-]+$/.test(timezone) || timezone.length > 80) {
        return response(req, { error: "Fuso horário inválido." }, 400);
      }
      if (!lunchMessage || !unansweredMessage || !Number.isInteger(unansweredMinutes) || unansweredMinutes < 5 || unansweredMinutes > 1440 || !["notify","close","ai_follow_up"].includes(unansweredAction)) {
        return response(req, { error: "Revise as automações." }, 400);
      }
      const { error } = await admin.from("whatsapp_instances").update({
        show_sender_name: body.showSenderName === true,
        outside_hours_enabled: body.outsideHoursEnabled === true,
        outside_hours_message: message,
        business_timezone: timezone,
        business_hours: hours,
        lunch_enabled: body.lunchEnabled === true,
        lunch_message: lunchMessage,
        unanswered_enabled: body.unansweredEnabled === true,
        unanswered_minutes: unansweredMinutes,
        unanswered_action: unansweredAction,
        unanswered_message: unansweredMessage,
        document_trigger_enabled: body.documentTriggerEnabled === true,
        ai_enabled: body.aiEnabled === true,
        ai_model: String(body.aiModel || "grok-4.7").trim(),
        ai_follow_up_enabled: body.aiFollowUpEnabled === true,
        ai_remarketing_enabled: body.aiRemarketingEnabled === true,
        remarketing_after_days: Math.min(365, Math.max(1, Number(body.remarketingAfterDays || 30))),
        ai_scheduling_enabled: body.aiSchedulingEnabled === true,
        ai_system_prompt: String(body.aiSystemPrompt || "").trim(),
      }).eq("id", instance.id);
      if (error) throw new EvolutionError("Não foi possível salvar as automações.", 500);
      await audit("settings.update", "instance", instance.id);
      return response(req, { ok: true });
    }

    if (action === "admin-requests") {
      let query = admin.from("whatsapp_admin_requests").select("*").order("created_at", { ascending: false }).limit(100);
      if (!principal) query = query.eq("requested_by", authData.user.id);
      const { data } = await query;
      return response(req, { ok: true, requests: data || [] });
    }

    if (action === "request-admin-action") {
      const requestType = String(body.requestType || "");
      const reason = String(body.reason || "").trim();
      if (!["block_contact","unblock_contact","delete_conversation"].includes(requestType) || reason.length < 5) return response(req, { error: "Informe o motivo da solicitação." }, 400);
      const { data, error } = await admin.from("whatsapp_admin_requests").insert({
        request_type: requestType, conversation_id: body.conversationId || null, contact_id: body.contactId || null,
        requested_by: authData.user.id, reason,
      }).select().single();
      if (error) throw new EvolutionError("Não foi possível registrar a solicitação.", 500);
      await audit("admin_action.request", "request", data.id, { request_type: requestType });
      return response(req, { ok: true, request: data });
    }

    if (action === "review-admin-request") {
      if (!principal) return response(req, { error: "Somente o administrador principal pode decidir esta solicitação." }, 403);
      const requestId = String(body.requestId || "");
      const decision = String(body.decision || "");
      const { data: requestRow } = await admin.from("whatsapp_admin_requests").select("*").eq("id", requestId).eq("status", "pending").maybeSingle();
      if (!requestRow || !["approved","rejected"].includes(decision)) return response(req, { error: "Solicitação indisponível." }, 400);
      if (decision === "approved") {
        if (requestRow.request_type === "delete_conversation" && requestRow.conversation_id) {
          await admin.from("whatsapp_conversations").update({ deleted_at: new Date().toISOString(), deleted_by: authData.user.id }).eq("id", requestRow.conversation_id);
        } else if (requestRow.contact_id) {
          const { data: contact } = await admin.from("whatsapp_contacts").select("id,phone_number").eq("id", requestRow.contact_id).single();
          if (contact) {
            await evolutionRequest(`/chat/updateBlockStatus/${encodeURIComponent(instanceName)}`, { method: "POST", body: JSON.stringify({ number: contact.phone_number, status: requestRow.request_type === "block_contact" ? "block" : "unblock" }) });
            await admin.from("whatsapp_contacts").update(requestRow.request_type === "block_contact" ? { blocked_at: new Date().toISOString(), blocked_by: authData.user.id } : { blocked_at: null, blocked_by: null }).eq("id", contact.id);
          }
        }
      }
      await admin.from("whatsapp_admin_requests").update({ status: decision, reviewed_by: authData.user.id, reviewed_at: new Date().toISOString(), resolution_note: String(body.note || "").slice(0, 2000) }).eq("id", requestId);
      await audit(`admin_action.${decision}`, "request", requestId, { request_type: requestRow.request_type });
      return response(req, { ok: true });
    }

    if (action === "documents") {
      const { data } = await admin.from("whatsapp_documents").select("id,name,description,file_name,mime_type,trigger_keywords,active,created_at").eq("active", true).order("name");
      return response(req, { ok: true, documents: data || [] });
    }

    if (action === "save-document") {
      if (!principal) return response(req, { error: "Somente o administrador principal gerencia documentos." }, 403);
      const instance = await instanceRow();
      const fileName = safeFileName(body.fileName, `${crypto.randomUUID()}.pdf`);
      if (String(body.mimeType) !== "application/pdf") return response(req, { error: "Envie um arquivo PDF." }, 400);
      const bytes = decodeBase64(String(body.media || ""));
      const storagePath = `${instance.id}/${crypto.randomUUID()}/${fileName}`;
      const uploaded = await admin.storage.from("whatsapp-documents").upload(storagePath, bytes, { contentType: "application/pdf", upsert: false });
      if (uploaded.error) throw new EvolutionError("Não foi possível armazenar o documento.", 500);
      const keywords = Array.isArray(body.triggerKeywords) ? body.triggerKeywords.map(String).map((v) => v.trim().toLowerCase()).filter(Boolean).slice(0, 20) : [];
      const { data, error } = await admin.from("whatsapp_documents").insert({ name: String(body.name || fileName).slice(0,160), description: String(body.description || "").slice(0,1000), storage_path: storagePath, file_name: fileName, trigger_keywords: keywords, created_by: authData.user.id }).select().single();
      if (error) throw new EvolutionError("Não foi possível cadastrar o documento.", 500);
      await audit("document.create", "document", data.id, { keywords });
      return response(req, { ok: true, document: data });
    }

    if (action === "send-document") {
      const conversationId = String(body.conversationId || "");
      const documentId = String(body.documentId || "");
      const [{ data: conversation }, { data: document }] = await Promise.all([
        admin.from("whatsapp_conversations").select("id,instance_id,remote_jid").eq("id", conversationId).is("deleted_at", null).single(),
        admin.from("whatsapp_documents").select("*").eq("id", documentId).eq("active", true).single(),
      ]);
      if (!conversation || !document) return response(req, { error: "Documento ou conversa indisponível." }, 404);
      // A URL assinada evita atravessar o proxy da Evolution com o PDF dentro
      // de um JSON base64 grande, que era a origem dos erros HTTP 502.
      const { data: signed, error: signError } = await admin.storage
        .from("whatsapp-documents")
        .createSignedUrl(document.storage_path, 600);
      if (signError || !signed?.signedUrl) {
        throw new EvolutionError("Não foi possível preparar o PDF para envio.", 500);
      }
      const phone = conversation.remote_jid.split("@")[0].split(":")[0];
      const result = await evolutionRequest<Json>(`/message/sendMedia/${encodeURIComponent(instanceName)}`, {
        method: "POST",
        body: JSON.stringify({
          number: phone,
          mediatype: "document",
          mimetype: "application/pdf",
          caption: document.description || document.name,
          media: signed.signedUrl,
          fileName: safeFileName(document.file_name, "documento.pdf"),
        }),
      });
      await admin.from("whatsapp_messages").insert({ instance_id: conversation.instance_id, conversation_id: conversation.id, evolution_message_id: evolutionMessageId(result, `document:${crypto.randomUUID()}`), remote_jid: conversation.remote_jid, direction: "outbound", message_type: "document", caption: document.description || document.name, mime_type: "application/pdf", file_name: document.file_name, delivery_status: "sent", sent_by: authData.user.id, sent_by_name: authData.user.email, message_timestamp: new Date().toISOString(), metadata: { document_id: document.id } });
      await audit("document.send", "conversation", conversation.id, { document_id: document.id });
      return response(req, { ok: true });
    }

    if (action === "assignees") {
      const { data } = await admin.from("staff_members")
        .select("user_id,full_name,email")
        .eq("is_active", true)
        .contains("permissions", ["whatsapp.manage"])
        .order("full_name")
        .limit(100);
      return response(req, { ok: true, assignees: data || [] });
    }

    if (action === "list-prospect-lists") {
      const instance = await instanceRow();
      const { data, error } = await admin.from("whatsapp_prospect_lists")
        .select("id,name,source_file_name,status,row_count,created_by,created_at,updated_at")
        .eq("instance_id", instance.id).order("created_at", { ascending: false }).limit(100);
      if (error) throw new EvolutionError("Não foi possível carregar as listas de prospecção.", 500);
      return response(req, { ok: true, lists: data || [] });
    }

    if (action === "create-prospect-list") {
      const instance = await instanceRow();
      const name = String(body.name || "").trim().slice(0, 160);
      const sourceFileName = String(body.sourceFileName || "").trim().slice(0, 240) || null;
      if (!name) return response(req, { error: "Informe um nome para a lista." }, 400);
      const { data, error } = await admin.from("whatsapp_prospect_lists").insert({
        instance_id: instance.id, name, source_file_name: sourceFileName, created_by: authData.user.id,
      }).select("id,name,source_file_name,status,row_count,created_at").single();
      if (error || !data) throw new EvolutionError("Não foi possível criar a lista.", 500);
      await audit("prospecting.list.create", "prospect_list", data.id, { source_file_name: sourceFileName });
      return response(req, { ok: true, list: data });
    }

    if (action === "append-prospects") {
      const instance = await instanceRow();
      const listId = String(body.listId || "");
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, 100) as Json[] : [];
      if (!/^[0-9a-f-]{36}$/i.test(listId) || !rows.length) {
        return response(req, { error: "Lote de prospecção inválido." }, 400);
      }
      const { data: list } = await admin.from("whatsapp_prospect_lists").select("id")
        .eq("id", listId).eq("instance_id", instance.id).eq("status", "active").maybeSingle();
      if (!list) return response(req, { error: "Lista ativa não encontrada." }, 404);
      const records = rows.map((row, index) => {
        const rawDetails = row.details && typeof row.details === "object" && !Array.isArray(row.details)
          ? row.details as Json : {};
        const details = Object.fromEntries(Object.entries(rawDetails).slice(0, 20)
          .map(([key, value]) => [String(key).slice(0, 80), String(value ?? "").slice(0, 300)]));
        const phone = normalizePhone(row.phone);
        const sourceRow = Number(row.sourceRow);
        return {
          list_id: listId,
          instance_id: instance.id,
          source_row: Number.isInteger(sourceRow) && sourceRow > 0 ? sourceRow : index + 1,
          name: String(row.name || row.establishment || `Registro ${sourceRow || index + 1}`).trim().slice(0, 160),
          establishment: String(row.establishment || "").trim().slice(0, 200),
          phone_number: phone.length >= 8 && phone.length <= 20 ? phone : null,
          city: String(row.city || "").trim().slice(0, 120),
          segment: String(row.segment || "").trim().slice(0, 120),
          details,
          contact_status: phone.length >= 8 ? "pending" : "no_number",
          whatsapp_status: phone.length >= 8 ? "unknown" : "no_number",
          assigned_to: row.assignedTo && /^[0-9a-f-]{36}$/i.test(String(row.assignedTo)) ? String(row.assignedTo) : null,
          created_by: authData.user.id,
          updated_by: authData.user.id,
        };
      });
      const { error } = await admin.from("whatsapp_prospects").insert(records);
      if (error) throw new EvolutionError("Não foi possível importar este lote. Verifique linhas duplicadas.", 409);
      const { count } = await admin.from("whatsapp_prospects").select("id", { count: "exact", head: true }).eq("list_id", listId);
      await admin.from("whatsapp_prospect_lists").update({ row_count: count || 0 }).eq("id", listId);
      await audit("prospecting.batch.import", "prospect_list", listId, { rows: records.length });
      return response(req, { ok: true, imported: records.length, total: count || 0 });
    }

    if (action === "list-prospects") {
      const instance = await instanceRow();
      const listId = String(body.listId || "");
      const status = String(body.status || "all");
      const assignedTo = String(body.assignedTo || "all");
      const search = String(body.search || "").trim().slice(0, 80).replace(/[,%.()]/g, "");
      if (!/^[0-9a-f-]{36}$/i.test(listId)) return response(req, { error: "Selecione uma lista." }, 400);
      let query = admin.from("whatsapp_prospects")
        .select("id,list_id,source_row,name,establishment,phone_number,city,segment,details,contact_status,whatsapp_status,assigned_to,notes,follow_up_at,last_contacted_at,whatsapp_contact_id,conversation_id,updated_at", { count: "exact" })
        .eq("instance_id", instance.id).eq("list_id", listId).order("id").limit(500);
      if (status !== "all" && PROSPECT_STATUSES.has(status)) query = query.eq("contact_status", status);
      if (assignedTo === "unassigned") query = query.is("assigned_to", null);
      else if (/^[0-9a-f-]{36}$/i.test(assignedTo)) query = query.eq("assigned_to", assignedTo);
      if (search) query = query.or(`name.ilike.%${search}%,establishment.ilike.%${search}%,phone_number.ilike.%${search}%,city.ilike.%${search}%`);
      const { data, count, error } = await query;
      if (error) throw new EvolutionError("Não foi possível carregar os estabelecimentos.", 500);
      return response(req, { ok: true, prospects: data || [], total: count || 0 });
    }

    if (action === "update-prospect") {
      const instance = await instanceRow();
      const prospectId = Number(body.prospectId);
      const status = String(body.status || "pending");
      const notes = String(body.notes || "").trim().slice(0, 5000);
      const assignedTo = body.assignedTo ? String(body.assignedTo) : null;
      const followUpAt = body.followUpAt ? new Date(String(body.followUpAt)) : null;
      if (!Number.isInteger(prospectId) || prospectId < 1 || !PROSPECT_STATUSES.has(status) ||
          (followUpAt && Number.isNaN(followUpAt.getTime()))) {
        return response(req, { error: "Atualização de prospecção inválida." }, 400);
      }
      if (assignedTo) {
        const { data: assignee } = await admin.from("staff_members").select("user_id,permissions,is_active")
          .eq("user_id", assignedTo).eq("is_active", true).maybeSingle();
        if (!assignee?.permissions?.includes("whatsapp.manage")) return response(req, { error: "Responsável sem permissão de WhatsApp." }, 400);
      }
      const { data, error } = await admin.from("whatsapp_prospects").update({
        contact_status: status,
        notes,
        assigned_to: assignedTo,
        follow_up_at: status === "follow_up" ? followUpAt?.toISOString() || null : null,
        last_contacted_at: ["contacted","no_answer","responded","interested","not_interested","follow_up","converted"].includes(status)
          ? new Date().toISOString() : undefined,
        updated_by: authData.user.id,
      }).eq("id", prospectId).eq("instance_id", instance.id).select("id").maybeSingle();
      if (error) throw new EvolutionError("Não foi possível atualizar o estabelecimento.", 500);
      if (!data) return response(req, { error: "Estabelecimento não encontrado." }, 404);
      await audit("prospecting.lead.update", "prospect", String(prospectId), { status, assigned_to: assignedTo });
      return response(req, { ok: true });
    }

    if (action === "archive-prospect-list") {
      const instance = await instanceRow();
      const listId = String(body.listId || "");
      const archived = body.archived === true;
      const { data, error } = await admin.from("whatsapp_prospect_lists").update({ status: archived ? "archived" : "active" })
        .eq("id", listId).eq("instance_id", instance.id).select("id").maybeSingle();
      if (error || !data) throw new EvolutionError("Não foi possível atualizar a lista.", 500);
      await audit(archived ? "prospecting.list.archive" : "prospecting.list.restore", "prospect_list", listId, {});
      return response(req, { ok: true });
    }

    if (action === "open-contact-chat") {
      const instance = await instanceRow();
      const contactId = String(body.contactId || "");
      const { data: contact } = await admin.from("whatsapp_contacts")
        .select("id,remote_jid,display_name,push_name").eq("id", contactId).eq("instance_id", instance.id).maybeSingle();
      if (!contact) return response(req, { error: "Contato não encontrado." }, 404);
      const displayName = contact.display_name || contact.push_name || contact.remote_jid.split("@")[0];
      const { data: existing } = await admin.from("whatsapp_conversations").select("id,crm_status")
        .eq("instance_id", instance.id).eq("remote_jid", contact.remote_jid).maybeSingle();
      let conversationId = existing?.id;
      if (existing) {
        await admin.from("whatsapp_conversations").update({
          contact_id: contact.id, display_name: displayName,
          ...(existing.crm_status === "closed" ? { crm_status: "open", crm_stage: "in_progress", kanban_visible: false, closed_at: null, closed_by: null } : {}),
        }).eq("id", existing.id);
      } else {
        const { data: created, error } = await admin.from("whatsapp_conversations").insert({
          instance_id: instance.id, contact_id: contact.id, remote_jid: contact.remote_jid,
          display_name: displayName, kanban_visible: false,
        }).select("id").single();
        if (error || !created) throw new EvolutionError("Não foi possível abrir o atendimento.", 500);
        conversationId = created.id;
      }
      await audit("contact.chat.open", "contact", contact.id, {});
      return response(req, { ok: true, conversationId });
    }

    // A consulta da Evolution não é autoridade definitiva sobre a existência do WhatsApp.
    // Alguns provedores devolvem exists:false para celulares antigos sem o 9.
    async function resolveWhatsAppNumber(input: string) {
      const clean = String(input || "").replace(/\D/g, "");
      const normalized = clean.startsWith("55") ? clean : `55${clean}`;
      const candidates = [normalized];
      if (/^55\d{2}[789]\d{7}$/.test(normalized)) candidates.push(`${normalized.slice(0, 4)}9${normalized.slice(4)}`);
      for (const candidate of candidates) {
        const checked = await evolutionRequest<Array<{ exists?: boolean; jid?: string; number?: string }>>(
          `/chat/whatsappNumbers/${encodeURIComponent(instanceName)}`,
          { method: "POST", body: JSON.stringify({ numbers: [candidate] }) },
        );
        if (!Array.isArray(checked)) throw new EvolutionError("Resposta inesperada da verificação do WhatsApp.", 502);
        const match = checked.find(item => item?.exists === true);
        if (match) return { phone: candidate, jid: match.jid || `${candidate}@s.whatsapp.net` };
      }
      return null;
    }

    if (action === "open-prospect-chat") {
      const instance = await instanceRow();
      const prospectId = Number(body.prospectId);
      const { data: prospect } = await admin.from("whatsapp_prospects")
        .select("id,name,establishment,phone_number").eq("id", prospectId).eq("instance_id", instance.id).maybeSingle();
      if (!prospect) return response(req, { error: "Estabelecimento não encontrado." }, 404);
      if (!prospect.phone_number) {
        await admin.from("whatsapp_prospects").update({ contact_status: "no_number", whatsapp_status: "no_number", updated_by: authData.user.id }).eq("id", prospect.id);
        return response(req, { error: "Este registro não possui número." }, 400);
      }
      const match = await resolveWhatsAppNumber(prospect.phone_number);
      if (!match) {
        // Nunca classificar automaticamente um estabelecimento como "sem WhatsApp".
        // Uma verificação negativa pode ser causada pela API, JID ou normalização.
        return response(req, { error: "Verificação inconclusiva. Abra o número pelo WhatsApp externo ou revise o cadastro.", verification: "unconfirmed" }, 409);
      }
      const remoteJid = match.jid;
      const displayName = prospect.establishment || prospect.name;
      const { data: contact, error: contactError } = await admin.from("whatsapp_contacts").upsert({
        instance_id: instance.id, remote_jid: remoteJid, phone_number: match.phone,
        display_name: displayName, created_by: authData.user.id,
      }, { onConflict: "instance_id,remote_jid" }).select("id,remote_jid").single();
      if (contactError || !contact) throw new EvolutionError("Não foi possível preparar o contato.", 500);
      const { data: existing } = await admin.from("whatsapp_conversations").select("id,crm_status")
        .eq("instance_id", instance.id).eq("remote_jid", remoteJid).maybeSingle();
      let conversationId = existing?.id;
      if (existing) {
        await admin.from("whatsapp_conversations").update({
          contact_id: contact.id, display_name: displayName,
          ...(existing.crm_status === "closed" ? { crm_status: "open", crm_stage: "in_progress", kanban_visible: false, closed_at: null, closed_by: null } : {}),
        }).eq("id", existing.id);
      } else {
        const { data: created, error } = await admin.from("whatsapp_conversations").insert({
          instance_id: instance.id, contact_id: contact.id, remote_jid: remoteJid,
          display_name: displayName, kanban_visible: false,
        }).select("id").single();
        if (error || !created) throw new EvolutionError("Não foi possível abrir o atendimento.", 500);
        conversationId = created.id;
      }
      await admin.from("whatsapp_prospects").update({
        contact_status: "contacted", whatsapp_status: "valid", whatsapp_contact_id: contact.id,
        conversation_id: conversationId, last_contacted_at: new Date().toISOString(), updated_by: authData.user.id,
      }).eq("id", prospect.id);
      await audit("prospecting.chat.open", "prospect", String(prospect.id), { conversation_id: conversationId });
      return response(req, { ok: true, conversationId });
    }

    if (action === "add-contact" || action === "edit-contact") {
      const instance = await instanceRow();
      const phone = normalizePhone(body.phone);
      if (phone.length < 10 || phone.length > 15) return response(req, { error: "Telefone inválido. Inclua DDI e DDD." }, 400);
      const name = String(body.name || "").trim().slice(0, 160);
      if (!name) return response(req, { error: "Informe o nome do contato." }, 400);
      const match = await resolveWhatsAppNumber(phone);
      if (!match) return response(req, { error: "Verificação inconclusiva. Tente abrir no WhatsApp externo; não marcamos o número como inválido.", verification: "unconfirmed" }, 409);
      const remoteJid = match.jid;
      const { data: existing } = await admin.from("whatsapp_contacts")
        .select("id,remote_jid,phone_number").eq("instance_id", instance.id).eq("phone_number", phone).maybeSingle();
      const contactId = String(body.contactId || "");
      if (action === "edit-contact" && (!existing || existing.id !== contactId))
        return response(req, { error: "Contato não encontrado para este número. Não é permitido trocar o número ao editar; cadastre outro contato." }, 404);
      let contact;
      if (existing) {
        const updated = await admin.from("whatsapp_contacts").update({ display_name: name })
          .eq("id", existing.id).eq("instance_id", instance.id).select().single();
        if (updated.error) throw new EvolutionError("Não foi possível atualizar o contato.", 500);
        contact = updated.data;
      } else {
        const inserted = await admin.from("whatsapp_contacts").upsert({
          instance_id: instance.id, remote_jid: remoteJid, phone_number: phone,
          display_name: name, created_by: authData.user.id,
        }, { onConflict: "instance_id,remote_jid" }).select().single();
        if (inserted.error) throw new EvolutionError("Não foi possível salvar o contato.", 500);
        contact = inserted.data;
      }
      const { data: existingConversation } = await admin.from("whatsapp_conversations")
        .select("id,crm_status").eq("instance_id", instance.id).eq("remote_jid", existing?.remote_jid || remoteJid).maybeSingle();
      let conversation = existingConversation;
      if (existingConversation) {
        await admin.from("whatsapp_conversations").update({
          display_name: name,
          contact_id: contact.id,
          ...(action === "add-contact" && existingConversation.crm_status === "closed" ? {
            crm_status: "open",
            crm_stage: "in_progress",
            kanban_visible: false,
            closed_at: null,
            closed_by: null,
          } : {}),
        }).eq("id", existingConversation.id);
      } else if (action === "add-contact") {
        const inserted = await admin.from("whatsapp_conversations").upsert({
          instance_id: instance.id, contact_id: contact.id, remote_jid: remoteJid, display_name: name,
        }, { onConflict: "instance_id,remote_jid" }).select().single();
        if (inserted.error) throw new EvolutionError("Não foi possível abrir a conversa.", 500);
        conversation = inserted.data;
      }
      await audit(action === "edit-contact" ? "contact.edit" : "contact.add", "contact", contact.id, { phone_last4: phone.slice(-4) });
      return response(req, { ok: true, contact, conversation, alreadyExists: Boolean(existing) });
    }

    if (action === "list-contacts") {
      const instance = await instanceRow();
      const search = String(body.search || "").trim().slice(0, 80);
      let query = admin.from("whatsapp_contacts")
        .select("id,phone_number,display_name,push_name,notes,tags,created_at")
        .eq("instance_id", instance.id).order("created_at", { ascending: false }).limit(500);
      if (search) query = query.or(`display_name.ilike.%${search.replace(/[,%().]/g, "")}%,phone_number.ilike.%${search.replace(/[,%().]/g, "")}%`);
      const { data, error } = await query;
      if (error) throw new EvolutionError("Não foi possível carregar contatos.", 500);
      return response(req, { ok: true, contacts: data || [] });
    }

    if (action === "append-note") {
      const instance = await instanceRow();
      const contactId = String(body.contactId || "");
      const note = String(body.note || "").trim().slice(0, 2000);
      if (!/^[0-9a-f-]{36}$/i.test(contactId) || !note) return response(req, { error: "Anotação inválida." }, 400);
      const { data: contact } = await admin.from("whatsapp_contacts")
        .select("id,notes").eq("id", contactId).eq("instance_id", instance.id).maybeSingle();
      if (!contact) return response(req, { error: "Contato não encontrado." }, 404);
      const entry = `[${new Date().toISOString()}] ${authData.user.email || "Equipe"}: ${note}`;
      const notes = [contact.notes, entry].filter(Boolean).join("\n\n");
      if (notes.length > 10000) return response(req, { error: "Limite de anotações atingido. Exporte antes de continuar." }, 409);
      const { error } = await admin.from("whatsapp_contacts").update({ notes }).eq("id", contactId).eq("instance_id", instance.id);
      if (error) throw new EvolutionError("Não foi possível salvar a anotação.", 500);
      await audit("contact.note", "contact", contactId, {});
      return response(req, { ok: true, notes });
    }

    if (action === "finish-conversation") {
      const instance = await instanceRow();
      const conversationId = String(body.conversationId || "");
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) {
        return response(req, { error: "Atendimento inválido." }, 400);
      }
      const { data, error } = await admin.from("whatsapp_conversations").update({
        crm_status: "closed",
        crm_stage: "closed",
        kanban_visible: false,
        follow_up_at: null,
        follow_up_notified_at: null,
        unread_count: 0,
        closed_at: new Date().toISOString(),
        closed_by: authData.user.id,
      }).eq("id", conversationId).eq("instance_id", instance.id).is("deleted_at", null).select("id").maybeSingle();
      if (error) throw new EvolutionError("Não foi possível finalizar o atendimento.", 500);
      if (!data) return response(req, { error: "Atendimento não encontrado." }, 404);
      await audit("conversation.finish", "conversation", conversationId, {});
      return response(req, { ok: true });
    }

    if (action === "set-kanban-visibility") {
      const instance = await instanceRow();
      const conversationId = String(body.conversationId || "");
      const visible = body.visible === true;
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) {
        return response(req, { error: "Atendimento inválido." }, 400);
      }
      const { data, error } = await admin.from("whatsapp_conversations").update({ kanban_visible: visible })
        .eq("id", conversationId).eq("instance_id", instance.id).neq("crm_status", "closed")
        .is("deleted_at", null).select("id").maybeSingle();
      if (error) throw new EvolutionError("Não foi possível atualizar o Kanban.", 500);
      if (!data) return response(req, { error: "Somente atendimentos ativos podem entrar no Kanban." }, 409);
      await audit(visible ? "kanban.add" : "kanban.remove", "conversation", conversationId, {});
      return response(req, { ok: true });
    }

    if (action === "update-crm") {
      const conversationId = String(body.conversationId || "");
      const stage = String(body.stage || "new");
      const priority = Number(body.priority || 0);
      const followUpAt = body.followUpAt ? new Date(String(body.followUpAt)) : null;
      if (!/^[0-9a-f-]{36}$/i.test(conversationId) || !CRM_STAGES.has(stage) ||
        !Number.isInteger(priority) || priority < 0 || priority > 3 ||
        (followUpAt && Number.isNaN(followUpAt.getTime()))) {
        return response(req, { error: "Dados do atendimento inválidos." }, 400);
      }
      const assignedTo = body.assignedTo ? String(body.assignedTo) : null;
      if (assignedTo) {
        const { data: assignee } = await admin.from("staff_members").select("user_id,permissions,is_active")
          .eq("user_id", assignedTo).eq("is_active", true).maybeSingle();
        if (!assignee?.permissions?.includes("whatsapp.manage")) {
          return response(req, { error: "Responsável sem permissão de WhatsApp." }, 400);
        }
      }
      const { error } = await admin.from("whatsapp_conversations").update({
        crm_stage: stage,
        crm_status: stage === "closed" || stage === "won" ? "closed" : stage === "follow_up" ? "pending" : "open",
        priority,
        follow_up_at: followUpAt?.toISOString() || null,
        assigned_to: assignedTo,
      }).eq("id", conversationId);
      if (error) throw new EvolutionError("Atendimento não atualizado.", 500);
      if (body.contactId) {
        const tags = Array.isArray(body.tags)
          ? body.tags.map(String).map((tag) => tag.trim()).filter(Boolean).slice(0, 20)
          : [];
        const marketingOptIn = body.marketingOptIn === true;
        await admin.from("whatsapp_contacts").update({
          tags, marketing_opt_in: marketingOptIn,
          marketing_opt_out_at: marketingOptIn ? null : new Date().toISOString(),
        }).eq("id", String(body.contactId));
      }
      await audit("crm.update", "conversation", conversationId, { stage, priority, assigned_to: assignedTo, follow_up_at: followUpAt?.toISOString() || null, marketing_opt_in: body.marketingOptIn === true });
      return response(req, { ok: true });
    }

    if (action === "mark-read") {
      const conversationId = String(body.conversationId || "");
      await admin.from("whatsapp_conversations").update({ unread_count: 0 }).eq("id", conversationId);
      return response(req, { ok: true });
    }

    if (action === "send") {
      const requestId = String(body.requestId || "");
      if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(requestId)) {
        return response(req, { error: "Identificador da mensagem inválido." }, 400);
      }
      const { data: allowed } = await actor.rpc("ce_whatsapp_claim_send_slot");
      if (!allowed) {
        return new Response(JSON.stringify({ error: "Muitas mensagens. Aguarde um minuto." }), {
          status: 429,
          headers: { ...corsHeadersFor(req), "Content-Type": "application/json", "Retry-After": "60" },
        });
      }
      const conversationId = String(body.conversationId || "");
      const { data: conversation } = await admin.from("whatsapp_conversations")
        .select("id,instance_id,remote_jid,contact_id")
        .eq("id", conversationId).maybeSingle();
      if (!conversation) return response(req, { error: "Conversa não encontrada." }, 404);

      const clientMessageId = `client:${requestId}`;
      const { data: previous } = await admin.from("whatsapp_messages").select("id,delivery_status")
        .eq("instance_id", conversation.instance_id).eq("evolution_message_id", clientMessageId).maybeSingle();
      if (previous) return response(req, { ok: true, idempotent: true, message: previous });

      const { data: senderProfile } = await admin.from("users")
        .select("name")
        .eq("id", authData.user.id)
        .maybeSingle();
      const senderName = String(
        senderProfile?.name || authData.user.user_metadata?.name ||
          authData.user.email?.split("@")[0] || "Equipe Cidade Express",
      ).trim().slice(0, 160);

      const { data: instanceSettings } = await admin.from("whatsapp_instances")
        .select("show_sender_name")
        .eq("id", conversation.instance_id)
        .maybeSingle();

      const messageType = String(body.messageType || "text");
      const text = String(body.text || "").trim().slice(0, 10000);
      const deliveredText = instanceSettings?.show_sender_name && text
        ? `*${senderName}:*\n${text}`
        : text;
      if (!["text", "image", "audio", "video", "document"].includes(messageType)) {
        return response(req, { error: "Tipo de mensagem não suportado." }, 400);
      }
      if (messageType === "text" && !text) return response(req, { error: "Digite uma mensagem." }, 400);

      const pending = {
        instance_id: conversation.instance_id,
        conversation_id: conversation.id,
        evolution_message_id: clientMessageId,
        remote_jid: conversation.remote_jid,
        direction: "outbound",
        message_type: messageType,
        body: messageType === "text" ? text : null,
        caption: messageType === "text" ? null : text,
        delivery_status: "queued",
        sent_by: authData.user.id,
        sent_by_name: senderName,
        message_timestamp: new Date().toISOString(),
      };
      const { data: stored, error: storeError } = await admin.from("whatsapp_messages").insert(pending).select().single();
      if (storeError || !stored) throw new EvolutionError("Não foi possível registrar a mensagem.", 500);

      try {
        const phone = conversation.remote_jid.split("@")[0].split(":")[0];
        let result: Json;
        let mediaPath: string | null = null;
        let mimeType: string | null = null;
        let fileName: string | null = null;
        if (messageType === "text") {
          result = await evolutionRequest<Json>(`/message/sendText/${encodeURIComponent(instanceName)}`, {
            method: "POST",
            body: JSON.stringify({ number: phone, text: deliveredText, linkPreview: true }),
          });
        } else {
          mimeType = String(body.mimeType || "").toLowerCase();
          if (!ALLOWED_MIME.has(mimeType)) throw new EvolutionError("Formato de arquivo não permitido.", 400);
          fileName = safeFileName(body.fileName, `${requestId}.bin`);
          const media = String(body.media || "");
          const bytes = decodeBase64(media);
          mediaPath = `${conversation.instance_id}/${conversation.id}/${requestId}/${fileName}`;
          const { error: uploadError } = await admin.storage.from("whatsapp-media").upload(mediaPath, bytes, {
            contentType: mimeType,
            upsert: false,
          });
          if (uploadError) throw new EvolutionError("Não foi possível armazenar o arquivo.", 500);
          // A URL assinada evita enviar anexos base64 gigantes para o gateway.
          const { data: signed, error: signError } = await admin.storage.from("whatsapp-media").createSignedUrl(mediaPath, 600);
          if (signError || !signed?.signedUrl) throw new EvolutionError("Falha ao preparar o anexo para envio.", 500);
          const publicMedia = signed.signedUrl;
          result = messageType === "audio"
            ? await evolutionRequest<Json>(`/message/sendWhatsAppAudio/${encodeURIComponent(instanceName)}`, {
              method: "POST", body: JSON.stringify({ number: phone, audio: publicMedia }),
            })
            : await evolutionRequest<Json>(`/message/sendMedia/${encodeURIComponent(instanceName)}`, {
              method: "POST",
              body: JSON.stringify({
                number: phone,
                mediatype: messageType,
                mimetype: mimeType,
                caption: deliveredText,
                media: publicMedia,
                fileName,
              }),
            });
        }
        const remoteMessageId = evolutionMessageId(result, clientMessageId);
        const { data: sent } = await admin.from("whatsapp_messages").update({
          evolution_message_id: remoteMessageId,
          delivery_status: "sent",
          media_path: mediaPath,
          mime_type: mimeType,
          file_name: fileName,
          metadata: { request_id: requestId },
        }).eq("id", stored.id).select().single();
        await admin.from("whatsapp_conversations").update({
          last_message_preview: messageType === "text" ? text.slice(0, 240) : `[${messageType}] ${text}`.slice(0, 240),
          last_message_at: new Date().toISOString(),
          last_staff_reply_at: new Date().toISOString(),
        }).eq("id", conversation.id);
        await audit("message.send", "conversation", conversation.id, { message_type: messageType, message_id: sent?.id || stored.id });
        return response(req, { ok: true, message: sent });
      } catch (error) {
        await admin.from("whatsapp_messages").update({ delivery_status: "failed" }).eq("id", stored.id);
        throw error;
      }
    }

    return response(req, { error: "Ação inválida." }, 400);
  } catch (error) {
    const safeDetail = error instanceof EvolutionError
      ? JSON.stringify(error.detail ?? null).slice(0, 800)
      : "";
    console.error("whatsapp action failed", error instanceof Error ? error.message : "unknown", safeDetail);
    const status = error instanceof EvolutionError ? error.status : 500;
    const message = error instanceof EvolutionError ? error.message : "Não foi possível concluir a operação.";
    return response(req, { error: message }, status);
  }
});
