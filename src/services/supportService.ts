import { supabase } from '@/integrations/supabase/client';
import type { ConversationAttachment } from '@/services/conversationAttachmentService';

export interface SupportTicketMessage {
  id: string;
  ticket_id: string;
  sender_id: string;
  sender_name: string | null;
  text: string;
  created_at: string;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
}

export interface SupportTicket {
  id: string;
  user_id: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  priority: 'low' | 'medium' | 'high';
  recipient_type: 'admin' | 'company';
  category: 'general' | 'developer_api_access';
  order_id: string | null;
  created_at: string;
  updated_at: string;
  messages?: SupportTicketMessage[];
}

const ticketFields = 'id,user_id,subject,message,status,priority,recipient_type,category,order_id,created_at,updated_at';

export const supportService = {
  async getTickets(): Promise<SupportTicket[]> {
    const { data, error } = await supabase.from('support_tickets')
      .select(ticketFields).order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []) as SupportTicket[];
  },

  async getMyTickets(): Promise<SupportTicket[]> {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    if (!user) return [];
    const { data, error } = await supabase.from('support_tickets')
      .select(ticketFields).eq('user_id', user.id).order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []) as SupportTicket[];
  },

  async getTicketById(id: string): Promise<SupportTicket | null> {
    const { data, error } = await supabase.from('support_tickets')
      .select(ticketFields).eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const { data: messages, error: messagesError } = await supabase
      .from('support_ticket_messages')
      .select('id,ticket_id,sender_id,sender_name,text,created_at,attachment_path,attachment_name,attachment_type,attachment_size')
      .eq('ticket_id', id).order('created_at', { ascending: true });
    if (messagesError) throw messagesError;
    return { ...data, messages: messages || [] } as SupportTicket;
  },

  async createTicket(input: { subject: string; message: string; recipientType: 'admin' | 'company'; orderId?: string }): Promise<SupportTicket> {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    if (!user) throw new Error('Entre na sua conta para abrir um chamado.');
    if (!input.subject.trim() || !input.message.trim()) throw new Error('Informe o assunto e a descrição.');
    if (input.recipientType === 'company' && !input.orderId) throw new Error('Selecione o pedido para falar com a loja.');
    const { data, error } = await supabase.from('support_tickets').insert({
      user_id: user.id,
      subject: input.subject.trim(),
      message: input.message.trim(),
      recipient_type: input.recipientType,
      order_id: input.orderId || null,
    }).select(ticketFields).single();
    if (error) throw error;
    return data as SupportTicket;
  },

  async reply(ticketId: string, message: string, attachment?: ConversationAttachment): Promise<void> {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    if (!user) throw new Error('Entre na sua conta para responder.');
    const { data: profile } = await supabase.from('users').select('name').eq('id', user.id).maybeSingle();
    const text = message.trim() || (attachment ? `Anexo: ${attachment.attachment_name}` : '');
    if (!text) throw new Error('Digite uma mensagem ou selecione um anexo.');
    const { error } = await supabase.from('support_ticket_messages').insert({
      ticket_id: ticketId,
      sender_id: user.id,
      sender_name: profile?.name || user.email || 'Usuário',
      text,
      ...(attachment || {}),
    });
    if (error) throw error;
  },

  async updateStatus(ticketId: string, status: SupportTicket['status']): Promise<void> {
    const { data, error } = await supabase.from('support_tickets')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', ticketId).select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Você não tem permissão para atualizar este chamado.');
  },
};
