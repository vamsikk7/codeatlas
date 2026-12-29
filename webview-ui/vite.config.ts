import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'fs';
import { join } from 'path';

// Read extension version + build number from the parent package.json so the
// webview can surface "CodeAtlas v<version>.<build>" on the home title +
// footer — lets you eyeball at a glance which build is running, especially
// during iterative install + reload cycles.
const extensionPkg = JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf-8'));

export default defineConfig({
    plugins: [react()],
    define: {
        __CODEATLAS_VERSION__: JSON.stringify(extensionPkg.version),
        __CODEATLAS_BUILD__: JSON.stringify(extensionPkg.buildNumber ?? 0),
    },
    build: {
        outDir: 'dist',
        rollupOptions: {
            output: {
                entryFileNames: 'assets/index.js',
                chunkFileNames: 'assets/[name].js',
                assetFileNames: 'assets/[name].[ext]',
            },
        },
    },
});
