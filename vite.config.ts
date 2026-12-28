import { cpSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => {
  const profile = mode === 'fixture' ? 'fixture' : 'release'
  const catalogPath = resolve(`content/catalog.${profile}.json`)
  return {
    plugins: [
      react(),
      {
        name: 'copy-reviewed-media',
        apply: 'build',
        writeBundle({ dir }) {
          if (!dir) throw new Error('Missing Vite output directory')
          const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
          const publicDir = resolve('public')
          cpSync(publicDir, dir, {
            recursive: true,
            filter: source => source !== resolve(publicDir, 'media'),
          })
          for (const { url } of Object.values<{ url: string }>(catalog.assets)) {
            const source = resolve(publicDir, '.' + url)
            if (!source.startsWith(resolve(publicDir, 'media', profile) + sep)) {
              throw new Error(`Expected media under /media/${profile}/, received ${url}`)
            }
            cpSync(source, resolve(dir, '.' + url))
          }
        },
      },
    ],
    resolve: {
      alias: [{ find: /^@catalog\?raw$/, replacement: `${catalogPath}?raw` }],
    },
    define: {
      __BUILD_PROFILE__: JSON.stringify(profile),
    },
    build: {
      copyPublicDir: false,
      outDir: profile === 'fixture' ? 'dist-fixture' : 'dist',
    },
  }
})
