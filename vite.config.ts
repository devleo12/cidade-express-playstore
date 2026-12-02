import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // Definir variáveis de ambiente disponíveis
  envPrefix: ['VITE_', 'REACT_APP_'],
  
  // Build optimizations
  build: {
    // Em produção, criar source maps apenas se não for production
    sourcemap: mode !== 'production',
    
    // Otimizações de chunk
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@supabase')) return 'vendor-supabase';
          if (id.includes('@radix-ui')) return 'vendor-radix';
          if (id.includes('framer-motion')) return 'vendor-animation';
          if (id.includes('recharts') || id.includes('d3-')) return 'vendor-charts';
          if (id.includes('leaflet')) return 'vendor-maps';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('@tanstack')) return 'vendor-query';
          if (/[\\/]node_modules[\\/](?:\.pnpm[\\/])?(react|react-dom|react-router|react-router-dom|scheduler)@?/.test(id)) {
            return 'vendor-react';
          }
          return undefined;
        },
        // Nome dos chunks em produção
        chunkFileNames: mode === 'production' 
          ? 'assets/js/[name]-[hash].js' 
          : 'assets/js/[name].js',
        entryFileNames: mode === 'production' 
          ? 'assets/js/[name]-[hash].js' 
          : 'assets/js/[name].js',
      },
    },
  },
  
  // Definir modo explicitamente
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode),
  },
}));
