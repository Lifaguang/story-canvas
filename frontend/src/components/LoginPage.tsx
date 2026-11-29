import { useState } from 'react'
import { BookOpen, User, Lock, Eye, EyeOff, LogIn, UserPlus, AlertCircle } from 'lucide-react'
import { useStore } from '../store'
import WindowControls, { toggleMaximizeWindow } from './WindowControls'

export default function LoginPage() {
  const setAuth = useStore((s) => s.setAuth)
  const [tab, setTab] = useState<'login' | 'register'>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!username.trim() || !password.trim()) {
      setError('请填写用户名和密码')
      return
    }

    setLoading(true)
    try {
      const endpoint = `http://127.0.0.1:8088/api/auth/${tab === 'login' ? 'login' : 'register'}`
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password: password.trim() }),
      })

      const data = await res.json()
      if (!res.ok) {
        setError(data?.error || '操作失败')
        return
      }

      setAuth(data.token, data.user)
    } catch {
      setError('网络错误，请检查后端是否启动')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-page" style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'var(--bg)',
      color: 'var(--text)',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      position: 'relative',
    }}>
      {/* 顶部无边框拖拽控制区 */}
      <div
        className="wails-drag-region"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) toggleMaximizeWindow()
        }}
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: '42px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          padding: '0 12px',
          zIndex: 1000,
        }}
      >
        <WindowControls />
      </div>

      <div style={{
        width: '380px',
        backgroundColor: 'var(--surface-2)',
        border: '1px solid var(--border)',
        borderRadius: '12px',
        padding: '36px 32px',
        boxShadow: '0 8px 32px var(--shadow)',
      }}>
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <BookOpen size={40} color="var(--accent)" style={{ marginBottom: '12px' }} />
          <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 700, color: 'var(--text)' }}>
            Smart Alliance
          </h1>
        </div>

        <div style={{
          display: 'flex',
          marginBottom: '24px',
          borderBottom: '1px solid var(--border)',
        }}>
          <button
            type="button"
            onClick={() => { setTab('login'); setError('') }}
            style={{
              flex: 1,
              padding: '10px 0',
              background: 'none',
              border: 'none',
              borderBottom: tab === 'login' ? '2px solid var(--accent)' : '2px solid transparent',
              color: tab === 'login' ? 'var(--accent)' : 'var(--text-muted)',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: 600,
            }}
          >
            <LogIn size={14} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
            登录
          </button>
          <button
            type="button"
            onClick={() => { setTab('register'); setError('') }}
            style={{
              flex: 1,
              padding: '10px 0',
              background: 'none',
              border: 'none',
              borderBottom: tab === 'register' ? '2px solid var(--accent)' : '2px solid transparent',
              color: tab === 'register' ? 'var(--accent)' : 'var(--text-muted)',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: 600,
            }}
          >
            <UserPlus size={14} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
            注册
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '16px' }}>
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '13px',
              color: 'var(--text-muted)',
              marginBottom: '6px',
            }}>
              <User size={14} />
              用户名
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="请输入用户名"
              autoFocus
              style={{
                width: '100%',
                padding: '10px 12px',
                backgroundColor: 'var(--surface-3)',
                border: '1px solid var(--border)',
                borderRadius: '6px',
                color: 'var(--text)',
                fontSize: '14px',
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div style={{ marginBottom: '20px' }}>
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '13px',
              color: 'var(--text-muted)',
              marginBottom: '6px',
            }}>
              <Lock size={14} />
              密码
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                style={{
                  width: '100%',
                  padding: '10px 40px 10px 12px',
                  backgroundColor: 'var(--surface-3)',
                  border: '1px solid var(--border)',
                  borderRadius: '6px',
                  color: 'var(--text)',
                  fontSize: '14px',
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  padding: '2px',
                }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {error && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              color: 'var(--danger-light)',
              fontSize: '13px',
              marginBottom: '16px',
              padding: '8px 12px',
              backgroundColor: 'rgba(248,113,113,0.1)',
              borderRadius: '6px',
            }}>
              <AlertCircle size={14} />
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: '100%',
              padding: '11px 0',
              backgroundColor: loading ? 'var(--surface-3)' : 'var(--accent)',
              border: 'none',
              borderRadius: '6px',
              color: loading ? 'var(--text-muted)' : 'var(--text-on-accent)',
              fontSize: '15px',
              fontWeight: 600,
              cursor: loading ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
            }}
          >
            {loading ? (
              '处理中...'
            ) : (
              <>
                {tab === 'login' ? <LogIn size={16} /> : <UserPlus size={16} />}
                {tab === 'login' ? '登录' : '注册'}
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  )
}
