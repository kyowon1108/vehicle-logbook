import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 개발 서버는 /api 요청을 로컬 Go 서버(8080)로 넘긴다.
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: { '/api': 'http://localhost:8080', '/uploads': 'http://localhost:8080' },
  },
  build: { outDir: 'dist' },
});
