import { defineConfig } from "vite";

const cacheBustParam = {
  name: "cache-bust",
  apply: "build",
  transformIndexHtml(html) {
    const bust = process.env.CACHE_BUST ?? `dev-${Date.now()}`;
    return html.replace(
      /(src|href)="(\.\/assets\/[^"?]+)"/g,
      (_match, attr, url) => `${attr}="${url}?v=${bust}"`,
    );
  },
};

export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
  },
  plugins: [cacheBustParam],
});
