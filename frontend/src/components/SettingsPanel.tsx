import { useState, useEffect } from 'react'
import { Lightbulb } from 'lucide-react'
import { useStore } from '../store'
import { api } from '../api'
import { ProviderData } from '../types'

export default function SettingsPanel() {
  // 👇 引入 maxUndoSteps 控制
  const { settingsOpen, toggleSettings, maxUndoSteps: globalMaxUndo, setMaxUndoSteps } = useStore()
  const [providers, setProviders] = useState<ProviderData[]>([])
  const [editing, setEditing] = useState<ProviderData | null>(null)
  const [form, setForm] = useState({ name: '', type: 'local' as 'local' | 'cloud', base_url: '', api_key: '', model: '' })
  const [testResult, setTestResult] = useState<{ ok: boolean; error: string } | null>(null)
  const [models, setModels] = useState<string[]>([])

  const [maxNodes, setMaxNodes] = useState<number>(30)
  // 👇 新增：撤销滑块本地状态
  const [localMaxUndo, setLocalMaxUndo] = useState<number>(5) 
  const [showRestartWarning, setShowRestartWarning] = useState<boolean>(false)

  useEffect(() => {
    if (settingsOpen) {
      loadProviders()
      setShowRestartWarning(false) 
      setLocalMaxUndo(useStore.getState().maxUndoSteps) // 每次打开同步全局撤销设置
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
    let pid = editing.id
    if (!pid) {
      pid = `provider-${Date.now()}`
      await api.createProvider({ ...form, id: pid, is_default: false })
      loadProviders()
      setEditing({ ...editing, id: pid })
    } else {
      await api.updateProvider(pid, form)
    }
    const res = await api.testProvider(pid)
    setTestResult(res)
  }

  const fetchModelsList = async () => {
    if (!editing?.id) return
    const m = await api.getModels(editing.id)
    setModels(m || [])
  }

  const saveProvider = async () => {
    if (!editing) return
    if (editing.id && providers.find(p => p.id === editing.id)) {
      await api.updateProvider(editing.id, form)
    } else {
      const id = editing.id || `provider-${Date.now()}`
      await api.createProvider({ ...form, id, is_default: false })
    }
    setEditing(null)
    loadProviders()
  }

  const setDefault = async (id: string) => {
    await api.updateProvider(id, { is_default: true })
    loadProviders()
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
      <div className="modal" onClick={(e) => e.stopPropagation()}>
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
                    <span className="provider-name">{p.name}</span>
                    {p.is_default && <span className="provider-badge">默认</span>}
                  </div>
                  <div className="provider-info">
                    {p.type === 'local' ? '本地' : '云端'} · {p.base_url} · {p.model || '未设置模型'}
                  </div>
                  <div className="provider-actions">
                    <button className="btn-sm primary" onClick={() => startEdit(p)}>编辑</button>
                    {!p.is_default && <button className="btn-sm" onClick={() => setDefault(p.id)}>设为默认</button>}
                    <button className="btn-sm danger" onClick={() => removeProvider(p.id)}>删除</button>
                  </div>
                </div>
              ))}
              <button className="btn-add" onClick={startCreate}>+ 添加新的 API</button>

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
                  <div className="field">
                    <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="qwen2.5:14b" />
                  </div>
                  {editing.id && (
                    <button className="btn-sm" onClick={fetchModelsList} style={{ marginBottom: 0, whiteSpace: 'nowrap' }}>
                      获取模型
                    </button>
                  )}
                </div>
                {models.length > 0 && (
                  <select
                    style={{ marginTop: 6, width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', padding: '6px', borderRadius: '4px', fontFamily: 'var(--font-mono)', fontSize: '12px' }}
                    value={form.model}
                    onChange={(e) => setForm({ ...form, model: e.target.value })}
                  >
                    <option value="">选择模型...</option>
                    {models.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}
              </div>

              {testResult && (
                <div style={{ padding: '8px 12px', background: testResult.ok ? 'rgba(92,158,107,0.1)' : 'rgba(196,92,79,0.1)', borderRadius: '4px', fontSize: '12px', marginBottom: 12, color: testResult.ok ? 'var(--success)' : 'var(--danger)' }}>
                  {testResult.ok ? '连接成功' : `连接失败: ${testResult.error}`}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-sm" onClick={() => setEditing(null)}>取消</button>
                <button className="btn-sm" onClick={testConn}>测试连接</button>
                <button className="btn-sm primary" onClick={saveProvider}>保存</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}