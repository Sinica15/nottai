import react from "@vitejs/plugin-react";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import { vanillaExtractPlugin as vanillaExtractEsbuild } from "@vanilla-extract/esbuild-plugin";
import { defineConfig } from "vite";

// BlockSuite ships TypeScript sources with vanilla-extract styles and decorators: it must go through Vite's own
// transform (not the dependency pre-bundle), with TS class-field semantics.
export default defineConfig({
  plugins: [react(), vanillaExtractPlugin() as never],
  resolve: { dedupe: ["react", "react-dom", "yjs", "lit"] },
  esbuild: { target: "es2022", tsconfigRaw: { compilerOptions: { useDefineForClassFields: false, experimentalDecorators: false } } },
  optimizeDeps: { esbuildOptions: { plugins: [vanillaExtractEsbuild({ runtime: true }) as never], target: "es2022", tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } } } },
  build: { target: "es2022" },
  clearScreen: false, envDir: "../..", server: { port: 1420, strictPort: true, host: "127.0.0.1" },
});
