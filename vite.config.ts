/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build:single` inlines everything into one dist/index.html for easy sharing.
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react()],
  base: './',
  // Browser tests in e2e/ run with Playwright (`npm run e2e`), not Vitest.
  test: { exclude: [...configDefaults.exclude, 'e2e/**'] },
}));
