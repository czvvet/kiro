// ログイン  POST /api/login { email, password }
import { LOCK_MINUTES, MAX_FAILS, checkCredentials, dummyVerify, startSession, verifyPassword } from './_lib/auth.js'
import { db } from './_lib/db.js'
import { HttpError, readJson, route, send } from './_lib/http.js'

const WRONG = 'メールアドレスかパスワードがちがいます'

export default route({
  async POST(req, res) {
    let creds
    try {
      creds = checkCredentials(await readJson(req, 10_000))
    } catch (err) {
      // パスワードが短いなどは、ログインでは「ちがいます」とだけ伝える
      if (err instanceof HttpError && err.status === 400) throw new HttpError(401, WRONG)
      throw err
    }
    const { email, password } = creds
    const sql = await db()
    const rows = await sql`SELECT id, email, password_hash, failed_logins, locked_until > now() AS locked
                           FROM app_users WHERE email = ${email}`
    const user = rows[0]
    if (!user) {
      await dummyVerify(password)
      throw new HttpError(401, WRONG)
    }
    if (user.locked) {
      throw new HttpError(429, `パスワードを何回もまちがえたので、${LOCK_MINUTES}分ほど待ってからためしてください`)
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      await sql`UPDATE app_users SET
                  failed_logins = CASE WHEN failed_logins + 1 >= ${MAX_FAILS} THEN 0 ELSE failed_logins + 1 END,
                  locked_until  = CASE WHEN failed_logins + 1 >= ${MAX_FAILS}
                                       THEN now() + make_interval(mins => ${LOCK_MINUTES}) ELSE locked_until END
                WHERE id = ${user.id}`
      throw new HttpError(401, WRONG)
    }
    await sql`UPDATE app_users SET failed_logins = 0, locked_until = NULL WHERE id = ${user.id}`
    await startSession(req, res, user.id)
    send(res, 200, { user: { id: String(user.id), email: user.email } })
  },
})
