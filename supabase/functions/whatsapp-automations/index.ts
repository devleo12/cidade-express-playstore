import { createClient } from "https://esm.sh/@supabase/supabase-js@2.116.0";
import { evolutionConfig, evolutionRequest } from "../_shared/evolution.ts";
import { grokText } from "../_shared/xai.ts";

type Json = Record<string, unknown>;

async function sendText(instanceName: string, phone: string, text: string) {
  return await evolutionRequest<Json>(`/message/sendText/${encodeURIComponent(instanceName)}`, {
    method: "POST", body: JSON.stringify({ number: phone, text, linkPreview: false }),
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const supplied = req.headers.get("x-automation-secret") || "";
  const { data: valid } = await admin.rpc("ce_whatsapp_validate_automation_secret", { p_secret: supplied });
  if (!valid) return new Response("Unauthorized", { status: 401 });

  const body = await req.json().catch(() => ({})) as { action?: string };
  if (body.action === "maintenance") {
    const { data: purged, error: purgeError } = await admin.rpc("ce_purge_operational_history", {
      p_batch_size: 1000,
      p_retention_days: 30,
    });
    return new Response(JSON.stringify({ ok: !purgeError, purged, error: purgeError?.message }), {
      status: purgeError ? 503 : 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { data: queued, error: queueError } = await admin.rpc("ce_whatsapp_enqueue_due_jobs");
  if (queueError) {
    console.error("[whatsapp-automations] enqueue failed", queueError.message);
    return new Response(JSON.stringify({ ok: false, error: "Falha ao preparar automações" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { data: jobs } = await admin.from("whatsapp_automation_jobs")
    .select("id,job_type,conversation_id,attempts,whatsapp_conversations(id,instance_id,contact_id,remote_jid,display_name,assigned_to,whatsapp_instances(instance_name,unanswered_message,ai_enabled,ai_model,ai_follow_up_enabled,ai_remarketing_enabled,ai_scheduling_enabled,ai_system_prompt))")
    .eq("status", "pending").lte("scheduled_for", new Date().toISOString()).order("scheduled_for").limit(20);

  for (const job of jobs || []) {
    const { data: claimed } = await admin.from("whatsapp_automation_jobs").update({ status: "processing", attempts: job.attempts + 1 })
      .eq("id", job.id).eq("status", "pending").select("id").maybeSingle();
    if (!claimed) continue;
    const conversation = job.whatsapp_conversations as unknown as Json;
    const instance = conversation?.whatsapp_instances as Json | undefined;
    try {
      if (!conversation || !instance) throw new Error("Conversa não encontrada");
      const phone = String(conversation.remote_jid || "").split("@")[0].split(":")[0];
      let sentText = "";
      if (job.job_type === "unanswered_notify") {
        const { data: admins } = await admin.from("users").select("id").eq("user_type", "admin").limit(20);
        const recipients = new Set((admins || []).map((item) => item.id));
        if (conversation.assigned_to) recipients.add(String(conversation.assigned_to));
        if (recipients.size) await admin.from("notifications").insert([...recipients].map((user_id) => ({
          user_id, title: "Cliente aguardando no WhatsApp", message: String(conversation.display_name || phone),
          type: "whatsapp_unanswered", data: { conversation_id: conversation.id },
        })));
      } else if (job.job_type === "unanswered_close") {
        sentText = String(instance.unanswered_message || "Atendimento finalizado. Se precisar, envie uma nova mensagem.");
        await sendText(String(instance.instance_name), phone, sentText);
        await admin.from("whatsapp_conversations").update({ crm_stage: "closed", crm_status: "closed" }).eq("id", conversation.id);
      } else if (["ai_follow_up", "ai_remarketing", "ai_scheduling"].includes(job.job_type)) {
        const enabled = job.job_type === "ai_follow_up" ? instance.ai_follow_up_enabled
          : job.job_type === "ai_remarketing" ? instance.ai_remarketing_enabled : instance.ai_scheduling_enabled;
        if (!instance.ai_enabled || !enabled) throw new Error("Automação de IA desativada");
        const { data: history } = await admin.from("whatsapp_messages").select("direction,body,caption,sent_by_name,message_timestamp")
          .eq("conversation_id", conversation.id).order("message_timestamp", { ascending: false }).limit(12);
        const objective = job.job_type === "ai_remarketing"
          ? "Crie uma única mensagem curta e não agressiva de remarketing. Respeite consentimento e ofereça saída fácil."
          : job.job_type === "ai_scheduling"
            ? "Ajude a coletar data, horário e assunto do agendamento. Se faltarem dados, faça uma única pergunta objetiva; não confirme disponibilidade."
            : "Crie uma única mensagem curta de follow-up para WhatsApp.";
        sentText = await grokText([
          { role: "system", content: String(instance.ai_system_prompt) },
          { role: "user", content: `${objective} Não invente dados. Histórico:\n${JSON.stringify((history || []).reverse())}` },
        ], String(instance.ai_model || "grok-4.7"), String(conversation.id));
        await sendText(String(instance.instance_name), phone, sentText);
        if (job.job_type === "ai_remarketing" && conversation.contact_id) {
          await admin.from("whatsapp_contacts").update({ last_remarketing_at: new Date().toISOString() }).eq("id", conversation.contact_id);
        }
        if (job.job_type === "ai_scheduling") {
          const { data: admins } = await admin.from("users").select("id").eq("user_type", "admin").limit(20);
          const recipients = new Set((admins || []).map((item) => item.id));
          if (conversation.assigned_to) recipients.add(String(conversation.assigned_to));
          if (recipients.size) await admin.from("notifications").insert([...recipients].map((user_id) => ({
            user_id, title: "Solicitação de agendamento no WhatsApp", message: String(conversation.display_name || phone),
            type: "whatsapp_scheduling", data: { conversation_id: conversation.id },
          })));
        }
      }
      const completedAt = new Date().toISOString();
      if (sentText) await admin.from("whatsapp_messages").insert({
        instance_id: conversation.instance_id, conversation_id: conversation.id,
        evolution_message_id: `automation:${job.id}`, remote_jid: conversation.remote_jid,
        direction: "outbound", message_type: "text", body: sentText, delivery_status: "sent",
        sent_by_name: job.job_type.startsWith("ai_") ? "Automação Grok" : "Automação", message_timestamp: completedAt,
        metadata: { automation: job.job_type, job_id: job.id },
      });
      await admin.from("whatsapp_conversations").update({ unanswered_handled_at: completedAt }).eq("id", conversation.id);
      await admin.from("whatsapp_automation_jobs").update({ status: "completed", completed_at: completedAt }).eq("id", job.id);
      await admin.from("whatsapp_audit_logs").insert({ action: `automation.${job.job_type}`, entity_type: "conversation", entity_id: String(conversation.id), details: { job_id: job.id } });
    } catch (error) {
      await admin.from("whatsapp_automation_jobs").update({
        status: job.attempts + 1 >= 3 ? "failed" : "pending",
        scheduled_for: new Date(Date.now() + 5 * 60_000).toISOString(),
        last_error: error instanceof Error ? error.message.slice(0, 500) : "Erro desconhecido",
      }).eq("id", job.id);
    }
  }
  return new Response(JSON.stringify({ ok: true, queued, processed: jobs?.length || 0 }), { headers: { "Content-Type": "application/json" } });
});
