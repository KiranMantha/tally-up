import { defineConfig, type PreviewServer, type ViteDevServer } from "vite";
import { api } from "./api/index.ts";
import { fileStore } from "./file-store.ts";

// local development serves the same API with db.json in place of Vercel Blob
const use = (server: ViteDevServer | PreviewServer) =>
  void server.middlewares.use(api(fileStore("db.json")));

export default defineConfig({
  plugins: [
    { name: "json-api", configureServer: use, configurePreviewServer: use },
  ],
  server: {
    port: 5173,
    open: true
  }
});
