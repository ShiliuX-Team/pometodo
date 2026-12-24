import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@pometodo/service-extension": resolve("src/extensions/serviceExtension.tsx") } },
  // Bundle only explicitly imported assets.
  publicDir: false,
  clearScreen: false,
  server: { host: "127.0.0.1", port: 1427, strictPort: true },
  // macOS 10.13 ships Safari 11 WebKit; keep the embedded Tauri page parseable there.
  build: {
    target: "safari11",
    // Tauri allows font-src 'self'; even small font subsets must use asset URLs.
    // Keep Vite's default inline policy for images and other assets.
    assetsInlineLimit: (filePath) => /\.woff2$/i.test(filePath) ? false : undefined,
  },
});
