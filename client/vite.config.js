import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";

import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);

// Leaves a .br and a .gz copy next to each built script and style; the server sends them (utils/precompressed.js).
const compressAssets = () => ({
  name: "compress-assets",
  apply: "build",
  async writeBundle({ dir }, bundle) {
    const files = Object.keys(bundle).filter((file) => /\.(js|css)$/.test(file));

    await Promise.all(
      files.map(async (file) => {
        const target = join(dir, file);
        const content = await readFile(target);
        if (content.length < 1024) return;

        await writeFile(`${target}.br`, await compressBrotli(content));
        await writeFile(`${target}.gz`, await compressGzip(content, { level: 9 }));
      }),
    );
  },
});

// Every page needs the Galician messages (default and fallback language), so the HTML already asks for them.
const preloadMessages = () => ({
  name: "preload-messages",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html, { bundle }) =>
      Object.keys(bundle)
        .filter((file) => /assets\/(gl|messages)-.*\.js$/.test(file))
        .map((file) => ({ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `/${file}` } })),
  },
});

export default defineConfig({
  plugins: [vue(), tailwindcss(), compressAssets(), preloadMessages()],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:3000/",
        changeOrigin: true,
      },
      "/uploads": {
        target: "http://localhost:3000/",
        changeOrigin: true,
      },
    },
    host: true,
    allowedHosts: ["localhost", "wsl", "f03ab6969888cb.lhr.life"],
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Components used by several pages go in one file: a page used to wait for up to a dozen small ones.
          groups: [{ name: "ui", test: /src[\\/](components|composables)[\\/]/, minShareCount: 2 }],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
