import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import babel from '@rolldown/plugin-babel';
import { reactCompilerPreset } from '@vitejs/plugin-react';

export default defineConfig({
  alias: { 'sparktrans-bridge/rpc': fileURLToPath(new URL('../bridge/src/rpc.ts', import.meta.url)) },
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss(), babel({ presets: [reactCompilerPreset()] })] }),
  manifest: {
    name: 'SparkTrans',
    description: '提取和翻译网页内容',
    minimum_chrome_version: '116',
    permissions: ['activeTab', 'scripting', 'storage', 'contextMenus', 'offscreen', 'unlimitedStorage'],
    host_permissions: ['http://*/*', 'https://*/*'],
  },
});
