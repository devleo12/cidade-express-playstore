const RECOVERY_STORAGE_KEY = 'cidade-express-password-recovery';
const RECOVERY_MAX_AGE_MS = 60 * 60 * 1000;

type RecoveryIntent = {
  createdAt: number;
  userId?: string;
};

export function hasPasswordRecoveryParameters(value: string) {
  try {
    const url = new URL(value, 'https://cidade-express.invalid');
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    const type = url.searchParams.get('type') || hash.get('type');
    return type === 'recovery' || (
      url.pathname.endsWith('/reset-password') && (
        url.searchParams.has('code') ||
        (hash.has('access_token') && hash.has('refresh_token'))
      )
    );
  } catch {
    return false;
  }
}

export function markPasswordRecovery(userId?: string) {
  if (typeof window === 'undefined') return;
  const intent: RecoveryIntent = { createdAt: Date.now(), userId };
  window.sessionStorage.setItem(RECOVERY_STORAGE_KEY, JSON.stringify(intent));
}

export function hasPasswordRecoveryIntent(userId?: string) {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(RECOVERY_STORAGE_KEY);
    if (!raw) return false;
    const intent = JSON.parse(raw) as RecoveryIntent;
    if (!intent.createdAt || Date.now() - intent.createdAt > RECOVERY_MAX_AGE_MS) {
      clearPasswordRecoveryIntent();
      return false;
    }
    return !intent.userId || !userId || intent.userId === userId;
  } catch {
    clearPasswordRecoveryIntent();
    return false;
  }
}

export function clearPasswordRecoveryIntent() {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(RECOVERY_STORAGE_KEY);
}
