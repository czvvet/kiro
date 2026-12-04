// アプリのデータ(記録・予定・予算・設定など)
//   GET /api/data            → { data: { key: value } }(自分のデータだけ)
//   PUT /api/data { data }   → 送った key を上書きする。value が null の key は消す
import { requireUser } from './_lib/auth.js'
import { db } from './_lib/db.js'
import { HttpError, readJson, route, send } from './_lib/http.js'

// 保存してよい key(アプリが使うものだけ。ほかの名前は受けつけない)
const KEYS = new Set([
  'shopping-log-items',
  'shopping-log-budget',
  'shopping-log-cat-budgets',
  'shopping-log-plans',
  'shopping-log-settings',
  'shopping-log-review-closed',
])
const MAX_VALUE = 2 * 1024 * 1024 // 1つの key の大きさの上限

export default route({
  async GET(req, res) {
    const user = await requireUser(req)
    const sql = await db()
    const rows = await sql`SELECT key, value FROM app_user_data WHERE user_id = ${user.id}`
    send(res, 200, { data: Object.fromEntries(rows.map((r) => [r.key, r.value])) })
  },

  async PUT(req, res) {
    const user = await requireUser(req)
    const body = await readJson(req)
    const data = body?.data
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'data がありません')
    const entries = Object.entries(data)
    for (const [key, value] of entries) {
      if (!KEYS.has(key)) throw new HttpError(400, `保存できない項目です: ${key}`)
      if (value !== null && typeof value !== 'string') throw new HttpError(400, '値は文字列で送ってください')
      if (value && value.length > MAX_VALUE) throw new HttpError(413, 'データが大きすぎます')
    }
    const sql = await db()
    // まとめて1回で書きこむ(途中で失敗したら、どれも書きこまれない)
    await sql.transaction(
      entries.map(([key, value]) =>
        value === null
          ? sql`DELETE FROM app_user_data WHERE user_id = ${user.id} AND key = ${key}`
          : sql`INSERT INTO app_user_data (user_id, key, value) VALUES (${user.id}, ${key}, ${value})
                ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      ),
    )
    send(res, 200, { ok: true })
  },
})
