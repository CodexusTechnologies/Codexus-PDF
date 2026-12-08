import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { copyPdfjsAssets } from './scripts/copy-pdfjs-assets.mjs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

export default defineConfig({
  // Relative paths let the same build run on the web, in Electron, Capacitor and HarmonyOS ArkWeb.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    target: ['es2020', 'chrome87', 'safari14'],
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
  plugins: [
    {
      name: 'codexus-pdfjs-assets',
      buildStart() { copyPdfjsAssets('public'); },
    },
  ],
  server: { port: 5173, host: true },
});
