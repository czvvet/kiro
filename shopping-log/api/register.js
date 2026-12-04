// 新しく登録して、そのままログインする  POST /api/register { email, password }
import { checkCredentials, hashPassword, startSession } from './_lib/auth.js'
import { db } from './_lib/db.js'
import { HttpError, readJson, route, send } from './_lib/http.js'

export default route({
  async POST(req, res) {
    const { email, password } = checkCredentials(await readJson(req, 10_000))
    const sql = await db()
    const hash = await hashPassword(password)
    const rows = await sql`INSERT INTO app_users (email, password_hash) VALUES (${email}, ${hash})
                           ON CONFLICT (email) DO NOTHING RETURNING id, email`
    if (!rows[0]) throw new HttpError(409, 'このメールアドレスはもう登録されています。ログインしてください')
    await startSession(req, res, rows[0].id)
    send(res, 201, { user: { id: String(rows[0].id), email: rows[0].email } })
  },
})
