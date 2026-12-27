import { defineConfig } from "vite";
export default defineConfig({
  server: { strictPort: true },
  optimizeDeps: { exclude: ["pele-elk-enhance"] },
  build: { target: ["chrome105", "safari16"] },
});
