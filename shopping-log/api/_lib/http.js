// API で使う共通の処理(Vercel の関数と、開発サーバーの両方で動くよう Node の素の機能だけを使う)

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function send(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store') // ログイン中のデータを途中でためこまれないように
  res.end(JSON.stringify(body))
}

// 送られてきた JSON を読む(大きすぎるものは受け取らない)
export async function readJson(req, limit = 4 * 1024 * 1024) {
  // Vercel は先に読んで req.body に入れていることがある
  if (req.body !== undefined && req.body !== null && typeof req.body !== 'string' && !Buffer.isBuffer(req.body)) {
    return req.body
  }
  let raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : null
  if (raw === null) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > limit) throw new HttpError(413, 'データが大きすぎます')
      chunks.push(chunk)
    }
    raw = Buffer.concat(chunks).toString('utf8')
  }
  if (raw.length > limit) throw new HttpError(413, 'データが大きすぎます')
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    throw new HttpError(400, '送られてきたデータの形がちがいます')
  }
}

export function parseCookies(req) {
  const out = {}
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

// https で開いているときだけ Secure をつける(開発中の http://localhost でもログインできるように)
const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket?.encrypted)

export function setCookie(req, res, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`]
  if (isHttps(req)) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}

// 決まった方法(GET / POST など)だけ受けつけ、エラーはまとめて返す
export function route(handlers) {
  return async (req, res) => {
    const fn = handlers[req.method]
    if (!fn) {
      res.setHeader('Allow', Object.keys(handlers).join(', '))
      return send(res, 405, { error: 'この方法では使えません' })
    }
    // データを書きかえる呼び出しは JSON だけ受けつける(ほかのサイトのフォームから送らせないため)
    if (req.method !== 'GET' && !String(req.headers['content-type'] || '').includes('application/json')) {
      return send(res, 415, { error: 'JSON で送ってください' })
    }
    try {
      await fn(req, res)
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.message })
      console.error(err)
      send(res, 500, { error: 'サーバーでエラーが起きました。少し待ってからもう一度ためしてください' })
    }
  }
}
