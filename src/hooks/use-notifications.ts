import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { installNotificationSoundUnlock, playNotificationSound, soundForNotificationType } from '@/lib/notification-sounds';

export interface Notification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: string;
  data?: Record<string, any>;
  read: boolean;
  created_at: string;
}

export interface NotificationPayload {
  title: string;
  message?: string;
  type?: string;
  data?: Record<string, any>;
}

export function useNotifications(userId?: string, role?: string | null) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const activeUserRef = useRef<string | undefined>(undefined);

  // Nunca reproduzir notificações anteriores ao primeiro carregamento/login.
  if (activeUserRef.current !== userId) {
    activeUserRef.current = userId;
    initializedRef.current = false;
    seenRef.current = new Set();
  }


  useEffect(() => installNotificationSoundUnlock(), []);

  const loadNotifications = useCallback(async () => {
    if (!userId) return;

    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('id,user_id,title,message,type,data,read,created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(30);

      if (error) {
        // Se a tabela não existir, não lançamos erro para não quebrar a UI
        if (error.code === 'PGRST204' || error.code === 'PGRST205') {
          console.warn('Tabela notifications ainda não foi criada no Supabase.');
          return;
        }
        throw error;
      }

      const fresh = data || [];
      if (initializedRef.current) {
        const unseen = fresh.filter(n => !seenRef.current.has(n.id));
        // Reconciliação após reconexão: um som por lote, não uma sequência de alertas.
        if (unseen.length) void playNotificationSound(soundForNotificationType(unseen[0].type, role));
      }
      for (const n of fresh) seenRef.current.add(n.id);
      if (seenRef.current.size > 300) seenRef.current = new Set(fresh.map(n => n.id));
      initializedRef.current = true;
      setNotifications(fresh);
      setUnreadCount((data || []).filter(n => !n.read).length);
    } catch (error) {
      console.error('Erro ao carregar notificações:', error);
    } finally {
      setIsLoading(false);
    }
  }, [userId, role]);

  // Inscrever para notificações em tempo real
  useEffect(() => {
    if (!userId) return;

    void loadNotifications();
    // Realtime pode falhar em dispositivos em economia de bateria; reconciliacao leve.
    const poll = window.setInterval(() => { if (!document.hidden) void loadNotifications(); }, 30000);
    const resume = () => { if (!document.hidden) void loadNotifications(); };
    document.addEventListener('visibilitychange', resume);

    // Remover canal anterior se existir
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
    }

    // O StrictMode pode desmontar/montar o componente rapidamente. Um nome
    // estável fazia o segundo efeito reutilizar um canal ainda em subscribe,
    // e o SDK rejeitava novos callbacks com "after subscribe()".
    const channel = supabase
      .channel(`notifications-realtime-${userId}-${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const newNotification = payload.new as Notification;
          if (seenRef.current.has(newNotification.id)) return;
          seenRef.current.add(newNotification.id);
          setNotifications(prev => [newNotification, ...prev]);
          setUnreadCount(prev => prev + 1);
          
          void playNotificationSound(soundForNotificationType(newNotification.type, role));

          if (newNotification.type === 'delivery_available') {
            window.dispatchEvent(new CustomEvent('cidade-express:delivery-available', { detail: newNotification.data || {} }));
          } else if (newNotification.type === 'chat_message') {
            window.dispatchEvent(new CustomEvent('cidade-express:chat-message', { detail: newNotification.data || {} }));
          } else if (newNotification.type?.startsWith('order_')) {
            window.dispatchEvent(new CustomEvent('cidade-express:order-update', { detail: newNotification.data || {} }));
          }

          const deliveryOffer = newNotification.type === 'delivery_available';
          toast(deliveryOffer ? `🛵 ${newNotification.title}` : newNotification.title, {
            description: newNotification.message,
            duration: deliveryOffer ? 15000 : 7000,
            id: newNotification.id, // Evita duplicatas
            className: deliveryOffer ? 'border-2 border-primary shadow-2xl' : undefined,
            action: deliveryOffer ? {
              label: 'Ver oferta',
              onClick: () => { window.location.href = '/driver/deliveries'; },
            } : undefined,
          });
        }
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR') {
          console.warn('[Notifications] canal realtime indisponível; mantendo atualização manual.');
        }
      });

    channelRef.current = channel;

    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', resume);
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [userId, role, loadNotifications]);

  const markAsRead = async (notificationId: string) => {
    try {
      await supabase
        .from('notifications')
        .update({ read: true })
        .eq('id', notificationId);

      setNotifications(prev =>
        prev.map(n => n.id === notificationId ? { ...n, read: true } : n)
      );
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch (error) {
      console.error('Erro ao marcar como lida:', error);
    }
  };

  const markAllAsRead = async () => {
    if (!userId) return;

    try {
      await supabase
        .from('notifications')
        .update({ read: true })
        .eq('user_id', userId)
        .eq('read', false);

      setNotifications(prev => prev.map(n => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch (error) {
      console.error('Erro ao marcar todas como lidas:', error);
    }
  };

  const deleteNotification = async (notificationId: string) => {
    try {
      const notification = notifications.find(n => n.id === notificationId);
      
      await supabase
        .from('notifications')
        .delete()
        .eq('id', notificationId);

      setNotifications(prev => prev.filter(n => n.id !== notificationId));
      
      if (notification && !notification.read) {
        setUnreadCount(prev => Math.max(0, prev - 1));
      }
    } catch (error) {
      console.error('Erro ao excluir notificação:', error);
    }
  };

  const clearAllNotifications = async () => {
    if (!userId) return;

    try {
      await supabase
        .from('notifications')
        .delete()
        .eq('user_id', userId);

      setNotifications([]);
      setUnreadCount(0);
    } catch (error) {
      console.error('Erro ao limpar notificações:', error);
    }
  };

  return {
    notifications,
    unreadCount,
    isLoading,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    clearAllNotifications,
    refresh: loadNotifications,
  };
}

// Função utilitária para criar notificações
export async function createNotification(
  userId: string,
  payload: NotificationPayload
): Promise<Notification | null> {
  try {
    const { data, error } = await supabase
      .from('notifications')
      .insert({
        user_id: userId,
        title: payload.title,
        message: payload.message,
        type: payload.type || 'general',
        data: payload.data || {},
        read: false,
      })
      .select()
      .single();

    if (error) throw error;
    return data;
  } catch (error) {
    console.error('Erro ao criar notificação:', error);
    return null;
  }
}
