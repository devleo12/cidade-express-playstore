const RELOAD_KEY = 'cidade-express:frontend-recovery';
const RELOAD_WINDOW_MS = 60_000;

const recoverableMessages = [
  'failed to fetch dynamically imported module',
  'error loading dynamically imported module',
  'loading chunk',
  'chunkloaderror',
  'importing a module script failed',
  "failed to execute 'removechild' on 'node'",
  'useauth must be used within an authprovider',
];

export function recoverFromStaleFrontend(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '');
  const isRecoverable = recoverableMessages.some(fragment => message.toLowerCase().includes(fragment));

  if (!isRecoverable) return false;

  const now = Date.now();
  const previous = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
  if (now - previous < RELOAD_WINDOW_MS) return false;

  sessionStorage.setItem(RELOAD_KEY, String(now));
  // Um reload simples pode reutilizar o mesmo index.html armazenado por
  // navegador/proxy e apontar novamente para chunks removidos no deploy.
  // O parametro temporario obriga a revalidacao do documento de entrada.
  const freshUrl = new URL(window.location.href);
  freshUrl.searchParams.set('__ce_refresh', String(now));
  window.location.replace(freshUrl.toString());
  return true;
}
