import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Dev only: the fixture preview lives under /preview, so a deep link such as
// /preview/line/1 reloads into preview.html and not into the production entry.
// The production build has one input, index.html, so the preview never ships.
const previewEntry: Plugin = {
  name: "standby-preview-entry",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      const path = (request.url ?? "").split("?")[0] ?? "";
      if (path === "/preview" || path.startsWith("/preview/")) request.url = "/preview.html";
      next();
    });
  },
};

export default defineConfig({
  plugins: [react(), previewEntry],
  // The wallet's dependencies, pre-bundled at start: found later, they make the dev server
  // reload the page in the middle of the first passkey call.
  optimizeDeps: { include: ["smart-account-kit", "@stellar/stellar-sdk"] },
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 8787}` },
  },
});
