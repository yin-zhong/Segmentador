// vite.config.ts
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'P_')

  return {
    plugins: [react()],
    resolve: {
      alias: { '@': path.resolve(__dirname, 'src') },
    },
    define: {
      'import.meta.env.P_API_URL': JSON.stringify(env.P_API_URL || ''),
      'import.meta.env.P_BEARER_TOKEN': JSON.stringify(env.P_BEARER_TOKEN || ''),
    },
    server: {
      proxy: {
        // Todas las llamadas que comiencen con /magento irán al backend
        '/magento': {
          target: env.P_API_URL,           // <-- ej: https://tu-dominio.com
          changeOrigin: true,
          secure: false,                   // si tu TLS es self-signed en dev
          rewrite: (p) => p.replace(/^\/magento/, ''), // quita el prefijo
          headers: {
            // Inyectamos el Bearer para no exponerlo en el código de la página
            Authorization: `Bearer ${env.P_BEARER_TOKEN || ''}`,
          },
        },
      },
    },
  }
})
