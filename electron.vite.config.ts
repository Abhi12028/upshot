import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    // the speech engine runs in its own utility process, built as a second entry next to index.js
    build: { rollupOptions: { input: { index: 'src/main/index.ts', 'asr-worker': 'src/main/asr-worker.ts' } } }
  },
  preload: {},
  renderer: { plugins: [react(), tailwindcss()] }
})
