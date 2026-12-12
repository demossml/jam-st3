import { readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const stripDevPreload = (): Plugin => ({
  name: "strip-dev-preload",
  apply: "serve",
  transformIndexHtml(html: string) {
    return html.replace(
      /<script data-board-preload>[\s\S]*?<\/script>/,
      "",
    );
  },
});

const boardRoutePreload = (): Plugin => {
  let outDir = "dist";
  return {
    name: "board-route-preload",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const assets = await readdir(resolve(outDir, "assets"));
      const boardFile = assets.find(file => /^board-page-.*\.js$/.test(file));
      if (!boardFile) return;
      const boardCss = assets.find(file => /^board-page-.*\.css$/.test(file));
      const htmlPath = resolve(outDir, "index.html");
      const html = await readFile(htmlPath, "utf8");
      await writeFile(
        htmlPath,
        html
          .replace("/__BOARD_CHUNK__", `/assets/${boardFile}`)
          .replace(
            "/__BOARD_CSS__",
            boardCss ? `/assets/${boardCss}` : "/favicon.svg",
          ),
      );
    },
  };
};

export default defineConfig({
  plugins: [react(), stripDevPreload(), boardRoutePreload()],
  server: {
    allowedHosts: [".ts.net"],
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
