// ログインしているかどうかで、ログイン画面とアプリを切りかえる
import { useCallback, useEffect, useState } from 'react'
import App from './App.jsx'
import AuthScreen from './AuthScreen.jsx'
import { ApiError, getMe, logout, offlineUser, setOnAuthLost, syncOnLogin } from './cloud.js'

export default function Root() {
  // checking: たしかめ中 / auth: ログイン画面 / ready: アプリ / error: サーバーにつながらない
  const [state, setState] = useState({ step: 'checking' })

  const enter = useCallback(async (user) => {
    setState({ step: 'checking', message: 'データを読みこんでいます' })
    try {
      const { moved } = await syncOnLogin(user)
      setState({ step: 'ready', user, moved })
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return setState({ step: 'auth' })
      // つながらないときは、この端末に前のデータがあればそれで使う
      const off = offlineUser()
      if (err instanceof ApiError && err.status === 0 && off?.id === user.id) return setState({ step: 'ready', user: off })
      setState({ step: 'error', message: err.message, retry: () => enter(user) })
    }
  }, [])

  const check = useCallback(async () => {
    setState({ step: 'checking' })
    try {
      await enter(await getMe())
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return setState({ step: 'auth' })
      const off = offlineUser()
      if (err instanceof ApiError && err.status === 0 && off) return setState({ step: 'ready', user: off })
      setState({ step: 'error', message: err.message, retry: check })
    }
  }, [enter])

  useEffect(() => {
    check()
    // 使っているあいだにログインの期限が切れたら、ログイン画面にもどす(まだ送っていない記録はこの端末に残る)
    setOnAuthLost(() => setState({ step: 'auth', expired: true }))
  }, [check])

  if (state.step === 'ready') {
    return (
      <App
        key={state.user.id}
        account={state.user}
        onLogout={async () => {
          await logout()
          setState({ step: 'auth' })
        }}
      />
    )
  }
  return <AuthScreen state={state} onLoggedIn={enter} />
}
