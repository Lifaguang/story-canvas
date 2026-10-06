import React, { useEffect, useState } from 'react'
import { X, Settings, Plus, Trash2, CheckCircle2, RefreshCw } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'
import type { ProviderData } from '../../types'

export default function SettingsModal() {
  const { settingsOpen, setSettingsOpen } = useAppStore()
  const [providers, setProviders] = useState<ProviderData[]>([])
  const [maxNodes, setMaxNodes] = useState(30)
  const [editingProvider, setEditingProvider] = useState<Partial<ProviderData> | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<Record<string, string>>({})
  const [availableModels, setAvailableModels] = useState<Record<string, string[]>>({})

  const loadData = async () => {
    try {
      const [plist, mRes] = await Promise.all([api.getProviders(), api.getMaxNodes()])
      setProviders(plist || [])
      setMaxNodes(mRes.max_upstream_nodes || 30)
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    if (settingsOpen) {
      loadData()
    }
  }, [settingsOpen])

  if (!settingsOpen) return null

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingProvider || !editingProvider.name || !editingProvider.base_url) return
    try {
      if (editingProvider.id) {
        await api.updateProvider(editingProvider.id, editingProvider)
      } else {
        await api.createProvider(editingProvider)
      }
      setEditingProvider(null)
      loadData()
    } catch (err: any) {
      alert(`保存 Provider 失败: ${err.message}`)
    }
  }

  const handleDeleteProvider = async (id: string) => {
    if (!confirm('确定要删除此模型服务渠道吗？')) return
    try {
      await api.deleteProvider(id)
      loadData()
    } catch (err: any) {
      alert(`删除失败: ${err.message}`)
    }
  }

  const handleTestProvider = async (id: string) => {
    setTestingId(id)
    try {
      const res = await api.testProvider(id)
      setTestResult((prev) => ({ ...prev, [id]: res.message || '连接正常' }))
      // 顺便拉取模型列表
      const models = await api.getModels(id)
      setAvailableModels((prev) => ({ ...prev, [id]: models }))
    } catch (err: any) {
      setTestResult((prev) => ({ ...prev, [id]: `失败: ${err.message}` }))
    } finally {
      setTestingId(null)
    }
  }

  const handleUpdateMaxNodes = async (val: number) => {
    setMaxNodes(val)
    try {
      await api.updateMaxNodes(val)
    } catch (err) {
      console.error(err)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4">
      <div className="flex h-[80vh] w-full max-w-3xl flex-col rounded-3xl border border-canvas-border bg-canvas-panel shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-canvas-border px-6 py-4 bg-canvas-bg/50">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500/10 text-blue-400">
              <Settings className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-canvas-text">工作室设置与模型渠道</h2>
              <p className="text-[11px] text-canvas-muted">配置本地 LLaMA/LM Studio 或云端大模型服务</p>
            </div>
          </div>
          <button
            onClick={() => setSettingsOpen(false)}
            className="rounded-lg p-1.5 text-canvas-muted hover:bg-canvas-hover hover:text-canvas-text transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* 溯源深度设置 */}
          <div className="rounded-2xl border border-canvas-border bg-canvas-bg/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-canvas-text">最大上游溯源段数</span>
                <p className="text-[11px] text-canvas-muted">
                  控制 AI 向上溯源依赖节点的最大数量（3~50 节点，防止显存与 Token 超载）
                </p>
              </div>
              <span className="rounded-lg bg-blue-500/10 px-3 py-1 font-mono text-xs font-bold text-blue-400">
                {maxNodes} 段
              </span>
            </div>
            <input
              type="range"
              min={3}
              max={50}
              value={maxNodes}
              onChange={(e) => handleUpdateMaxNodes(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>

          {/* Provider 列表 */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-canvas-text">API Provider 渠道列表</span>
              <button
                onClick={() =>
                  setEditingProvider({
                    name: '本地/自定义模型',
                    type: 'local',
                    base_url: 'http://localhost:11434/v1',
                    model: '',
                    is_default: providers.length === 0,
                  })
                }
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增渠道</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {providers.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-2xl border border-canvas-border bg-canvas-bg/80 p-4 shadow-sm"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-canvas-text">{p.name}</span>
                      {p.is_default && (
                        <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-blue-400 border border-blue-500/30">
                          默认使用
                        </span>
                      )}
                      <span className="text-[10px] text-canvas-muted font-mono">{p.type}</span>
                    </div>
                    <div className="font-mono text-[11px] text-canvas-muted truncate max-w-md">
                      {p.base_url} · 模型: <span className="text-canvas-text">{p.model || '未设定'}</span>
                    </div>
                    {testResult[p.id] && (
                      <div className="text-[11px] text-blue-400">{testResult[p.id]}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleTestProvider(p.id)}
                      disabled={testingId === p.id}
                      className="rounded-lg border border-canvas-border px-2.5 py-1 text-xs text-canvas-muted hover:text-canvas-text hover:bg-canvas-hover transition"
                    >
                      {testingId === p.id ? '测试中...' : '测试连接'}
                    </button>
                    <button
                      onClick={() => setEditingProvider(p)}
                      className="rounded-lg border border-canvas-border px-2.5 py-1 text-xs text-canvas-muted hover:text-canvas-text hover:bg-canvas-hover transition"
                    >
                      编辑
                    </button>
                    <button
                      onClick={() => handleDeleteProvider(p.id)}
                      className="rounded-lg p-1.5 text-canvas-muted hover:text-red-400 hover:bg-red-500/10 transition"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 编辑 Provider 浮窗 */}
        {editingProvider && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-md rounded-2xl border border-canvas-border bg-canvas-panel p-6 shadow-2xl space-y-4">
              <h3 className="text-sm font-bold text-canvas-text">编辑 Provider 渠道</h3>
              <form onSubmit={handleSaveProvider} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-canvas-muted mb-1">渠道名称</label>
                  <input
                    type="text"
                    required
                    value={editingProvider.name || ''}
                    onChange={(e) => setEditingProvider({ ...editingProvider, name: e.target.value })}
                    className="w-full rounded-xl border border-canvas-border bg-canvas-bg px-3 py-2 text-xs text-canvas-text focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-canvas-muted mb-1">API Base URL</label>
                  <input
                    type="text"
                    required
                    value={editingProvider.base_url || ''}
                    onChange={(e) => setEditingProvider({ ...editingProvider, base_url: e.target.value })}
                    placeholder="如 http://localhost:8080/v1 或 https://api.deepseek.com/v1"
                    className="w-full rounded-xl border border-canvas-border bg-canvas-bg px-3 py-2 text-xs font-mono text-canvas-text focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-canvas-muted mb-1">API Key (本地可空)</label>
                  <input
                    type="password"
                    value={editingProvider.api_key || ''}
                    onChange={(e) => setEditingProvider({ ...editingProvider, api_key: e.target.value })}
                    className="w-full rounded-xl border border-canvas-border bg-canvas-bg px-3 py-2 text-xs font-mono text-canvas-text focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-canvas-muted mb-1">模型名称 (Model)</label>
                  <input
                    type="text"
                    value={editingProvider.model || ''}
                    onChange={(e) => setEditingProvider({ ...editingProvider, model: e.target.value })}
                    placeholder="如 deepseek-chat 或 qwen2.5:7b"
                    className="w-full rounded-xl border border-canvas-border bg-canvas-bg px-3 py-2 text-xs font-mono text-canvas-text focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="is_default"
                    checked={editingProvider.is_default || false}
                    onChange={(e) => setEditingProvider({ ...editingProvider, is_default: e.target.checked })}
                    className="rounded"
                  />
                  <label htmlFor="is_default" className="text-xs text-canvas-muted cursor-pointer">
                    设为全局默认 AI 渠道
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingProvider(null)}
                    className="rounded-xl px-3 py-2 text-xs text-canvas-muted hover:bg-canvas-hover transition"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition"
                  >
                    保存
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
