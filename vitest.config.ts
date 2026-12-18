import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // tokens.test.ts reads the design tokens as raw CSS.
    css: { include: [/tokens\.css/] },
  },
});
