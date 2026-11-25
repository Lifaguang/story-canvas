import { useState, useEffect } from 'react'
import { Lightbulb } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../api'
import { ProviderData } from '../types'
import ComfySettingsSection from './ComfySettingsSection'

export default function SettingsPanel() {
  // 👇 引入 maxUndoSteps 控制
  const { settingsOpen, toggleSettings, maxUndoSteps: globalMaxUndo, setMaxUndoSteps } = useStore()
  const [providers, setProviders] = useState<ProviderData[]>([])
  const [editing, setEditing] = useState<ProviderData | null>(null)
  const [form, setForm] = useState({ name: '', type: 'local' as 'local' | 'cloud', base_url: '', api_key: '', model: '' })
  const [testResult, setTestResult] = useState<{ ok: boolean; error: string } | null>(null)
  const [models, setModels] = useState<string[]>([])
  const [fetchingModels, setFetchingModels] = useState(false)
  const [testingConn, setTestingConn] = useState(false)

  const [maxNodes, setMaxNodes] = useState<number>(30)
  // 👇 新增：撤销滑块本地状态
  const [localMaxUndo, setLocalMaxUndo] = useState<number>(5)
  const [showRestartWarning, setShowRestartWarning] = useState<boolean>(false)

  useEffect(() => {
    if (settingsOpen) {
      loadProviders()
      api.getMaxNodes()
        .then((res) => setMaxNodes(res.max_upstream_nodes))
        .catch(() => {})
      setShowRestartWarning(false)
      setLocalMaxUndo(useStore.getState().maxUndoSteps)
    }
  }, [settingsOpen])

  if (!settingsOpen) return null

  const loadProviders = () => api.getProviders().then(setProviders)

  const startCreate = () => {
    setEditing({ id: '', name: '', type: 'local', base_url: 'http://localhost:8080/v1', api_key: '', model: '', is_default: false })
    setForm({ name: '', type: 'local', base_url: 'http://localhost:8080/v1', api_key: '', model: '' })
    setTestResult(null)
    setModels([])
  }

  const startEdit = (p: ProviderData) => {
    setEditing(p)
    setForm({ name: p.name, type: p.type, base_url: p.base_url, api_key: p.api_key, model: p.model })
    setTestResult(null)
    setModels([])
  }

  const testConn = async () => {
    if (!editing) return
    if (!form.base_url.trim()) {
      setTestResult({ ok: false, error: '请先填写 API 地址' })
      return
    }
    setTestingConn(true)
    setTestResult(null)
    try {
      const res = await api.testProvider({
        id: editing.id || undefined,
        name: form.name,
        type: form.type,
        base_url: form.base_url.trim(),
        api_key: form.api_key.trim(),
        model: form.model.trim(),
      })
      const isOk = res.ok === true || res.status === 'ok'
      setTestResult({
        ok: isOk,
        error: isOk ? (res.message || '连接成功') : (res.error || res.message || '连接失败'),
      })
    } catch (err: any) {
      setTestResult({
        ok: false,
        error: err.message || '连接测试请求失败',
      })
    } finally {
      setTestingConn(false)
    }
  }

  const fetchModelsList = async () => {
    if (!form.base_url.trim()) {
      setTestResult({ ok: false, error: '请先填写 API 地址' })
      return
    }
    setFetchingModels(true)
    setTestResult(null)
    try {
      const m = await api.getModels({
        id: editing?.id || undefined,
        base_url: form.base_url.trim(),
        api_key: form.api_key.trim(),
      })
      const list = m || []
      setModels(list)
      if (list.length === 0) {
        setTestResult({ ok: false, error: '未获取到任何可用模型，请检查服务是否支持 /models 接口' })
      } else {
        setTestResult({ ok: true, error: `成功获取到 ${list.length} 个可用模型` })
        if (!form.model && list.length > 0) {
          setForm((f) => ({ ...f, model: list[0] }))
        }
      }
    } catch (err: any) {
      setTestResult({ ok: false, error: err.message || '获取模型列表失败' })
    } finally {
      setFetchingModels(false)
    }
  }

  const saveProvider = async () => {
    if (!editing) return
    if (!form.name.trim()) {
      setTestResult({ ok: false, error: '请填写模型配置名称' })
      return
    }
    if (!form.base_url.trim()) {
      setTestResult({ ok: false, error: '请填写 API 地址' })
      return
    }
    if (editing.id && providers.find(p => p.id === editing.id)) {
      await api.updateProvider(editing.id, form)
    } else {
      const id = editing.id || `provider-${Date.now()}`
      await api.createProvider({ ...form, id, is_default: false })
    }
    setEditing(null)
    loadProviders()
  }

  const setDefault = async (p: ProviderData) => {
    try {
      await api.updateProvider(p.id, {
        name: p.name,
        type: p.type,
        base_url: p.base_url,
        api_key: p.api_key,
        model: p.model,
        is_default: true,
      })
      await loadProviders()
    } catch (err) {
      console.error('设为默认失败:', err)
    }
  }

  const removeProvider = async (id: string) => {
    await api.deleteProvider(id)
    loadProviders()
  }

  const handleSliderChangeEnd = async (value: number) => {
    try {
      await api.updateMaxNodes(value)
      setShowRestartWarning(true)
    } catch (err) {
      console.error('[Settings] 限制点数落库失败:', err)
    }
  }

  // 👇 新增：撤销滑块松手事件
  const handleUndoSliderEnd = (value: number) => {
    setMaxUndoSteps(value)
    setShowRestartWarning(true)
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => { if (e.target === e.currentTarget) toggleSettings(); }}>
      <div className="modal settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>模型 API & 系统设置</h2>
          <button className="modal-close" onClick={toggleSettings}>×</button>
        </div>

        <div className="modal-body">
          {!editing && (
            <>
              {providers.map((p) => (
                <div key={p.id} className={`provider-card ${p.is_default ? 'default' : ''}`}>
                  <div className="provider-top">
                    <span className="provider-name">{p.name || '未命名配置'}</span>
                    {p.is_default && <span className="provider-badge">默认</span>}
                  </div>
                  <div className="provider-info">
                    {p.type === 'local' ? '本地' : '云端'} · {p.base_url || '未填写地址'} · {p.model || '未设置模型'}
                  </div>
                  <div className="provider-actions">
                    <button className="btn-sm primary" onClick={() => startEdit(p)}>编辑</button>
                    {!p.is_default && <button className="btn-sm" onClick={() => setDefault(p)}>设为默认</button>}
                    <button className="btn-sm danger" onClick={() => removeProvider(p.id)}>删除</button>
                  </div>
                </div>
              ))}
              <button className="btn-add" onClick={startCreate}>+ 添加新的 API</button>

              {/* ═════════════════════════════════════════════════════ */}
              {/* 🎨 ComfyUI 生图与工作流配置区 */}
              {/* ═════════════════════════════════════════════════════ */}
              <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px dashed var(--border)' }}>
                <ComfySettingsSection />
              </div>

              {/* ═════════════════════════════════════════════════════ */}
              {/* 🛡️ 系统底层限制配置区 */}
              {/* ═════════════════════════════════════════════════════ */}
              <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px dashed var(--border)' }}>
                
                {/* 1. 最大节点溯源深度 */}
                <div style={{ marginBottom: '24px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text)' }}>
                      全局最大连线溯源深度（底层维稳锁）
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '14px', fontWeight: 'bold', color: 'var(--accent)' }}>
                      {maxNodes} / 50 个
                    </span>
                  </div>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px', lineHeight: 1.4 }}>
                    当画布上的网状连线极度庞大复杂时，此阈值决定了大模型单次接收的直连细节最上限。如显存吃紧或频繁超时可拉低。
                  </p>
                  <input 
                    type="range" min="3" max="50" value={maxNodes}
                    onChange={(e) => setMaxNodes(Number(e.target.value))}
                    onMouseUp={() => handleSliderChangeEnd(maxNodes)}
                    onTouchEnd={() => handleSliderChangeEnd(maxNodes)}
                    style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent)' }}
                  />
                </div>

                {/* 👇 2. 最大撤销步数控制区 */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text)' }}>
                      最大撤销步数 (Ctrl+Z)
                    </span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '14px', fontWeight: 'bold', color: 'var(--accent)' }}>
                      {localMaxUndo} / 99 步
                    </span>
                  </div>
                  <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px', lineHeight: 1.4 }}>
                    设置画布操作允许回退的历史记录上限。撤销步数越高，对内存占用越大，请根据电脑性能酌情调节。
                  </p>
                  <input 
                    type="range" min="1" max="99" value={localMaxUndo}
                    onChange={(e) => setLocalMaxUndo(Number(e.target.value))}
                    onMouseUp={() => handleUndoSliderEnd(localMaxUndo)}
                    onTouchEnd={() => handleUndoSliderEnd(localMaxUndo)}
                    style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent)' }}
                  />
                </div>

                {/* ⚠️ 重启生效弹窗 */}
                {showRestartWarning && (
                  <div style={{ 
                    marginTop: '16px', padding: '10px 14px',
                    background: 'var(--ai-glow)', border: '1px solid var(--accent-dim)',
                    borderRadius: '4px', fontSize: '12px', color: 'var(--ai-accent)',
                    lineHeight: 1.5, animation: 'fadeIn 0.2s ease-in-out'
                  }}>
                    <Lightbulb size={14} style={{ marginRight: '4px', verticalAlign: 'middle' }} /><strong>系统提示</strong>：数值已成功写入 SQLite 数据。为了彻底规避内存并发死锁，此系统级阈值需要您 <strong>关闭后端程序并双击重启</strong> 后方可正式激活新防线！
                  </div>
                )}
              </div>
            </>
          )}

          {/* Edit/Create form */}
          {editing && (
            <>
              <div className="field">
                <label>名称</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="本地 llama.cpp" />
              </div>
              <div className="field">
                <label>类型</label>
                <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as any })}>
                  <option value="local">本地</option>
                  <option value="cloud">云端</option>
                </select>
              </div>
              <div className="field">
                <label>API 地址</label>
                <input value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} placeholder="http://localhost:8080/v1" />
              </div>
              <div className="field">
                <label>API Key {form.type === 'local' && '(本地通常不需要)'}</label>
                <input value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} type="password" placeholder="sk-..." />
              </div>
              <div className="field">
                <label>模型</label>
                <div className="field-row">
                  <div className="field" style={{ flex: 1 }}>
                    <input
                      value={form.model}
                      onChange={(e) => setForm({ ...form, model: e.target.value })}
                      placeholder="输入模型名称 (例如 qwen2.5:14b / gpt-4o)"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={fetchModelsList}
                    disabled={fetchingModels || !form.base_url.trim()}
                    style={{ marginBottom: 0, whiteSpace: 'nowrap' }}
                    title={!form.base_url.trim() ? '请先填写 API 地址' : '自动从服务端拉取可用模型列表'}
                  >
                    {fetchingModels ? '获取中...' : '获取模型'}
                  </button>
                </div>
                {models.length > 0 && (
                  <select
                    style={{ marginTop: 6, width: '100%', backgroundColor: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', padding: '6px', borderRadius: '4px', fontFamily: 'var(--font-mono)', fontSize: '12px' }}
                    value={form.model}
                    onChange={(e) => setForm({ ...form, model: e.target.value })}
                  >
                    <option value="">从已获取列表中快速选择...</option>
                    {models.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}
              </div>

              {testResult && (
                <div style={{
                  padding: '8px 12px',
                  background: testResult.ok ? 'rgba(92,158,107,0.15)' : 'rgba(196,92,79,0.15)',
                  border: `1px solid ${testResult.ok ? 'rgba(92,158,107,0.3)' : 'rgba(196,92,79,0.3)'}`,
                  borderRadius: '4px',
                  fontSize: '12px',
                  marginBottom: 12,
                  color: testResult.ok ? 'var(--success)' : 'var(--danger)',
                }}>
                  {testResult.ok ? (testResult.error || '连接成功') : `连接失败: ${testResult.error || '未知错误'}`}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-sm" onClick={() => setEditing(null)}>取消</button>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={testConn}
                  disabled={testingConn || !form.base_url.trim()}
                >
                  {testingConn ? '测试中...' : '测试连接'}
                </button>
                <button className="btn-sm primary" onClick={saveProvider}>保存</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}