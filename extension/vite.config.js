import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: './',
  plugins: [vue()],
  build: { outDir: '../chrome-extension', emptyOutDir: true, target: 'chrome120' },
})
