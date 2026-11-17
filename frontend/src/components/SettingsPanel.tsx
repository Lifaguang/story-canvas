import { useState, useEffect } from 'react'
import { Lightbulb, Palette, CheckCircle2, AlertCircle, RefreshCw, Loader2 } from 'lucide-react'
import { useStore } from '../store'
import { api, imageGenApi } from '../api'
import { ProviderData } from '../types'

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

  // 🎨 生图模型配置状态
  const [imageModelPath, setImageModelPath] = useState('')
  const [activeLoadedPath, setActiveLoadedPath] = useState('')
  const [precisionMode, setPrecisionMode] = useState<'gpu_8bit' | 'cpu_bfloat16'>('gpu_8bit')
  const [activeLoadedMode, setActiveLoadedMode] = useState<'gpu_8bit' | 'cpu_bfloat16'>('gpu_8bit')
  const [imageGenIsTurbo, setImageGenIsTurbo] = useState<boolean | null>(null)
  const [imageGenDefaultSteps, setImageGenDefaultSteps] = useState<number>(40)
  const [imageGenStatus, setImageGenStatus] = useState<'ready' | 'standby' | 'offline'>('offline')
  const [imageGenGpu, setImageGenGpu] = useState('')
  const [imageGenCandidates, setImageGenCandidates] = useState<string[]>([])
  const [savingImageModel, setSavingImageModel] = useState(false)
  const [imageModelFeedback, setImageModelFeedback] = useState<{ ok: boolean; msg: string } | null>(null)

  useEffect(() => {
    if (settingsOpen) {
      loadProviders()
      loadImageModelConfig()
      api.getMaxNodes()
        .then((res) => setMaxNodes(res.max_upstream_nodes))
        .catch(() => {})
      setShowRestartWarning(false)
      setLocalMaxUndo(useStore.getState().maxUndoSteps)
    }
  }, [settingsOpen])

  if (!settingsOpen) return null

  const loadProviders = () => api.getProviders().then(setProviders)

  const loadImageModelConfig = async () => {
    setImageModelFeedback(null)
    try {
      const mainRes = await api.getImageModel().catch(() => ({ model_path: '', precision_mode: undefined }))
      if (mainRes.model_path) {
        setImageModelPath(mainRes.model_path)
      }
      if (mainRes.precision_mode === 'cpu_bfloat16' || mainRes.precision_mode === 'gpu_8bit') {
        setPrecisionMode(mainRes.precision_mode)
      }

      const imgConfig = await imageGenApi.getConfig()
      if (imgConfig.status !== 'offline') {
        setImageGenStatus(imgConfig.status as any)
        setActiveLoadedPath(imgConfig.model_path || '')
        if (typeof imgConfig.is_turbo === 'boolean') {
          setImageGenIsTurbo(imgConfig.is_turbo)
        }
        if (typeof imgConfig.default_steps === 'number') {
          setImageGenDefaultSteps(imgConfig.default_steps)
        }
        if (imgConfig.precision_mode === 'cpu_bfloat16' || imgConfig.precision_mode === 'gpu_8bit') {
          setPrecisionMode(imgConfig.precision_mode)
          setActiveLoadedMode(imgConfig.precision_mode)
        }
        if (!mainRes.model_path && imgConfig.model_path) {
          setImageModelPath(imgConfig.model_path)
        }
        if (imgConfig.gpu) setImageGenGpu(imgConfig.gpu)
        if (imgConfig.candidate_paths) setImageGenCandidates(imgConfig.candidate_paths)
      } else {
        setImageGenStatus('offline')
        setImageGenIsTurbo(null)
      }
    } catch {
      setImageGenStatus('offline')
      setImageGenIsTurbo(null)
    }
  }

  const handleSaveImageModel = async () => {
    const trimmed = imageModelPath.trim()
    if (!trimmed) {
      setImageModelFeedback({ ok: false, msg: '请输入有效的模型绝对路径' })
      return
    }

    setSavingImageModel(true)
    setImageModelFeedback(null)

    try {
      // 1. 同步保存到系统配置 SQLite + config.json（同时保留 precision_mode，离线也不丢失）
      await api.updateImageModel({ model_path: trimmed, precision_mode: precisionMode })

      // 2. 若生图服务在线，通知服务热加载新模型与精度模式
      if (imageGenStatus !== 'offline') {
        const res = await imageGenApi.updateConfig({
          model_path: trimmed,
          precision_mode: precisionMode,
        })
        if (res.ok) {
          setImageGenStatus('ready')
          setActiveLoadedPath(res.model_path || trimmed)
          if (typeof res.is_turbo === 'boolean') setImageGenIsTurbo(res.is_turbo)
          if (typeof res.default_steps === 'number') setImageGenDefaultSteps(res.default_steps)
          if (res.precision_mode === 'cpu_bfloat16' || res.precision_mode === 'gpu_8bit') {
            setPrecisionMode(res.precision_mode)
            setActiveLoadedMode(res.precision_mode)
          }
          setImageModelFeedback({
            ok: true,
            msg: res.message || '模型与运行模式已保存，服务已成功就绪！',
          })
        }
      } else {
        setImageModelFeedback({
          ok: true,
          msg: '模型路径与精度模式已保存！启动生图服务 start.sh 时将自动生效。',
        })
      }
    } catch (err: any) {
      setImageModelFeedback({
        ok: false,
        msg: err.message || '保存模型配置失败，请检查路径是否存在',
      })
    } finally {
      setSavingImageModel(false)
    }
  }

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
              {/* 🎨 本地 AI 生图模型 (Qwen-Image-2.1) 配置区 */}
              {/* ═════════════════════════════════════════════════════ */}
              <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px dashed var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Palette size={16} style={{ color: 'var(--accent)' }} />
                    <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text)' }}>
                      本地 AI 生图模型 (Qwen-Image-2.1)
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        padding: '2px 8px',
                        borderRadius: '12px',
                        fontWeight: 500,
                        background:
                          imageGenStatus === 'ready'
                            ? 'rgba(34, 197, 94, 0.15)'
                            : imageGenStatus === 'standby'
                            ? 'rgba(234, 179, 8, 0.15)'
                            : 'rgba(148, 163, 184, 0.15)',
                        color:
                          imageGenStatus === 'ready'
                            ? '#22c55e'
                            : imageGenStatus === 'standby'
                            ? '#eab308'
                            : 'var(--text-muted)',
                        border: `1px solid ${
                          imageGenStatus === 'ready'
                            ? 'rgba(34, 197, 94, 0.3)'
                            : imageGenStatus === 'standby'
                            ? 'rgba(234, 179, 8, 0.3)'
                            : 'rgba(148, 163, 184, 0.2)'
                        }`,
                      }}
                    >
                      {imageGenStatus === 'ready'
                        ? `🟢 已就绪 ${imageGenGpu ? `(${imageGenGpu})` : ''}`
                        : imageGenStatus === 'standby'
                        ? '🟡 在线 (等待加载)'
                        : '⚪ 服务未启动 (:8099)'}
                    </span>
                    <button
                      className="btn-sm"
                      onClick={loadImageModelConfig}
                      title="刷新检测生图服务状态"
                      style={{ padding: '2px 6px', display: 'flex', alignItems: 'center' }}
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>
                </div>

                <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px', lineHeight: 1.4 }}>
                  支持将 Qwen-Image-2.1 / Diffusers 权重存放在任意磁盘或路径。模型常驻显存，调用无额外延迟。
                </p>

                {activeLoadedPath && (
                  <div
                    style={{
                      fontSize: '11px',
                      color: 'var(--text-muted)',
                      marginBottom: '10px',
                      wordBreak: 'break-all',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <span>
                      当前加载模型: <code style={{ color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>{activeLoadedPath}</code>
                    </span>
                    <span
                      style={{
                        padding: '1px 6px',
                        borderRadius: '4px',
                        fontSize: '10px',
                        fontWeight: 600,
                        background: activeLoadedMode === 'gpu_8bit' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                        color: activeLoadedMode === 'gpu_8bit' ? '#22c55e' : '#3b82f6',
                        border: `1px solid ${activeLoadedMode === 'gpu_8bit' ? 'rgba(34, 197, 94, 0.3)' : 'rgba(59, 130, 246, 0.3)'}`,
                      }}
                    >
                      {activeLoadedMode === 'gpu_8bit' ? '⚡ GPU 8-bit 极速高精度' : '💎 CPU bfloat16 纯血全精度'}
                    </span>
                    {imageGenIsTurbo !== null && (
                      <span
                        style={{
                          padding: '1px 6px',
                          borderRadius: '4px',
                          fontSize: '10px',
                          fontWeight: 600,
                          background: imageGenIsTurbo ? 'rgba(200, 155, 94, 0.16)' : 'rgba(168, 85, 247, 0.15)',
                          color: imageGenIsTurbo ? 'var(--accent)' : '#a855f7',
                          border: `1px solid ${imageGenIsTurbo ? 'rgba(200, 155, 94, 0.35)' : 'rgba(168, 85, 247, 0.3)'}`,
                        }}
                      >
                        {imageGenIsTurbo ? `🚀 Turbo (${imageGenDefaultSteps}步快画)` : `🎨 标准精绘 (${imageGenDefaultSteps}步)`}
                      </span>
                    )}
                  </div>
                )}

                {/* 精度与计算模式选择 */}
                <div style={{ marginBottom: '12px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text)', display: 'block', marginBottom: '6px' }}>
                    计算运行模式 (支持任意切换)
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div
                      onClick={() => setPrecisionMode('gpu_8bit')}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '6px',
                        border: `1.5px solid ${precisionMode === 'gpu_8bit' ? 'var(--accent)' : 'var(--border)'}`,
                        background: precisionMode === 'gpu_8bit' ? 'rgba(99, 102, 241, 0.1)' : 'var(--surface, rgba(255,255,255,0.03))',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                        <span style={{ fontSize: '13px', fontWeight: 600, color: precisionMode === 'gpu_8bit' ? 'var(--accent)' : 'var(--text)' }}>
                          ⚡ GPU 8-bit 极速模式
                        </span>
                        <span style={{ fontSize: '10px', padding: '1px 5px', borderRadius: '4px', background: 'rgba(34, 197, 94, 0.2)', color: '#22c55e', fontWeight: 600 }}>
                          推荐
                        </span>
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                        文本编码仅需 0.2 秒，整图约 3.2~4 秒。显存占用 ~23.8GB (内置 VAE Tiling 防爆显存)。
                      </div>
                    </div>

                    <div
                      onClick={() => setPrecisionMode('cpu_bfloat16')}
                      style={{
                        padding: '9px 12px',
                        borderRadius: '6px',
                        border: `1.5px solid ${precisionMode === 'cpu_bfloat16' ? 'var(--accent)' : 'var(--border)'}`,
                        background: precisionMode === 'cpu_bfloat16' ? 'rgba(99, 102, 241, 0.1)' : 'var(--surface, rgba(255,255,255,0.03))',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                        <span style={{ fontSize: '13px', fontWeight: 600, color: precisionMode === 'cpu_bfloat16' ? 'var(--accent)' : 'var(--text)' }}>
                          💎 CPU bfloat16 纯血模式
                        </span>
                        <span style={{ fontSize: '10px', padding: '1px 5px', borderRadius: '4px', background: 'rgba(59, 130, 246, 0.2)', color: '#3b82f6', fontWeight: 600 }}>
                          零量化
                        </span>
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                        100% 纯血全精度，原生整图 VAE 全局解码。CPU 计算编码 (短词约 6s，长词约 15s)。
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                  <input
                    type="text"
                    value={imageModelPath}
                    onChange={(e) => setImageModelPath(e.target.value)}
                    placeholder="输入模型绝对路径，如 /home/guang/models/qwen2.1-turbo"
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      fontSize: '13px',
                      background: 'var(--bg-input, var(--surface))',
                      border: '1px solid var(--border)',
                      borderRadius: '4px',
                      color: 'var(--text)',
                      fontFamily: 'var(--font-mono)',
                    }}
                  />
                  <button
                    className="btn-sm primary"
                    onClick={handleSaveImageModel}
                    disabled={savingImageModel}
                    style={{ display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}
                  >
                    {savingImageModel ? (
                      <>
                        <Loader2 size={13} className="spin" />
                        保存并热加载中...
                      </>
                    ) : (
                      '保存并生效'
                    )}
                  </button>
                </div>

                {imageGenCandidates.length > 0 && (
                  <div style={{ marginBottom: '10px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginRight: '6px' }}>
                      检测到本地推荐路径:
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                      {imageGenCandidates.map((cand) => (
                        <button
                          key={cand}
                          type="button"
                          onClick={() => setImageModelPath(cand)}
                          style={{
                            fontSize: '11px',
                            padding: '2px 8px',
                            background: 'var(--surface-hover, rgba(255,255,255,0.06))',
                            border: '1px solid var(--border)',
                            borderRadius: '12px',
                            color: 'var(--text)',
                            cursor: 'pointer',
                            fontFamily: 'var(--font-mono)',
                          }}
                        >
                          {cand}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {imageModelFeedback && (
                  <div
                    style={{
                      padding: '8px 12px',
                      borderRadius: '4px',
                      fontSize: '12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      marginBottom: '10px',
                      background: imageModelFeedback.ok
                        ? 'rgba(34, 197, 94, 0.1)'
                        : 'rgba(239, 68, 68, 0.1)',
                      color: imageModelFeedback.ok ? '#22c55e' : '#ef4444',
                      border: `1px solid ${
                        imageModelFeedback.ok
                          ? 'rgba(34, 197, 94, 0.3)'
                          : 'rgba(239, 68, 68, 0.3)'
                      }`,
                    }}
                  >
                    {imageModelFeedback.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                    <span>{imageModelFeedback.msg}</span>
                  </div>
                )}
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
                    style={{ marginTop: 6, width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)', padding: '6px', borderRadius: '4px', fontFamily: 'var(--font-mono)', fontSize: '12px' }}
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