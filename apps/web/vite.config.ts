import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "");
  const apiTarget = env.DEV_API_TARGET ?? "http://localhost:3000";
  const wsTarget = env.DEV_WS_TARGET ?? "ws://localhost:3001";
  return {
    envDir: root,
    plugins: [react(), tailwindcss()],
    define: { CESIUM_BASE_URL: JSON.stringify("/cesium") },
    server: {
      port: Number(env.WEB_PORT ?? 5173),
      strictPort: true,
      proxy: {
        "/api": { target: apiTarget, changeOrigin: true },
        "/ws": { target: wsTarget, ws: true },
        "/s3": { target: env.S3_ENDPOINT ?? "http://localhost:9000", changeOrigin: true, rewrite: (p) => p.replace(/^\/s3/, "") },
      },
    },
    build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 4000 },
    test: { environment: "jsdom", globals: false },
  };
});
