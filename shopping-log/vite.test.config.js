// 確認用(あとで消す): Neon のかわりに手元の Postgres(PGlite)を使って、開発サーバーを動かす
import { defineConfig, mergeConfig } from 'vite'
import base from './vite.config.js'

export default defineConfig((env) =>
  mergeConfig(base(env), {
    resolve: { alias: { '@neondatabase/serverless': 'C:/Users/Public/pgt/fakeneon.mjs' } },
    server: { port: 5180, strictPort: true, fs: { allow: ['..', 'C:/Users/Public/pgt'] } },
  }),
)
