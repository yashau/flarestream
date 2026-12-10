import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

const generated = ["src/web/routeTree.gen.ts"];
// shadcn registry files stay byte-identical to the registry: never formatted or linted here.
// (Still type-checked, and still under the 1000-line LOC check.)
const registry = ["src/web/components/ui/**", "src/web/hooks/use-mobile.ts"];
// Unit tests exercise pure modules; booting the Worker runtime (Miniflare) for them is wasted work
// and makes it demand every production secret.
const isTest = process.env.VITEST !== undefined;

export default defineConfig({
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routesDirectory: "./src/web/routes",
      generatedRouteTree: "./src/web/routeTree.gen.ts",
    }),
    react(),
    tailwindcss(),
    ...(isTest ? [] : [cloudflare()]),
  ],
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@": fileURLToPath(new URL("./src/web", import.meta.url)),
    },
  },
  fmt: {
    ignorePatterns: [...generated, ...registry, "pnpm-lock.yaml"],
  },
  lint: {
    ignorePatterns: [...generated, ...registry],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      // Hard gate: no source file may exceed 1000 lines (scripts/check-loc.mjs covers non-JS files).
      "max-lines": ["error", { max: 1000, skipBlankLines: false, skipComments: false }],
    },
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
