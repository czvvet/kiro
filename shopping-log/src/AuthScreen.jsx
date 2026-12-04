// ログイン・新規登録の画面
import { useState } from 'react'
import Dog from './Dog.jsx'
import { login, register } from './cloud.js'

export default function AuthScreen({ state, onLoggedIn }) {
  const [mode, setMode] = useState('login') // login / register
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (state.step === 'checking') {
    return (
      <div className="auth">
        <div className="auth-box auth-loading">
          <Dog size={96} />
          <p>{state.message || 'たしかめています'}…</p>
        </div>
      </div>
    )
  }

  if (state.step === 'error') {
    return (
      <div className="auth">
        <div className="auth-box">
          <Dog mood="worried" size={96} />
          <h1 className="auth-title">つながりませんでした</h1>
          <p className="auth-note">{state.message}</p>
          <button type="button" className="btn primary auth-submit" onClick={state.retry}>
            もう一度ためす
          </button>
        </div>
      </div>
    )
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const user = mode === 'login' ? await login(email, password) : await register(email, password)
      await onLoggedIn(user)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const isLogin = mode === 'login'
  return (
    <div className="auth">
      <form className="auth-box" onSubmit={submit}>
        <Dog size={96} />
        <p className="auth-eyebrow">おかいもの日記</p>
        <h1 className="auth-title">{isLogin ? 'ログイン' : 'アカウントを作る'}</h1>
        {state.expired && <p className="auth-error">ログインの期限が切れました。もう一度ログインしてください</p>}
        <p className="auth-note">
          {isLogin
            ? '記録はアカウントに保存されるので、ほかの端末でも見られます。'
            : 'この端末にある記録は、アカウントを作るとそのまま引き継がれます。'}
        </p>

        <label>
          メールアドレス
          <input
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          パスワード{!isLogin && <small>(8文字以上)</small>}
          <input
            type="password"
            autoComplete={isLogin ? 'current-password' : 'new-password'}
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>

        {error && <p className="auth-error">{error}</p>}

        <button type="submit" className="btn primary auth-submit" disabled={busy}>
          {busy ? 'お待ちください…' : isLogin ? 'ログイン' : '登録してはじめる'}
        </button>
        <button
          type="button"
          className="link-btn auth-switch"
          onClick={() => {
            setMode(isLogin ? 'register' : 'login')
            setError('')
          }}
        >
          {isLogin ? 'はじめての方はこちら(アカウントを作る)' : 'アカウントを持っている方はこちら(ログイン)'}
        </button>
      </form>
    </div>
  )
}
