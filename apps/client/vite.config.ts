import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // TTT_SERVER_PORT / TTT_CLIENT_PORT (env or .env.<mode>) let a second checkout run beside the
  // default 3000/5173: `pnpm dev:alt` uses `--mode alt` (.env.alt → server on 3001).
  const env = { ...loadEnv(mode, process.cwd(), 'TTT_'), ...process.env };
  const serverPort = env.TTT_SERVER_PORT ?? '3000';
  const clientPort = Number(env.TTT_CLIENT_PORT ?? 5173);

  return {
    plugins: [svelte()],
    server: {
      port: clientPort,
      strictPort: true,
      proxy: {
        '/socket.io': { target: `http://localhost:${serverPort}`, ws: true },
      },
    },
  };
});
