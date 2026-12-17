import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const workspace = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig({
  root: path.join(workspace, "android/spa"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.join(workspace, "src") },
  },
  build: {
    outDir: path.join(workspace, "android/app/src/main/assets/www"),
    emptyOutDir: true,
    assetsDir: "assets",
  },
});
