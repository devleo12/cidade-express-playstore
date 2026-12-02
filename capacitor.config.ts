import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Google Play ja registrou este identificador. O bundle id iOS permanece
  // configurado separadamente no projeto Xcode.
  appId: 'cidade.express',
  appName: 'Cidade Express',
  webDir: 'dist',
  server: {
    // Mantem o Turnstile no mesmo hostname HTTPS autorizado em producao,
    // sem exigir que o widget permita localhost.
    hostname: 'www.cidadeexpress.com.br',
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#1E3A5F',
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      // O splash nativo cobre apenas a inicialização do WebView. Em seguida,
      // a aplicação apresenta a animação da logo preservando a marca original.
      launchShowDuration: 650,
      launchAutoHide: true,
      backgroundColor: '#1E3A5FFF',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
  },
};

export default config;
