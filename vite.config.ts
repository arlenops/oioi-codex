import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { codeInspectorPlugin } from "code-inspector-plugin";

function editionTitlePlugin(): Plugin {
  const isAgent =
    (process.env.VITE_APP_EDITION ?? "").trim().toLowerCase() === "agent";
  const targetTitle = isAgent ? "OiOi-GPT" : "OiOi-Codex";
  return {
    name: "oioi-edition-html-title",
    transformIndexHtml(html) {
      return html.replace(
        "<title>OiOi-Codex</title>",
        `<title>${targetTitle}</title>`,
      );
    },
  };
}

export default defineConfig(({ command }) => ({
  root: "src",
  plugins: [
    command === "serve" &&
      codeInspectorPlugin({
        bundler: "vite",
      }),
    editionTitlePlugin(),
    react(),
  ].filter(Boolean),
  base: "./",
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    rollupOptions: {
      // 托盘面板是单独的入口，不加载主界面
      input: {
        main: path.resolve(__dirname, "src/index.html"),
        "tray-panel": path.resolve(__dirname, "src/tray-panel.html"),
      },
    },
  },
  server: {
    port: 3000,
    strictPort: true,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  envPrefix: ["VITE_", "TAURI_"],
}));
