/**
 * chatService — Chat interno por pedido
 * Participantes: cliente, empresa, entregador
 * Realtime via Supabase channels
 */

import { supabase } from '@/integrations/supabase/client';
import type { ConversationAttachment } from '@/services/conversationAttachmentService';

export interface ChatMessage {
  id: string;
  order_id: string;
  sender_id: string;
  sender_role: 'client' | 'company' | 'courier' | 'admin' | 'system';
  message: string;
  message_type: 'text' | 'system';
  read_by: string[];
  created_at: string;
  sender?: { name: string };
  attachment_path?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  attachment_size?: number | null;
}

export interface SendMessageData {
  orderId: string;
  message: string;
  senderRole: 'client' | 'company' | 'courier' | 'admin';
  attachment?: ConversationAttachment;
}

class ChatService {

  // ── Buscar mensagens de um pedido ────────────────────────────────────────

  async getMessages(orderId: string): Promise<ChatMessage[]> {
    const { data, error } = await supabase
      .from('order_messages')
      .select('*, sender:users!sender_id(name)')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true });

    if (error) throw error;
    const orderMessages = (data || []) as ChatMessage[];
    // Merge the direct client-store conversation for CLIENT or STORE OWNER only.
    // Couriers still only see order_messages, never private pre-purchase messages.
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return orderMessages;
      const { data: order } = await supabase.from('orders').select('company_id,client_id').eq('id',orderId).maybeSingle();
      if (!order) return orderMessages;
      const { data: company } = await supabase.from('order_companies').select('owner_id').eq('id',order.company_id).maybeSingle();
      if (user.id !== order.client_id && user.id !== company?.owner_id) return orderMessages;
      const { data: thread } = await supabase.from('ce_direct_threads').select('id').eq('company_id',order.company_id).eq('client_id',order.client_id).maybeSingle();
      if (!thread) return orderMessages;
      const { data: direct } = await supabase.from('ce_direct_messages')
        .select('id,sender_id,body,created_at,order_id,source_order_message_id,attachment_path,attachment_name,attachment_type,attachment_size')
        .eq('thread_id',thread.id).order('created_at',{ascending:true}).limit(200);
      const existingOrderMessageIds = new Set(orderMessages.map(m=>m.id));
      const extras: ChatMessage[] = (direct || []).filter(m=>!m.source_order_message_id || !existingOrderMessageIds.has(m.source_order_message_id))
        .map(m=>({
          id:m.id,order_id:m.order_id || orderId,sender_id:m.sender_id,
          sender_role:m.sender_id===order.client_id?'client':'company',
          message:m.body,message_type:'text',read_by:[],created_at:m.created_at,
          attachment_path:m.attachment_path,attachment_name:m.attachment_name,
          attachment_type:m.attachment_type,attachment_size:m.attachment_size,
        } as ChatMessage));
      return [...orderMessages,...extras].sort((x,y)=>x.created_at.localeCompare(y.created_at));
    } catch (e) { console.warn('[Chat] Could not merge the unified thread',e); return orderMessages; }
  }

  // ── Enviar mensagem ──────────────────────────────────────────────────────

  async sendMessage(data: SendMessageData): Promise<ChatMessage> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Não autenticado');

    const { data: msg, error } = await supabase
      .from('order_messages')
      .insert({
        order_id:     data.orderId,
        sender_id:    user.id,
        sender_role:  data.senderRole,
        message:      data.message.trim() || (data.attachment ? `Anexo: ${data.attachment.attachment_name}` : ''),
        message_type: 'text',
        read_by:      [user.id],
        ...(data.attachment || {}),
      })
      .select('*, sender:users!sender_id(name)')
      .single();

    if (error) throw error;

    // Notificação é criada por trigger no Supabase, com permissão de servidor.
    return msg as ChatMessage;
  }

  // ── Inserir mensagem de sistema (ex: "Pedido aceito") ───────────────────

  async sendSystemMessage(orderId: string, message: string): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    await supabase.from('order_messages').insert({
      order_id:     orderId,
      sender_id:    user.id,
      sender_role:  'system',
      message,
      message_type: 'system',
      read_by:      [],
    });
  }

  // ── Marcar mensagens como lidas ──────────────────────────────────────────

  async markAsRead(orderId: string): Promise<void> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // Buscar mensagens não lidas por este usuário
    const { data: unread } = await supabase
      .from('order_messages')
      .select('id, read_by')
      .eq('order_id', orderId)
      .not('read_by', 'cs', `{${user.id}}`);

    if (!unread?.length) return;

    // Atualizar cada mensagem adicionando o userId ao array read_by
    await Promise.all(
      unread.map(msg =>
        supabase
          .from('order_messages')
          .update({ read_by: [...(msg.read_by || []), user.id] })
          .eq('id', msg.id)
      )
    );
  }

  // ── Contar não lidas ─────────────────────────────────────────────────────

  async getUnreadCount(orderId: string): Promise<number> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return 0;

    const { count } = await supabase
      .from('order_messages')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', orderId)
      .not('read_by', 'cs', `{${user.id}}`);

    return count || 0;
  }

  // ── Notificar participantes via notifications ────────────────────────────

  private async notifyParticipants(
    orderId: string,
    senderId: string,
    message: string,
    senderRole: string
  ): Promise<void> {
    const { data: order } = await supabase
      .from('orders')
      .select('client_id, courier_id, company_id')
      .eq('id', orderId)
      .single();

    if (!order) return;

    const senderLabel =
      senderRole === 'client'  ? 'Cliente' :
      senderRole === 'company' ? 'Loja'    :
      senderRole === 'courier' ? 'Entregador' : 'Sistema';

    const preview = message.length > 60 ? message.slice(0, 60) + '…' : message;
    const notif = {
      title:   `💬 ${senderLabel} enviou uma mensagem`,
      message: preview,
      type:    'chat_message',
      data:    { orderId, senderRole },
    };

    // Destinatários = todos menos quem enviou
    const targets: string[] = [];

    if (order.client_id && order.client_id !== senderId) {
      targets.push(order.client_id);
    }

    if (order.courier_id) {
      const { data: courier } = await supabase
        .from('order_couriers').select('user_id').eq('id', order.courier_id).single();
      if (courier?.user_id && courier.user_id !== senderId) {
        targets.push(courier.user_id);
      }
    }

    if (order.company_id) {
      const { data: company } = await supabase
        .from('order_companies').select('owner_id').eq('id', order.company_id).single();
      if (company?.owner_id && company.owner_id !== senderId) {
        targets.push(company.owner_id);
      }
    }

    if (!targets.length) return;

    await supabase.from('notifications').insert(
      targets.map(userId => ({ user_id: userId, ...notif }))
    );
  }

  // ── Subscrição Realtime ──────────────────────────────────────────────────

  subscribeToOrder(
    orderId: string,
    onMessage: (msg: ChatMessage) => void
  ): () => void {
    const channel = supabase
      .channel(`chat:${orderId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'order_messages', filter: `order_id=eq.${orderId}` },
        async (payload) => {
          // Buscar dados do remetente
          const { data: full } = await supabase
            .from('order_messages')
            .select('*, sender:users!sender_id(name)')
            .eq('id', payload.new.id)
            .single();
          if (full) onMessage(full as ChatMessage);
        }
      )
      .subscribe();

    return () => supabase.removeChannel(channel);
  }
}

export default new ChatService();
