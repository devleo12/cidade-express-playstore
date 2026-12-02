import { Capacitor, registerPlugin } from '@capacitor/core';
import { supabase } from '@/integrations/supabase/client';

interface FCMBridge {
  getToken(): Promise<{ token: string }>;
  checkNotifications(): Promise<{ granted: boolean }>;
  requestNotifications(): Promise<{ granted: boolean }>;
  markEnabled(options: { enabled: boolean }): Promise<void>;
  openNotificationSettings(): Promise<void>;
}
const native = registerPlugin<FCMBridge>('FCMBridge');
const STORAGE_KEY = 'ce_android_fcm_permission_prompted';

export async function syncAndroidFcmToken(userId: string, askPermission = false): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return false;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.id !== userId) return false;
  const permission = askPermission
    ? await native.requestNotifications()
    : await native.checkNotifications();
  if (!permission.granted) return false;
  localStorage.setItem(STORAGE_KEY, '1');
  const { token } = await native.getToken();
  if (!token) return false;
  const { error } = await supabase.rpc('ce_register_fcm_token', {
    p_token: token,
    p_platform: 'android',
  });
  if (error) { console.error('[FCM] Token not persisted', error.code, error.message); throw new Error('Permissão concedida, mas o token FCM não foi salvo no Supabase: ' + error.message); }
  await native.markEnabled({ enabled: true });
  return true;
}

export async function disableAndroidFcmToken(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;
  try {
    const { token } = await native.getToken();
    await supabase.from('fcm_device_tokens').delete().eq('token', token);
    await native.markEnabled({ enabled: false });
  } catch (error) {
    console.warn('[FCM] Falha ao desconectar token', error);
  }
}

/** User-initiated pre-login request. Token association occurs after authentication. */
export async function requestAndroidNotificationPermission(): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android') return false;
  const permission = await native.requestNotifications();
  return permission.granted;
}

/** Native notification channels have system-controlled sounds. */
export async function openAndroidNotificationSoundSettings(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;
  await native.openNotificationSettings();
}
