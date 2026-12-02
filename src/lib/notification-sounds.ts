import { Capacitor } from '@capacitor/core';
/** Sons personalizados fornecidos pelo Cidade Express. Arquivos servidos localmente pela aplicação. */
export type AppSound =
  | 'courier-delivery' | 'store-message' | 'store-new-order'
  | 'store-order-updated' | 'store-order-cancelled' | 'store-order-completed'
  | 'customer-notification'
  // Aliases de compatibilidade com chamadas antigas da UI:
  | 'message' | 'order' | 'status' | 'delivery' | 'success' | 'alert';

const STORAGE_KEY = 'cidade-express:notification-sounds';
const PATH = '/notification-sounds/';
const FILES = {
  'courier-delivery': 'courier-delivery.mp3',
  'store-message': 'store-message.mp3',
  'store-new-order': 'store-new-order.mp3',
  'store-order-updated': 'store-order-updated.mp3',
  'store-order-cancelled': 'store-order-cancelled.mp3',
  'store-order-completed': 'store-order-completed.mp3',
  'customer-notification': 'customer-notification.mp3',
} as const;

type FileSound = keyof typeof FILES;
const alias: Record<Exclude<AppSound, FileSound>, FileSound> = {
  message: 'store-message',
  order: 'store-new-order',
  status: 'store-order-updated',
  delivery: 'courier-delivery',
  success: 'store-order-completed',
  alert: 'store-order-cancelled',
};

const players = new Map<FileSound, HTMLAudioElement>();
let lastPlayedAt = 0;
let current: HTMLAudioElement | null = null;
let unlocked = false;

export function notificationSoundsEnabled(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) !== 'off'; } catch { return true; }
}
export function setNotificationSoundsEnabled(enabled: boolean): void {
  try { localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off'); } catch { /* armazenamento bloqueado */ }
  if (!enabled) { current?.pause(); current = null; }
}

function playerFor(sound: FileSound): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  let player = players.get(sound);
  if (!player) {
    player = new Audio(`${PATH}${FILES[sound]}`);
    player.preload = 'auto';
    player.volume = 0.85;
    players.set(sound, player);
  }
  return player;
}

/** O navegador pode exigir interação do usuário antes de reproduzir áudio. */
export async function unlockNotificationSounds(): Promise<boolean> {
  if (typeof window === 'undefined' || !notificationSoundsEnabled()) return false;
  // A interação do usuário é suficiente para habilitar reprodução. Não tocamos som de teste
  // automaticamente ao abrir a página, para não incomodar ao fazer login.
  unlocked = true;
  for (const file of Object.keys(FILES) as FileSound[]) playerFor(file)?.load();
  return true;
}
export function installNotificationSoundUnlock(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const unlock = () => { void unlockNotificationSounds(); };
  window.addEventListener('pointerdown', unlock, { once: true, capture: true });
  window.addEventListener('keydown', unlock, { once: true, capture: true });
  return () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
}

export async function playNotificationSound(sound: AppSound, force = false): Promise<boolean> {
  if (!notificationSoundsEnabled()) return false;
  // O FCM nativo já emite o som dos canais Android; não repetir pelo WebView.
  if (Capacitor.getPlatform() === 'android') return false;
  const now = Date.now();
  // Mensagens duplicadas (Realtime, reconexão e polling) não podem produzir múltiplos toques.
  if (!force && now - lastPlayedAt < 1000) return false;
  const file: FileSound = sound in FILES ? sound as FileSound : alias[sound as keyof typeof alias];
  const next = playerFor(file);
  if (!next) return false;
  if (!unlocked && !force) return false;
  lastPlayedAt = now;
  try {
    if (current && current !== next) { current.pause(); current.currentTime = 0; }
    next.pause();
    next.currentTime = 0;
    await next.play();
    current = next;
    return true;
  } catch {
    // Autoplay bloqueado, arquivo ausente ou aba suspensa: manter o alerta visual.
    // Nunca reproduzir um som genérico diferente do enviado pelo usuário.
    return false;
  }
}

/** Compatível com os tipos reais salvos no Supabase e com públicos diferentes. */
export function soundForNotificationType(type?: string | null, role?: string | null): FileSound {
  const t = String(type || '').toLowerCase();
  const r = String(role || '').toLowerCase();
  if (r === 'courier' || r === 'entregador' || r === 'driver' || t === 'delivery_available') return 'courier-delivery';
  if (r !== 'company' && r !== 'empresa' && r !== 'store' && r !== 'store_team' && r !== 'staff') return 'customer-notification';
  if (t === 'chat_message' || t.includes('message') || t.includes('mensagem')) return 'store-message';
  if (t.includes('cancel') || t.includes('refund') || t.includes('estorno')) return 'store-order-cancelled';
  if (t.includes('delivered') || t.includes('completed') || t.includes('concluid') || t.includes('finaliz')) return 'store-order-completed';
  if (t === 'order_received' || t === 'new_order' || t === 'payment_received' || t === 'payment_confirmed') return 'store-new-order';
  return 'store-order-updated';
}
