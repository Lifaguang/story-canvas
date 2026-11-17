import { useState, useCallback, useEffect } from 'react'
import {
  Download, Upload, FileText, MessageSquare, Image, Sparkles, AlertTriangle, X,
} from 'lucide-react'
import { useStore } from '../store'
import { api } from '../api'

// 同时兼容后端平铺格式 (version: 2) 与旧版嵌套格式 (canvas.nodes)
interface NormalizedExportPayload {
  version: number
  exportedAt: string
  raw: any
  nodes: Array<{ id: string; type: string; title?: string; [key: string]: any }>
  edges: Array<{ id: string; source: string; target: string; type?: string; note?: string; [key: string]: any }>
  assetCount: number
}

function normalizeExportPayload(parsed: any): NormalizedExportPayload | null {
  if (!parsed || typeof parsed !== 'object') return null
  const nodes = Array.isArray(parsed.nodes)
    ? parsed.nodes
    : Array.isArray(parsed.canvas?.nodes)
    ? parsed.canvas.nodes
    : null
  if (!nodes) return null

  const edges = Array.isArray(parsed.edges)
    ? parsed.edges
    : Array.isArray(parsed.canvas?.edges)
    ? parsed.canvas.edges
    : []

  const assetsObj = parsed.assets && typeof parsed.assets === 'object' ? parsed.assets : {}
  return {
    version: Number(parsed.version || 2),
    exportedAt: String(parsed.exported_at || parsed.exportedAt || ''),
    raw: parsed,
    nodes,
    edges,
    assetCount: Object.keys(assetsObj).length,
  }
}

interface Props {
  isOpen: boolean
  onClose: () => void
}

export default function ImportDialog({ isOpen, onClose }: Props) {
  const refresh = useStore((s) => s.refresh)
  const [file, setFile] = useState<File | null>(null)
  const [payload, setPayload] = useState<NormalizedExportPayload | null>(null)
  const [mode, setMode] = useState<'merge' | 'replace' | 'append'>('merge')
  const [importing, setImporting] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (isOpen) {
      setFile(null)
      setPayload(null)
      setError('')
      setMode('merge')
    }
  }, [isOpen])

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setError('')
    const f = e.target.files?.[0]
    if (!f) return
    setFile(f)

    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result as string)
        const normalized = normalizeExportPayload(parsed)
        if (!normalized) {
          setError('无效的导出文件格式')
          setPayload(null)
          return
        }
        setPayload(normalized)
      } catch {
        setError('JSON 解析失败，请检查文件')
        setPayload(null)
      }
    }
    reader.onerror = () => setError('文件读取失败')
    reader.readAsText(f)
  }, [])

  const handleImport = useCallback(async () => {
    if (!payload) return
    setImporting(true)
    setError('')

    try {
      setProgress('正在导入节点与资产...')
      await api.importCanvas(payload.raw, mode)
      refresh()
      onClose()
    } catch (err: any) {
      setError(err.message || '网络错误，导入失败')
    } finally {
      setImporting(false)
      setProgress('')
    }
  }, [payload, mode, refresh, onClose])

  if (!isOpen) return null

  const typeIcons: Record<string, React.ReactNode> = {
    document: <FileText size={14} />,
    chat: <MessageSquare size={14} />,
    image: <Image size={14} />,
    ai_image: <Sparkles size={14} />,
  }

  const nodeCount = payload?.nodes?.length || 0
  const edgeCount = payload?.edges?.length || 0

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0,0,0,0.5)',
        backdropFilter: 'blur(4px)',
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        style={{
          width: '460px',
          backgroundColor: 'var(--surface-2)',
          border: '1px solid var(--border)',
          borderRadius: '12px',
          padding: '28px 24px',
          boxShadow: '0 8px 32px var(--shadow)',
          color: 'var(--text)',
        }}
      >
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '20px',
        }}>
          <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Download size={18} />
            导入画布
          </h2>
          <button
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--text-muted)',
              cursor: 'pointer',
              padding: '4px',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {!payload && (
          <div style={{ marginBottom: '20px' }}>
            <label
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '12px',
                padding: '32px',
                border: '2px dashed var(--border)',
                borderRadius: '8px',
                cursor: 'pointer',
                color: 'var(--text-muted)',
              }}
            >
              <Upload size={32} />
              <span style={{ fontSize: '14px' }}>选择 .json 导出文件</span>
              <input
                type="file"
                accept=".json"
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
            </label>
            {error && (
              <div style={{
                marginTop: '12px',
                color: 'var(--danger-light)',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}>
                <AlertTriangle size={14} />
                {error}
              </div>
            )}
          </div>
        )}

        {payload && (
          <>
            <div style={{
              backgroundColor: 'var(--surface-3)',
              borderRadius: '8px',
              padding: '14px 16px',
              marginBottom: '20px',
              fontSize: '13px',
            }}>
              <div style={{ marginBottom: '8px', color: 'var(--text-muted)' }}>
                文件: {file?.name}
              </div>
              <div style={{ marginBottom: '8px', color: 'var(--text-muted)' }}>
                导出时间: {payload.exportedAt?.slice(0, 19)}
              </div>
              <div style={{ color: 'var(--text-muted)' }}>
                节点数: {nodeCount} | 连线数: {edgeCount}{payload.assetCount > 0 ? ` | 图片资产: ${payload.assetCount}` : ''}
              </div>
            </div>

            <div style={{ marginBottom: '20px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px', color: 'var(--text-muted)' }}>
                导入模式
              </div>
              {[
                { value: 'append', label: '追加模式（保留原有节点并追加导入）' },
                { value: 'merge', label: '合并模式（同名节点自动加导入标记）' },
                {
                  value: 'replace',
                  label: '替换模式（清空当前画布后导入）',
                  warning: true,
                },
              ].map((opt) => (
                <label
                  key={opt.value}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '10px 12px',
                    marginBottom: '6px',
                    cursor: 'pointer',
                    borderRadius: '6px',
                    backgroundColor: mode === opt.value ? 'var(--surface-3)' : 'transparent',
                    border: mode === opt.value ? '1px solid var(--accent)' : '1px solid transparent',
                    fontSize: '13px',
                  }}
                >
                  <input
                    type="radio"
                    name="importMode"
                    value={opt.value}
                    checked={mode === opt.value}
                    onChange={(e) => setMode(e.target.value as typeof mode)}
                  />
                  {opt.warning && <AlertTriangle size={14} color="var(--danger-light)" />}
                  {opt.label}
                </label>
              ))}
            </div>

            {payload.nodes.length > 0 && (
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px', color: 'var(--text-muted)' }}>
                  预览
                </div>
                <div style={{
                  maxHeight: '120px',
                  overflowY: 'auto',
                  backgroundColor: 'var(--surface-3)',
                  borderRadius: '6px',
                  padding: '8px 12px',
                }}>
                  {payload.nodes.slice(0, 5).map((n) => (
                    <div
                      key={n.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '4px 0',
                        fontSize: '13px',
                      }}
                    >
                      {typeIcons[n.type] || <FileText size={14} />}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {n.title || n.id}
                      </span>
                    </div>
                  ))}
                  {payload.nodes.length > 5 && (
                    <div style={{ fontSize: '12px', color: 'var(--text-muted)', paddingTop: '4px' }}>
                      ... 还有 {payload.nodes.length - 5} 个节点
                    </div>
                  )}
                </div>
              </div>
            )}

            {error && (
              <div style={{
                marginBottom: '16px',
                color: 'var(--danger-light)',
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}>
                <AlertTriangle size={14} />
                {error}
              </div>
            )}

            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button
                onClick={onClose}
                disabled={importing}
                style={{
                  padding: '8px 20px',
                  backgroundColor: 'var(--surface-3)',
                  border: '1px solid var(--border)',
                  borderRadius: '6px',
                  color: 'var(--text)',
                  cursor: importing ? 'not-allowed' : 'pointer',
                  fontSize: '13px',
                }}
              >
                取消
              </button>
              <button
                onClick={handleImport}
                disabled={importing}
                style={{
                  padding: '8px 20px',
                  backgroundColor: importing ? 'var(--surface-3)' : 'var(--accent)',
                  border: 'none',
                  borderRadius: '6px',
                  color: importing ? 'var(--text-muted)' : 'var(--text-on-accent)',
                  cursor: importing ? 'not-allowed' : 'pointer',
                  fontSize: '13px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                {importing ? progress || '导入中...' : (
                  <>
                    <Download size={14} />
                    确认导入
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
