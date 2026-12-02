import { supabase } from "@/integrations/supabase/client";

export interface WhatsAppContact {
  id: string;
  phone_number: string;
  display_name: string | null;
  push_name: string | null;
  notes: string;
  tags: string[];
  marketing_opt_in: boolean;
}

export interface WhatsAppConversation {
  id: string;
  contact_id: string | null;
  remote_jid: string;
  display_name: string | null;
  crm_status: "open" | "pending" | "closed";
  crm_stage: "new" | "in_progress" | "waiting_customer" | "follow_up" | "won" | "closed";
  kanban_visible: boolean;
  priority: 0 | 1 | 2 | 3;
  follow_up_at: string | null;
  assigned_to: string | null;
  unread_count: number;
  last_message_preview: string | null;
  last_message_at: string | null;
  whatsapp_contacts: WhatsAppContact | null;
}

export interface WhatsAppMessage {
  id: string;
  evolution_message_id: string;
  direction: "inbound" | "outbound";
  message_type: "text" | "image" | "audio" | "video" | "document" | "sticker" | "contact" | "location" | "unknown";
  body: string | null;
  caption: string | null;
  media_path: string | null;
  mime_type: string | null;
  file_name: string | null;
  delivery_status: "queued" | "sent" | "delivered" | "read" | "failed" | "deleted";
  sent_by: string | null;
  sent_by_name: string | null;
  message_timestamp: string;
}

export interface BusinessDay {
  enabled: boolean;
  start: string;
  end: string;
  lunch_enabled?: boolean;
  lunch_start?: string;
  lunch_end?: string;
}

export interface WhatsAppSettings {
  show_sender_name: boolean;
  outside_hours_enabled: boolean;
  outside_hours_message: string;
  business_timezone: string;
  business_hours: Record<string, BusinessDay>;
  lunch_enabled: boolean;
  lunch_message: string;
  unanswered_enabled: boolean;
  unanswered_minutes: number;
  unanswered_action: "notify" | "close" | "ai_follow_up";
  unanswered_message: string;
  document_trigger_enabled: boolean;
  ai_enabled: boolean;
  ai_model: string;
  ai_follow_up_enabled: boolean;
  ai_remarketing_enabled: boolean;
  remarketing_after_days: number;
  ai_scheduling_enabled: boolean;
  ai_system_prompt: string;
}

export interface WhatsAppAdminRequest {
  id: string;
  request_type: "block_contact" | "unblock_contact" | "delete_conversation";
  conversation_id: string | null;
  contact_id: string | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  resolution_note: string | null;
  created_at: string;
}

export interface WhatsAppDocument { id: string; name: string; description: string; file_name: string; mime_type: string; trigger_keywords: string[]; active: boolean; created_at: string }

export async function whatsappAction<T = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.functions.invoke("whatsapp", { body });
  if (error) {
    let message = "Não foi possível concluir a operação no WhatsApp.";
    try {
      const detail = await (error.context as Response).json();
      if (detail.error) message = detail.error;
    } catch {
      /* Response did not include JSON. */
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export async function loadConversations(search = "") {
  let query = supabase
    .from("whatsapp_conversations")
    .select("id,contact_id,remote_jid,display_name,crm_status,crm_stage,kanban_visible,priority,follow_up_at,assigned_to,unread_count,last_message_preview,last_message_at,whatsapp_contacts(id,phone_number,display_name,push_name,notes,tags,marketing_opt_in)")
    .is("deleted_at", null)
    .neq("crm_status", "closed")
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(100);
  if (search.trim()) query = query.ilike("display_name", `%${search.trim().slice(0, 80)}%`);
  const { data, error } = await query;
  if (error) throw new Error("Não foi possível carregar as conversas.");
  return (data || []) as unknown as WhatsAppConversation[];
}

export async function loadMessages(conversationId: string, before?: string) {
  let query = supabase
    .from("whatsapp_messages")
    .select("id,evolution_message_id,direction,message_type,body,caption,media_path,mime_type,file_name,delivery_status,sent_by,sent_by_name,message_timestamp")
    .eq("conversation_id", conversationId)
    .order("message_timestamp", { ascending: false })
    .limit(100);
  if (before) query = query.lt("message_timestamp", before);
  const { data, error } = await query;
  if (error) throw new Error("Não foi possível carregar o histórico.");
  return ((data || []) as WhatsAppMessage[]).reverse();
}

export async function signedMediaUrl(path: string) {
  const { data, error } = await supabase.storage.from("whatsapp-media").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export function fileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}
