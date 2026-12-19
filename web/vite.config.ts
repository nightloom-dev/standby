import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // The wallet's dependencies, pre-bundled at start: found later, they make the dev server
  // reload the page in the middle of the first passkey call.
  optimizeDeps: { include: ["smart-account-kit", "@stellar/stellar-sdk"] },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": "http://localhost:8787" },
  },
});
