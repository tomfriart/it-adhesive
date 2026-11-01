import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Builds the single-file, read-only demo.
 *
 *   cd frontend && npx vite build --config vite.demo.config.ts
 *   node ../scripts/build-demo.mjs
 *
 * The output is inlined into ../demo/index.html by scripts/build-demo.mjs.
 */
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "demo-dist",
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 5000,
    rollupOptions: {
      input: "demo.html",
      output: {
        inlineDynamicImports: true,
        entryFileNames: "assets/demo.js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
});
