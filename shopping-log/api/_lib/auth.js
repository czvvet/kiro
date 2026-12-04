// パスワードとログイン中のしるし(セッション)
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { db } from './db.js'
import { HttpError, parseCookies, setCookie } from './http.js'

const COOKIE = 'sl_session'
const SESSION_DAYS = 30
const MAX_FAILS = 10 // この回数まちがえたら、しばらくログインできなくする
const LOCK_MINUTES = 15

// パスワードは scrypt でハッシュにして保存する(元のパスワードは保存しない)
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }
const scryptAsync = (pw, salt, { N, r, p, keylen }) =>
  new Promise((resolve, reject) =>
    scrypt(pw, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  )

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await scryptAsync(password, salt, SCRYPT)
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$')
}

export async function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, hash] = String(stored).split('$')
  if (kind !== 'scrypt') return false
  const expected = Buffer.from(hash, 'base64')
  const key = await scryptAsync(password, Buffer.from(salt, 'base64'), {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    keylen: expected.length,
  })
  return key.length === expected.length && timingSafeEqual(key, expected)
}

// 登録されていないメールアドレスでも同じくらい時間をかけて、登録の有無を時間で見分けられないようにする
let dummyHash = null
export async function dummyVerify(password) {
  dummyHash ||= await hashPassword('dummy-password-for-timing')
  await verifyPassword(password, dummyHash)
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex')

// 入力のチェック
export function checkCredentials(body) {
  const email = String(body?.email || '').trim().toLowerCase()
  const password = String(body?.password || '')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new HttpError(400, 'メールアドレスの形がちがいます')
  }
  if (password.length < 8) throw new HttpError(400, 'パスワードは8文字以上にしてください')
  if (password.length > 200) throw new HttpError(400, 'パスワードが長すぎます')
  return { email, password }
}

export async function startSession(req, res, userId) {
  const sql = await db()
  const token = randomBytes(32).toString('base64url')
  await sql`INSERT INTO app_sessions (token_hash, user_id, expires_at)
            VALUES (${sha256(token)}, ${userId}, now() + make_interval(days => ${SESSION_DAYS}))`
  // ついでに期限切れのセッションを消す
  await sql`DELETE FROM app_sessions WHERE expires_at < now()`
  setCookie(req, res, COOKIE, token, SESSION_DAYS * 24 * 60 * 60)
}

export async function endSession(req, res) {
  const token = parseCookies(req)[COOKIE]
  if (token) {
    const sql = await db()
    await sql`DELETE FROM app_sessions WHERE token_hash = ${sha256(token)}`
  }
  setCookie(req, res, COOKIE, '', 0)
}

// ログインしている人を返す。していなければ null
export async function currentUser(req) {
  const token = parseCookies(req)[COOKIE]
  if (!token || token.length > 100) return null
  const sql = await db()
  const rows = await sql`SELECT u.id, u.email FROM app_sessions s JOIN app_users u ON u.id = s.user_id
                         WHERE s.token_hash = ${sha256(token)} AND s.expires_at > now()`
  return rows[0] ? { id: String(rows[0].id), email: rows[0].email } : null
}

export async function requireUser(req) {
  const user = await currentUser(req)
  if (!user) throw new HttpError(401, 'ログインしてください')
  return user
}

export { MAX_FAILS, LOCK_MINUTES }
