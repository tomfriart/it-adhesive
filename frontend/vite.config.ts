import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

function packageName(id: string): string {
  const match = id.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)\//);
  return match?.[1] ?? "";
}

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          const pkg = packageName(id);
          if (["react", "react-dom", "scheduler", "react-router", "react-router-dom"].includes(pkg)) {
            return "react";
          }
          if (pkg.startsWith("@radix-ui/")) return "radix";
          if (
            pkg.startsWith("@tiptap/") ||
            pkg.startsWith("prosemirror-") ||
            pkg === "lowlight" ||
            pkg === "highlight.js"
          ) {
            return "editor";
          }
          return undefined;
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.VITE_API_TARGET || "http://localhost:8080",
        changeOrigin: true,
      },
    },
  },
});
