import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev, proxy API + websocket traffic to the Node server so everything is same-origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
      '/socket.io': { target: 'http://localhost:3001', ws: true },
    },
  },
});
