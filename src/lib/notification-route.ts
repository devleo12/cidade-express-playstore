type NotificationLike = { type?: string | null; data?: Record<string, unknown> | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedExplicitRoute = /^\/(?:support(?:\/[0-9a-f-]{36})?|messages(?:\?thread=[0-9a-f-]{36})?|team\/whatsapp(?:\?conversation=[0-9a-f-]{36})?|wallet|profile|orders(?:\/[0-9a-f-]{36})?|business\/orders(?:\/[0-9a-f-]{36})?|business\/integrations|admin\/orders(?:\/[0-9a-f-]{36})?|driver\/deliveries|support\/developer)$/i;

function id(data: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) if (typeof data[key] === 'string' && UUID.test(data[key] as string)) return data[key] as string;
  return null;
}

export function notificationRoute(notification: NotificationLike, role: string | null): string | null {
  const data = notification.data || {};
  const type = String(notification.type || '').toLowerCase();
  const threadId = id(data, 'threadId', 'thread_id');
  const ticketId = id(data, 'ticketId', 'ticket_id', 'supportTicketId', 'support_ticket_id');
  const orderId = id(data, 'orderId', 'order_id', 'pedidoId', 'pedido_id');
  const conversationId = id(data, 'conversationId', 'conversation_id');

  if (type.includes('whatsapp')) return conversationId ? `/team/whatsapp?conversation=${encodeURIComponent(conversationId)}` : '/team/whatsapp';
  if (threadId) return `/messages?thread=${encodeURIComponent(threadId)}`;
  if (ticketId) return `/support/${ticketId}`;
  if (type.includes('developer_api')) return '/support/developer';
  if (type.includes('support') || type.includes('ticket')) return '/support';
  if (type === 'delivery_available') return '/driver/deliveries';
  if (type.includes('chat') || type.includes('message')) {
    if (role === 'courier' && orderId) return '/driver/deliveries';
    if (role === 'admin' && orderId) return `/admin/orders/${orderId}`;
    return '/messages';
  }
  if (orderId) {
    if (role === 'company') return `/business/orders/${orderId}`;
    if (role === 'admin') return `/admin/orders/${orderId}`;
    if (role === 'courier') return '/driver/deliveries';
    return `/orders/${orderId}`;
  }
  if (type.includes('withdrawal')) return '/wallet';
  if (type.includes('order')) return role === 'company' ? '/business/orders' : role === 'admin' ? '/admin/orders' : '/orders';
  if (type.includes('delivery')) return role === 'courier' ? '/driver/deliveries' : role === 'company' ? '/business/orders' : '/orders';
  if (type.includes('payment')) return role === 'company' ? '/wallet' : '/orders';

  const explicit = typeof data.route === 'string' ? data.route : '';
  return allowedExplicitRoute.test(explicit) ? explicit : null;
}
