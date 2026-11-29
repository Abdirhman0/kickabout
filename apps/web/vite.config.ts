import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const webDir = fileURLToPath(new URL(".", import.meta.url));

/**
 * Copies Cesium's static assets (Workers, Assets, Widgets, ThirdParty) to public/cesium (git-ignored) before dev/build,
 * so CESIUM_BASE_URL=/cesium resolves in the dev server, `vite build` output and infra/web.Dockerfile alike.
 * Re-copies only when the installed Cesium version changes (marker file). Runs in the `config` hook: the dev server
 * snapshots the public directory before `buildStart`, so a later copy would not be served.
 */
function cesiumStatic(): Plugin {
  let done = false;
  return {
    name: "pw-cesium-static",
    config() {
      if (done || process.env.VITEST) return;
      done = true;
      const require = createRequire(import.meta.url);
      const pkgJson = require.resolve("cesium/package.json");
      const src = join(dirname(pkgJson), "Build", "Cesium");
      const out = join(webDir, "public", "cesium");
      const marker = join(out, ".version");
      const version = (JSON.parse(readFileSync(pkgJson, "utf8")) as { version: string }).version;
      if (existsSync(marker) && readFileSync(marker, "utf8") === version) return;
      for (const d of ["Workers", "Assets", "Widgets", "ThirdParty"]) cpSync(join(src, d), join(out, d), { recursive: true });
      writeFileSync(marker, version);
      console.log(`pw-cesium-static: copied Cesium ${version} static assets to public/cesium`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "");
  const apiTarget = env.DEV_API_TARGET ?? "http://localhost:3000";
  const wsTarget = env.DEV_WS_TARGET ?? "ws://localhost:3001";
  return {
    envDir: root,
    plugins: [cesiumStatic(), react(), tailwindcss()],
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
    build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 6000 },
    test: { environment: "jsdom", globals: false },
  };
});
