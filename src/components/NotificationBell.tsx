import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { openAndroidNotificationSoundSettings } from '@/lib/fcm-android';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, CheckCheck, Trash2, Package, Truck, DollarSign, Star, AlertCircle, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { useNotifications, Notification } from '@/hooks/use-notifications';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { notificationSoundsEnabled, playNotificationSound, setNotificationSoundsEnabled, unlockNotificationSounds, soundForNotificationType } from '@/lib/notification-sounds';
import { notificationRoute } from '@/lib/notification-route';

const ICONS: Record<string, React.ReactNode> = {
  order_received:     <Package className="h-4 w-4 text-primary" />,
  order_accepted:     <Check className="h-4 w-4 text-success" />,
  order_delivered:    <CheckCheck className="h-4 w-4 text-success" />,
  delivery_available: <Truck className="h-4 w-4 text-warning" />,
  delivery_accepted:  <Truck className="h-4 w-4 text-success" />,
  payment_received:   <DollarSign className="h-4 w-4 text-success" />,
  payment_failed:     <AlertCircle className="h-4 w-4 text-destructive" />,
  withdrawal_processing: <DollarSign className="h-4 w-4 text-primary" />,
  withdrawal_completed:  <DollarSign className="h-4 w-4 text-success" />,
  withdrawal_failed:     <AlertCircle className="h-4 w-4 text-destructive" />,
  withdrawal_rejected:   <AlertCircle className="h-4 w-4 text-destructive" />,
  review:             <Star className="h-4 w-4 text-warning" />,
};

function timeAgo(d: string) {
  const diff = Date.now() - new Date(d).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1)  return 'Agora';
  if (m < 60) return `${m}min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export function NotificationBell() {
  const { user, isAuthenticated, role } = useAuth();
  const navigate = useNavigate();
  const { notifications, unreadCount, markAsRead, markAllAsRead, deleteNotification } =
    useNotifications(user?.id, role);
  const [open, setOpen] = useState(false);
  const [soundsEnabled, setSoundsEnabled] = useState(notificationSoundsEnabled);

  const toggleSounds = async () => {
    if (Capacitor.getPlatform() === 'android') {
      await openAndroidNotificationSoundSettings().catch(console.warn);
      return;
    }
    const next = !soundsEnabled;
    setNotificationSoundsEnabled(next);
    setSoundsEnabled(next);
    if (next) {
      await unlockNotificationSounds();
      await playNotificationSound(soundForNotificationType('general', role), true);
    }
  };

  const openNotice = (n: Notification) => {
    if (!n.read) void markAsRead(n.id);
    const route = notificationRoute(n, role);
    if (route) {
      setOpen(false);
      navigate(route);
    }
  };
  if (!isAuthenticated) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative h-9 w-9">
          <Bell className="h-4.5 w-4.5" style={{width:18,height:18}} />
          {unreadCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-80 p-0" sideOffset={8}>
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <div>
            <p className="text-sm font-semibold">Notificações</p>
            {unreadCount > 0 && (
              <p className="text-xs text-muted-foreground">{unreadCount} não lida{unreadCount > 1 ? 's' : ''}</p>
            )}
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={toggleSounds}
              title={Capacitor.getPlatform() === 'android' ? 'Configurar os sons das notificações no Android' : soundsEnabled ? 'Desativar sons' : 'Ativar sons'}>
              {soundsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </Button>
            {unreadCount > 0 && (
              <Button variant="ghost" size="sm" className="h-7 text-xs text-primary" onClick={markAllAsRead}>
                Marcar todas
              </Button>
            )}
          </div>
        </div>

        {/* List */}
        <ScrollArea className="max-h-80">
          {notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Bell className="h-8 w-8 text-muted-foreground/30 mb-2" />
              <p className="text-sm text-muted-foreground">Sem notificações</p>
            </div>
          ) : (
            <div>
              {notifications.map((n, i) => (
                <div key={n.id}>
                  <div
                    className={cn(
                      'flex items-start gap-3 px-4 py-3 hover:bg-secondary/50 transition-colors cursor-pointer',
                      !n.read && 'bg-primary/5'
                    )}
                    onClick={() => openNotice(n)}
                  >
                    <div className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-full mt-0.5',
                      !n.read ? 'bg-primary/10' : 'bg-muted'
                    )}>
                      {ICONS[n.type] || <Bell className="h-4 w-4 text-muted-foreground" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={cn('text-xs leading-tight', !n.read ? 'font-semibold' : 'font-medium')}>
                        {n.title}
                      </p>
                      {n.message && (
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{n.message}</p>
                      )}
                      <p className="text-[10px] text-muted-foreground/60 mt-1">{timeAgo(n.created_at)}</p>
                    </div>
                    <button
                      onClick={e => { e.stopPropagation(); deleteNotification(n.id); }}
                      className="shrink-0 text-muted-foreground/40 hover:text-destructive transition-colors mt-0.5"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {i < notifications.length - 1 && <Separator className="opacity-50" />}
                </div>
              ))}
            </div>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
