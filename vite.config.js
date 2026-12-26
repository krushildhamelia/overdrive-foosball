import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const enableAdmin = process.env.VITE_ENABLE_ADMIN === 'true';

export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  resolve: {
    alias: {
      // Hard compile-time swap so release bundles contain zero admin login/cheat code.
      '@admin-module': enableAdmin
        ? path.resolve(__dirname, 'src/game/admin.js')
        : path.resolve(__dirname, 'src/game/admin.noop.js'),
    },
  },
  define: {
    __ADMIN_ENABLED__: JSON.stringify(enableAdmin),
    __BUILD_CHANNEL__: JSON.stringify(enableAdmin ? 'qa-admin' : 'release'),
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '1.0.0'),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    target: 'es2020',
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
