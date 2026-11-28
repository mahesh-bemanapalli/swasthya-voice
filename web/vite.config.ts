import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Allow importing ../shared (AI prompts shared with the gateway).
    fs: { allow: [".."] },
    proxy: { "/api": "http://localhost:8080" },
  },
});
