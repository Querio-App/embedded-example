import { defineConfig } from "vite";

const proxy = {
  "/api": { target: process.env.API_URL ?? "http://127.0.0.1:8010", changeOrigin: false },
};

export default defineConfig({
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy },
  preview: { proxy },
});
