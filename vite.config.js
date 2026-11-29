import react from '@vitejs/plugin-react'
import { defineConfig } from "vite";
import path from 'path'
import { midianoAi } from './server/ai-plugin.js'

export default defineConfig({
  plugins: [react(), midianoAi()],
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.json'],
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  base: '/midiano/',
  build: {
    outDir: 'docs', // Указываем папку для сборки
  },
});
