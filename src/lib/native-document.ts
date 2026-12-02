import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';

const PUBLIC_DOCUMENT = /^\/documentos\/cidade-express-[a-z-]+\.pdf$/;
const APP_ORIGIN = 'https://www.cidadeexpress.com.br';

/** Opens vetted public PDFs externally in native builds; web keeps normal downloads. */
export async function openNativeDocument(documentPath: string): Promise<boolean> {
  if (!PUBLIC_DOCUMENT.test(documentPath)) {
    throw new Error('Documento público inválido');
  }
  if (!Capacitor.isNativePlatform()) return false;

  await Browser.open({
    url: `${APP_ORIGIN}${documentPath}`,
    toolbarColor: '#1A1A2E',
  });
  return true;
}
