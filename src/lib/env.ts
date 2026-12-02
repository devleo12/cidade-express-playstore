/**
 * Sistema de configuração de ambiente
 *
 * Todas as variáveis de ambiente devem começar com VITE_ para serem
 * expostas ao código do frontend pelo Vite.
 *
 * Uso: import { env } from '@/lib/env';
 *      env.SUPABASE_URL
 *      env.isProduction
 *      etc.
 */

export const env = {
  // Ambiente
  APP_ENV: import.meta.env.VITE_APP_ENV || 'development',
  
  // Modo de Testes
  TEST_MODE: import.meta.env.VITE_TEST_MODE === 'true',
  
  // Supabase (único backend)
  SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL || window.__CIDADE_EXPRESS_CONFIG__?.SUPABASE_URL || '',
  SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY || window.__CIDADE_EXPRESS_CONFIG__?.SUPABASE_PUBLISHABLE_KEY || '',
  
  // Maps
  MAPS_API_KEY: import.meta.env.VITE_MAPS_API_KEY || '',
  MAPS_API_KEY_ANDROID: import.meta.env.VITE_MAPS_API_KEY_ANDROID || '',
  
  // Pagamentos (usando Asaas via Supabase)
  PAYMENT_PROVIDER: import.meta.env.VITE_PAYMENT_PROVIDER || 'asaas',
  
  // Features
  ENABLE_ANALYTICS: import.meta.env.VITE_ENABLE_ANALYTICS === 'true',
  ENABLE_DEBUG: import.meta.env.VITE_ENABLE_DEBUG === 'true',
} as const;

// Type-safe helpers
export const isDevelopment = env.APP_ENV === 'development';
export const isStaging = env.APP_ENV === 'staging';
export const isProduction = env.APP_ENV === 'production';

// Log em desenvolvimento
if (isDevelopment && env.ENABLE_DEBUG) {
  console.log(`[ENV] Ambiente: ${env.APP_ENV}`);
  console.log(`[ENV] Modo de Testes: ${env.TEST_MODE ? 'ATIVADO' : 'desativado'}`);
  console.log(`[ENV] Supabase URL: ${env.SUPABASE_URL ? 'Configurado' : 'Não configurado'}`);
  console.log(`[ENV] Payment Provider: ${env.PAYMENT_PROVIDER}`);
}
