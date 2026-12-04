// アカウントとデータベース(Neon)へのデータの保存
//
// しくみ
//   ・データは今までどおりブラウザ(localStorage)にも置き、画面はそこから読む(すぐ表示でき、電波がなくても使える)
//   ・変えたデータは「まだ送っていない」しるしをつけて、少しあとでまとめてサーバーに送る
//   ・ログインしたときにサーバーのデータを読みこみ、この端末に置く
//   ・ログインの仕組みができる前にこの端末にあった記録は、はじめてログインしたときにアカウントへ自動で移す

export const SYNC_KEYS = [
  'shopping-log-items',
  'shopping-log-budget',
  'shopping-log-cat-budgets',
  'shopping-log-plans',
  'shopping-log-settings',
  'shopping-log-review-closed',
]
const OWNER_KEY = 'shopping-log-owner' // この端末のデータが、どのアカウントのものか
const OWNER_EMAIL_KEY = 'shopping-log-owner-email'
const DIRTY_KEY = 'shopping-log-dirty' // まだサーバーに送っていない key

// ---------------------------------------------------------------- サーバーとのやりとり

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

let onAuthLost = () => {}
export const setOnAuthLost = (fn) => (onAuthLost = fn)

async function api(path, { method = 'GET', body, keepalive = false } = {}) {
  let res
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      keepalive,
    })
  } catch {
    throw new ApiError(0, 'インターネットにつながっていないようです')
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, json.error || `エラーが起きました(${res.status})`)
  return json
}

export const getMe = () => api('me').then((r) => r.user)
export const login = (email, password) => api('login', { method: 'POST', body: { email, password } }).then((r) => r.user)
export const register = (email, password) => api('register', { method: 'POST', body: { email, password } }).then((r) => r.user)

// ---------------------------------------------------------------- まだ送っていないしるし

const readDirty = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(DIRTY_KEY)) || [])
  } catch {
    return new Set()
  }
}
const writeDirty = (set) =>
  set.size ? localStorage.setItem(DIRTY_KEY, JSON.stringify([...set])) : localStorage.removeItem(DIRTY_KEY)
export const hasUnsent = () => readDirty().size > 0

// ---------------------------------------------------------------- 保存

let timer = null
let flushing = null

// アプリはここを通して保存する。value が null なら消す
export function saveLocal(key, value) {
  if (localStorage.getItem(key) === value) return // 変わっていなければ何もしない
  if (value === null) localStorage.removeItem(key)
  else localStorage.setItem(key, value)
  if (!SYNC_KEYS.includes(key)) return
  const dirty = readDirty()
  dirty.add(key)
  writeDirty(dirty)
  clearTimeout(timer)
  timer = setTimeout(() => flush().catch(() => {}), 800)
}

// まだ送っていないデータを、サーバーに送る
export function flush({ keepalive = false } = {}) {
  if (flushing) return flushing.then(() => (hasUnsent() ? flush({ keepalive }) : undefined))
  const dirty = readDirty()
  if (dirty.size === 0 || !localStorage.getItem(OWNER_KEY)) return Promise.resolve()
  const sent = Object.fromEntries([...dirty].map((k) => [k, localStorage.getItem(k)]))
  flushing = api('data', { method: 'PUT', body: { data: sent }, keepalive })
    .then(() => {
      // 送っているあいだに変わった key は、しるしを残しておく
      const now = readDirty()
      for (const [k, v] of Object.entries(sent)) if (localStorage.getItem(k) === v) now.delete(k)
      writeDirty(now)
    })
    .catch((err) => {
      if (err.status === 401) onAuthLost()
      throw err
    })
    .finally(() => {
      flushing = null
    })
  return flushing
}

// 画面を閉じるときや、電波がもどったときにも送る
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => flush().catch(() => {}))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush({ keepalive: true }).catch(() => {})
  })
}

// ---------------------------------------------------------------- ログインしたとき

const parse = (s, fallback) => {
  try {
    return s == null ? fallback : JSON.parse(s)
  } catch {
    return fallback
  }
}

// ログインの仕組みができる前の、この端末の記録と、アカウントの記録を合わせる
//   記録・予定: id でまとめる(同じ id はアカウントのほうを使う)
//   予算・設定: アカウントに決めてあればそちら、なければこの端末のもの
function mergeLegacy(server, local) {
  const out = { ...server }
  const byId = (a, b) => {
    const list = Array.isArray(a) ? [...a] : []
    const ids = new Set(list.map((x) => x?.id))
    for (const x of Array.isArray(b) ? b : []) if (x?.id && !ids.has(x.id)) list.push(x)
    return list
  }
  for (const key of SYNC_KEYS) {
    const s = server[key] ?? null
    const l = local[key] ?? null
    if (l === null || s === l) continue
    if (s === null) {
      out[key] = l
      continue
    }
    if (key === 'shopping-log-items' || key === 'shopping-log-plans') {
      out[key] = JSON.stringify(byId(parse(s, []), parse(l, [])))
    } else if (key === 'shopping-log-cat-budgets') {
      out[key] = JSON.stringify({ ...parse(l, {}), ...parse(s, {}) })
    } else if (key === 'shopping-log-review-closed') {
      out[key] = s > l ? s : l
    }
    // 予算・設定はアカウントのものを使う
  }
  return out
}

// サーバーのデータをこの端末に置く。返り値: この端末から移した記録の件数
export async function syncOnLogin(user) {
  const { data: server } = await api('data')
  const owner = localStorage.getItem(OWNER_KEY)
  const local = Object.fromEntries(SYNC_KEYS.map((k) => [k, localStorage.getItem(k)]))
  let merged
  let moved = 0

  if (owner === user.id) {
    // この端末は前からこのアカウントで使っている: サーバーのものを使い、まだ送っていない変更だけ残す
    const dirty = readDirty()
    merged = Object.fromEntries(SYNC_KEYS.map((k) => [k, dirty.has(k) ? local[k] : server[k] ?? null]))
  } else if (!owner) {
    // ログインの仕組みができる前の記録: アカウントへ移す
    merged = mergeLegacy(server, local)
    const before = parse(server['shopping-log-items'], []).length
    moved = parse(merged['shopping-log-items'], []).length - before
  } else {
    // ほかのアカウントのデータが残っていた(ふつうはログアウトで消える): アカウントのものだけ使う
    merged = Object.fromEntries(SYNC_KEYS.map((k) => [k, server[k] ?? null]))
  }

  const dirty = new Set()
  for (const key of SYNC_KEYS) {
    const v = merged[key] ?? null
    if (v === null) localStorage.removeItem(key)
    else localStorage.setItem(key, v)
    if (v !== (server[key] ?? null)) dirty.add(key)
  }
  localStorage.setItem(OWNER_KEY, user.id)
  localStorage.setItem(OWNER_EMAIL_KEY, user.email)
  writeDirty(dirty)
  await flush()
  return { moved }
}

// ログアウト: まだ送っていない変更を送ってから、この端末のデータを消す
export async function logout() {
  await flush()
  if (hasUnsent()) throw new ApiError(0, 'まだ保存できていない記録があります。インターネットにつながってからもう一度ためしてください')
  await api('logout', { method: 'POST', body: {} })
  for (const key of [...SYNC_KEYS, OWNER_KEY, OWNER_EMAIL_KEY, DIRTY_KEY]) localStorage.removeItem(key)
}

// 電波がないときは、この端末のデータで使えるようにする(前にこの端末でログインしていたときだけ)
export const offlineUser = () => {
  const id = localStorage.getItem(OWNER_KEY)
  return id ? { id, email: localStorage.getItem(OWNER_EMAIL_KEY) || '', offline: true } : null
}
