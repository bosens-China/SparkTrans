import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import babel from '@rolldown/plugin-babel';
import { reactCompilerPreset } from '@vitejs/plugin-react';

const escapeChromeNonChars = {
  name: 'escape-chrome-non-chars',
  generateBundle(_options: unknown, bundle: Record<string, { type: string; code?: string }>) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type === 'chunk' && chunk.code) {
        chunk.code = chunk.code.replace(
          /[\uFDD0-\uFDEF\uFFFE\uFFFF]/g,
          (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
        );
      }
    }
  },
};

export default defineConfig({
  alias: { 'sparktrans-bridge/rpc': fileURLToPath(new URL('../bridge/src/rpc.ts', import.meta.url)) },
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss(), babel({ presets: [reactCompilerPreset()] }), escapeChromeNonChars] }),
  manifest: {
    name: 'SparkTrans',
    description: '纯前端网页翻译与阅读扩展：支持一键原地翻译、Markdown 沉浸阅读与网页 AI 问答，自带 API Key 本地运行。',
    homepage_url: 'https://bosens-china.github.io/SparkTrans/',
    minimum_chrome_version: '116',
    permissions: ['activeTab', 'scripting', 'storage', 'contextMenus', 'offscreen', 'unlimitedStorage'],
    host_permissions: ['http://*/*', 'https://*/*'],
  },
});
