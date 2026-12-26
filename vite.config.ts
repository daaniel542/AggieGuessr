import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => {
  const isFixture = mode === 'fixture'
  return {
    plugins: [react()],
    define: {
      __BUILD_PROFILE__: JSON.stringify(isFixture ? 'fixture' : 'release'),
    },
    build: {
      outDir: isFixture ? 'dist-fixture' : 'dist',
    },
  }
})
