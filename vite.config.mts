import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@presets": fileURLToPath(new URL("./data/presets/index.ts", import.meta.url)),
    },
  },
  test: { environment: "node" },
});
