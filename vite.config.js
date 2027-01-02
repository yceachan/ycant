import { defineConfig } from "vite";
export default defineConfig({
  server: { strictPort: true },
  optimizeDeps: {
    include: ["elkjs/lib/elk-api.js"],
  },
  build: { target: ["chrome105", "safari16"] },
});
