// ログインしている人  GET /api/me
import { currentUser } from './_lib/auth.js'
import { route, send } from './_lib/http.js'

export default route({
  async GET(req, res) {
    const user = await currentUser(req)
    if (!user) return send(res, 401, { error: 'ログインしてください' })
    send(res, 200, { user })
  },
})
