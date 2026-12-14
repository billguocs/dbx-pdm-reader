import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: { outDir: 'ui', modulePreload: false },
  server: {
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.[pP][dD][mMbB]'],
    },
  },
})
