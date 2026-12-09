import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Read the package-root .env (the same file the API server loads) so the dev
  // proxy follows PORT instead of a hard-coded 3847. VAULT_API_TARGET overrides.
  const env = loadEnv(mode, path.resolve(__dirname, '..'), '');
  const apiTarget = env.VAULT_API_TARGET || `http://127.0.0.1:${env.PORT || '3847'}`;
  // The version shown in the UI comes from package.json, so a release bump updates it.
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')) as { version: string };

  return {
    root: path.resolve(__dirname),
    plugins: [react()],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    build: {
      outDir: path.resolve(__dirname, 'dist'),
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      host: process.env.VITE_HOST || '127.0.0.1',
      proxy: {
        '/api': apiTarget,
        '/mcp': apiTarget,
        '/media': apiTarget,
      },
    },
  };
});
