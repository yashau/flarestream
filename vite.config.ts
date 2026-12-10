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
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            // Routes are already lazy (autoCodeSplitting). What remains in the entry is the
            // framework every page needs, so it goes into long-cached vendor chunks instead of
            // one 600 kB file. Only packages the shell itself loads are grouped: grouping a
            // package that only lazy routes use would make the entry load it up front.
            codeSplitting: {
              groups: [
                { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
                {
                  name: "tanstack",
                  test: /node_modules[\\/]@tanstack[\\/](react-router|router-core|history|react-query|query-core)[\\/]/,
                },
              ],
            },
          },
        },
      },
    },
  },
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
      "@": fileURLToPath(new URL("./src/web", import.meta.url)),
    },
  },
  fmt: {
    // LICENSE.md is the PolyForm text verbatim: never reformat it
    ignorePatterns: [...generated, ...registry, "pnpm-lock.yaml", "LICENSE.md"],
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
    // CSS is blanked in tests, except `?raw` imports: tests that check styles.css read its text.
    css: { include: [/[?&]raw(?:&|$)/] },
  },
});
