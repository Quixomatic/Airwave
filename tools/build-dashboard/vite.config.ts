import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const SERVER_PORT = Number(process.env.BUILD_DASHBOARD_PORT ?? 5199);

// The UI never reads env vars: envPrefix points at a prefix nothing uses, so no secret can be inlined into the bundle.
export default defineConfig({
  root: fileURLToPath(new URL("./web", import.meta.url)),
  envPrefix: "BUILD_DASHBOARD_PUBLIC_NEVER_",
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./web/src", import.meta.url)),
      "@shared": fileURLToPath(new URL("./shared", import.meta.url)),
    },
  },
  // A local tool loaded from 127.0.0.1: one bundle is fine.
  build: { outDir: fileURLToPath(new URL("./dist", import.meta.url)), emptyOutDir: true, chunkSizeWarningLimit: 1000 },
  // dev:ui only: the API server (dev:server) runs separately and accepts this port's Host/Origin when started with --dev.
  server: { host: "127.0.0.1", port: SERVER_PORT - 1, strictPort: true, proxy: { "/api": `http://127.0.0.1:${SERVER_PORT}` } },
});
