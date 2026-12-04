// Neon(Postgres)につなぐ
//   接続先は Vercel の環境変数 DATABASE_URL(Vercel から Neon を作ると自動で入る)。
//   コードやアプリ本体には書かない(書くと誰でも見られてしまうため)
import { neon } from '@neondatabase/serverless'
import { HttpError } from './http.js'

let sql = null
let ready = null

// はじめて使うときに、なければ表を作る(何回呼んでも同じ結果になる書き方)
async function migrate(q) {
  await q`CREATE TABLE IF NOT EXISTS app_users (
    id            BIGSERIAL PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`
  // ログイン中のしるし。トークンそのものではなく、ハッシュだけを保存する
  await q`CREATE TABLE IF NOT EXISTS app_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`
  await q`CREATE INDEX IF NOT EXISTS app_sessions_user_idx ON app_sessions(user_id)`
  // アプリのデータ。今までブラウザに保存していた単位(記録・予定・予算など)ごとに1行
  await q`CREATE TABLE IF NOT EXISTS app_user_data (
    user_id    BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    key        TEXT NOT NULL,
    value      TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
  )`
}

export async function db() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL
  if (!url) throw new HttpError(500, 'データベースの設定(DATABASE_URL)が見つかりません')
  sql ||= neon(url)
  ready ||= migrate(sql).catch((err) => {
    ready = null // 次の呼び出しでもう一度ためす
    throw err
  })
  await ready
  return sql
}
