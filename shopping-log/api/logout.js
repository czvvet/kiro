// ログアウト  POST /api/logout
import { endSession } from './_lib/auth.js'
import { route, send } from './_lib/http.js'

export default route({
  async POST(req, res) {
    await endSession(req, res)
    send(res, 200, { ok: true })
  },
})
