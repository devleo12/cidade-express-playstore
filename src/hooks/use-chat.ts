import { useState, useEffect, useRef, useCallback } from 'react';
import chatService, { ChatMessage } from '@/services/chatService';
import { useAuth } from '@/lib/auth-context';
import type { ConversationAttachment } from '@/services/conversationAttachmentService';

export function useChat(orderId: string | undefined) {
  const { user, role } = useAuth();
  const [messages, setMessages]   = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [unread, setUnread]       = useState(0);
  const unsubRef = useRef<(() => void) | null>(null);

  // Carregar mensagens existentes
  const load = useCallback(async () => {
    if (!orderId) return;
    setIsLoading(true);
    try {
      const msgs = await chatService.getMessages(orderId);
      setMessages(msgs);
      // Marcar todas como lidas ao abrir
      await chatService.markAsRead(orderId);
      setUnread(0);
    } catch (err) {
      console.error('[useChat] load error:', err);
    } finally {
      setIsLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    load();

    if (!orderId) return;
    const syncTimer = window.setInterval(() => void load(), 15000);

    // Subscrever ao Realtime
    unsubRef.current = chatService.subscribeToOrder(orderId, (msg) => {
      setMessages(prev => {
        // Evitar duplicatas
        if (prev.some(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      // Se a mensagem não foi enviada por mim, incrementar não lidas
      if (msg.sender_id !== user?.id) {
        setUnread(n => n + 1);
        // Marcar como lida automaticamente se o chat estiver aberto
        chatService.markAsRead(orderId).catch(() => null);
      }
    });

    return () => { window.clearInterval(syncTimer); unsubRef.current?.(); };
  }, [orderId, user?.id]);

  const sendMessage = useCallback(async (text: string, attachment?: ConversationAttachment) => {
    if (!orderId || (!text.trim() && !attachment) || !role) return;

    const senderRole =
      role === 'company' ? 'company' :
      role === 'courier' ? 'courier' :
      role === 'admin'   ? 'admin'   : 'client';

    setIsSending(true);
    try {
      await chatService.sendMessage({ orderId, message: text, senderRole, attachment });
    } catch (err) {
      console.error('[useChat] send error:', err);
      throw err;
    } finally {
      setIsSending(false);
    }
  }, [orderId, role]);

  return { messages, isLoading, isSending, unread, sendMessage, reload: load };
}
