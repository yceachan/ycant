import { defineConfig } from "vite";
export default defineConfig({
  server: { strictPort: true },
  optimizeDeps: {
    exclude: ["pele-elk-enhance"],
    include: ["pele-elk-enhance > elkjs/lib/elk-api.js"],
  },
  build: { target: ["chrome105", "safari16"] },
});
