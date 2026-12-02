import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

const APP_HOSTS = new Set(['www.cidadeexpress.com.br']);

/** Integra links HTTPS do domínio com o roteamento da aplicação instalada. */
export function initializeNativeApp(): void {
  if (!Capacitor.isNativePlatform()) return;

  void CapacitorApp.addListener('appUrlOpen', ({ url }) => {
    try {
      const target = new URL(url);
      if (!APP_HOSTS.has(target.hostname)) return;

      const route = `${target.pathname}${target.search}${target.hash}`;
      window.history.pushState({}, '', route || '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {
      // Ignora intents malformadas recebidas de outros aplicativos.
    }
  });

  void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack || window.history.length > 1) {
      window.history.back();
      return;
    }

    void CapacitorApp.exitApp();
  });
}
