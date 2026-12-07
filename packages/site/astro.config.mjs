import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://bosens-china.github.io',
  base: '/SparkTrans',
  output: 'static',
  vite: {
    plugins: [tailwindcss()],
  },
});
