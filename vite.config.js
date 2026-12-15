import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
    server: {
        port: 5173,
        proxy: {
            '/api': 'http://127.0.0.1:3011',
            '/media': 'http://127.0.0.1:3011',
            '/ws': {
                target: 'ws://127.0.0.1:3011',
                ws: true,
            },
        },
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        // 单页应用在首次访问时就完整下载所有页面与逻辑，因此不拆包；放宽体积警告阈值。
        chunkSizeWarningLimit: 1200,
    },
});
