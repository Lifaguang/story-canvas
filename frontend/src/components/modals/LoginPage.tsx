import React, { useState } from 'react'
import { Sparkles, ArrowRight, Lock, User } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'

export default function LoginPage() {
  const { setAuth } = useAppStore()
  const [isRegister, setIsRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      if (isRegister) {
        const res = await api.register({ username, password })
        setAuth(res.token, res.user)
      } else {
        const res = await api.login({ username, password })
        setAuth(res.token, res.user)
      }
    } catch (err: any) {
      if (!isRegister && err.message.includes('尚未注册')) {
        setIsRegister(true)
        setError('系统检测到首次启动，请先注册主管理员账号')
      } else {
        setError(err.message || '操作失败')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen w-screen items-center justify-center bg-canvas-bg p-4">
      <div className="relative w-full max-w-md rounded-3xl border border-canvas-border/80 bg-canvas-panel/90 p-8 shadow-2xl backdrop-blur-2xl">
        <div className="mb-8 text-center space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-tr from-blue-600 to-purple-600 text-white shadow-lg shadow-purple-500/20">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-canvas-text">
            Story Canvas
          </h1>
          <p className="text-xs text-canvas-muted">
            面向深度编剧与小说创作的本地优先 AI 画布工作台
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-center text-xs text-red-400">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-canvas-muted">账号</label>
            <div className="relative flex items-center">
              <User className="absolute left-3.5 h-4 w-4 text-canvas-muted" />
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入用户名"
                className="w-full rounded-xl border border-canvas-border bg-canvas-bg/80 py-2.5 pl-10 pr-3 text-sm text-canvas-text placeholder-canvas-muted focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-canvas-muted">密码</label>
            <div className="relative flex items-center">
              <Lock className="absolute left-3.5 h-4 w-4 text-canvas-muted" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="密码至少 6 位"
                className="w-full rounded-xl border border-canvas-border bg-canvas-bg/80 py-2.5 pl-10 pr-3 text-sm text-canvas-text placeholder-canvas-muted focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 py-3 text-xs font-semibold text-white shadow-lg shadow-blue-500/20 hover:brightness-110 active:scale-[0.98] transition disabled:opacity-50"
          >
            <span>{loading ? '验证中...' : isRegister ? '注册并进入工作台' : '安全登录'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-6 text-center">
          <button
            onClick={() => {
              setIsRegister(!isRegister)
              setError('')
            }}
            className="text-xs text-canvas-muted hover:text-blue-400 transition"
          >
            {isRegister ? '已有账号？返回登录' : '首次使用？注册本地主账号'}
          </button>
        </div>
      </div>
    </div>
  )
}
