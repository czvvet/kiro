import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// 開発中(npm run dev)も、api/ の中のサーバーの処理を動かす
//   公開したアプリでは Vercel が api/ の中を関数として動かす。開発中は Vite がその代わりをする。
//   データベースの接続先は .env.local の DATABASE_URL から読む(このファイルは Git に上げない)
function devApi(env) {
  return {
    name: 'dev-api',
    configureServer(server) {
      for (const key of ['DATABASE_URL', 'POSTGRES_URL']) {
        if (env[key] && !process.env[key]) process.env[key] = env[key]
      }
      server.middlewares.use(async (req, res, next) => {
        const path = new URL(req.url, 'http://localhost').pathname
        if (!path.startsWith('/api/')) return next()
        const name = path.slice('/api/'.length)
        if (!/^[a-z-]+$/.test(name)) {
          res.statusCode = 404
          return res.end()
        }
        try {
          const mod = await server.ssrLoadModule(`/api/${name}.js`)
          await mod.default(req, res)
        } catch (err) {
          if (/Failed to load url|Cannot find module/i.test(err.message)) {
            res.statusCode = 404
            return res.end()
          }
          next(err)
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), devApi(loadEnv(mode, process.cwd(), ''))],
  // 同じWi-Fi内のスマートフォンからアクセスできるようにする
  server: { host: true },
  // レシート読み取り(PaddleOCR.js)が使う onnxruntime-web は、自分の近くにある wasm ファイルを読み込む。
  // 開発サーバーがまとめ直すと場所がずれて読み込めなくなるので、まとめ直しの対象から外す
  optimizeDeps: { exclude: ['onnxruntime-web'] },
}))
