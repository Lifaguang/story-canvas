import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Palette,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Upload,
  Plus,
  Trash2,
  Sliders,
  Star,
  ChevronDown,
  ChevronUp,
  Cpu,
  Pin,
} from 'lucide-react'
import {
  comfyApi,
  type ComfyWorkflowData,
  type ComfyWorkflowMapping,
  type ComfyNodeInfo,
  type ComfyFieldRef,
} from '../api'
import ComfyNodeInspector from './ComfyNodeInspector'
import { parseNodesLocally } from '../utils/comfyWorkflow'

const CATEGORY_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  universal: { label: '全能通用 (0/1/多图自动)', color: 'var(--warning-text)', bg: 'var(--warning-bg)' },
  t2i: { label: '文生图 (T2I)', color: 'var(--success-text)', bg: 'var(--success-bg)' },
  edit: { label: '参考生图', color: 'var(--accent)', bg: 'var(--accent-soft)' },
  multi: { label: '参考生图 (多槽)', color: 'var(--doc-role-color)', bg: 'var(--doc-role-bg)' },
  video: { label: '视频生成', color: 'var(--accent)', bg: 'var(--accent-soft)' },
}

const CATEGORY_SORT_ORDER: Record<string, number> = {
  t2i: 0,
  edit: 1,
  multi: 2,
  universal: 3,
  video: 4,
}

function encodeFieldRef(ref?: ComfyFieldRef | null): string {
  if (!ref || !ref.node_id || !ref.field) return ''
  return `${ref.node_id}:::${ref.field}`
}

function decodeFieldRef(val: string): ComfyFieldRef | undefined {
  if (!val || !val.includes(':::')) return undefined
  const [node_id, field] = val.split(':::')
  if (!node_id || !field) return undefined
  return { node_id, field }
}

export default function ComfySettingsSection() {
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:8188')
  const [online, setOnline] = useState(false)
  const [gpuName, setGpuName] = useState('')
  const [vramFree, setVramFree] = useState<number>(0)
  const [vramTotal, setVramTotal] = useState<number>(0)
  const [comfyVersion, setComfyVersion] = useState('')
  const [savingUrl, setSavingUrl] = useState(false)
  const [workflows, setWorkflows] = useState<ComfyWorkflowData[]>([])
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null)

  // 工作流编辑器 & 可视化映射器状态
  const [editingWf, setEditingWf] = useState<{
    id?: string
    name: string
    category: 'universal' | 't2i' | 'edit' | 'multi' | 'video'
    is_default: boolean
    workflow_json: string
    mapping: ComfyWorkflowMapping
  } | null>(null)
  const [parsedNodes, setParsedNodes] = useState<ComfyNodeInfo[]>([])
  const [parsing, setParsing] = useState(false)
  const [savingWf, setSavingWf] = useState(false)
  const [showRawJson, setShowRawJson] = useState(false)
  const [editorTab, setEditorTab] = useState<'nodes' | 'mapping'>('nodes')

  const loadConfig = async () => {
    try {
      const cfg = await comfyApi.getConfig()
      setBaseUrl(cfg.base_url || 'http://127.0.0.1:8188')
      setOnline(Boolean(cfg.online))
      setGpuName(cfg.gpu_name || cfg.gpu || '')
      setVramFree(cfg.vram_free_gb || 0)
      setVramTotal(cfg.vram_total_gb || 0)
      setComfyVersion(cfg.comfy_version || '')
      setWorkflows(cfg.workflows || [])
    } catch (err: any) {
      setOnline(false)
    }
  }

  useEffect(() => {
    loadConfig()
  }, [])

  const handleSaveBaseUrl = async () => {
    setSavingUrl(true)
    setFeedback(null)
    try {
      const res = await comfyApi.updateConfig(baseUrl.trim() || 'http://127.0.0.1:8188')
      setBaseUrl(res.base_url)
      setOnline(Boolean(res.online))
      setGpuName(res.gpu_name || res.gpu || '')
      setVramFree(res.vram_free_gb || 0)
      setVramTotal(res.vram_total_gb || 0)
      setComfyVersion(res.comfy_version || '')
      setFeedback({
        ok: true,
        msg: res.online
          ? `已连接 ComfyUI ${res.comfy_version ? `v${res.comfy_version}` : ''} (${res.gpu_name || 'GPU 就绪'})`
          : 'ComfyUI 地址已保存（当前未检测到实例在线，请确认 ComfyUI 已启动）',
      })
    } catch (err: any) {
      setFeedback({ ok: false, msg: err.message || '保存 ComfyUI 地址失败' })
    } finally {
      setSavingUrl(false)
    }
  }

  const handleOpenEditor = async (wf?: ComfyWorkflowData) => {
    setFeedback(null)
    if (!wf) {
      setEditingWf({
        name: '新建 ComfyUI 工作流',
        category: 't2i',
        is_default: false,
        workflow_json: '',
        mapping: {},
      })
      setParsedNodes([])
      setShowRawJson(true)
      setEditorTab('mapping')
      return
    }

    setEditingWf({
      id: wf.id,
      name: wf.name,
      category: (wf.category as 'universal' | 't2i' | 'edit' | 'multi') || 't2i',
      is_default: wf.is_default,
      workflow_json: wf.workflow_json,
      mapping: wf.mapping || {},
    })
    setShowRawJson(false)
    setEditorTab('nodes')
    // 先本地秒开完整节点列表，再用实时 ComfyUI /object_info 丰富下拉枚举和参数区间
    setParsedNodes(parseNodesLocally(wf.workflow_json))

    setParsing(true)
    try {
      const inspected = await comfyApi.inspectWorkflow(wf.id)
      if (inspected?.nodes?.length) {
        setParsedNodes(inspected.nodes)
      }
    } catch {
      try {
        const res = await comfyApi.parseWorkflow(wf.workflow_json)
        setParsedNodes(res.nodes || [])
      } catch {
        // 保留本地兜底解析结果
      }
    } finally {
      setParsing(false)
    }
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    try {
      const text = await file.text()
      setParsing(true)
      setFeedback(null)
      const res = await comfyApi.parseWorkflow(text)
      const baseName = file.name.replace(/\.json$/i, '')
      setParsedNodes(res.nodes || [])
      setEditingWf({
        name: baseName || '导入的工作流',
        category: res.suggested_category || 't2i',
        is_default: true,
        workflow_json: text,
        mapping: res.suggested_mapping || {},
      })
      setShowRawJson(false)
      setEditorTab('nodes')
      setFeedback({
        ok: true,
        msg:
          res.suggested_category === 'universal'
            ? `已解析「${file.name}」(${res.nodes.length} 个节点)，识别为【全能通用】工作流（自动适配 0 图 / 单图 / 多图，空闲参考槽自动断线）！`
            : `已解析「${file.name}」(${res.nodes.length} 个节点)，已展开完整节点参数与自动映射，请核对后保存。`,
      })
    } catch (err: any) {
      setFeedback({
        ok: false,
        msg: err.message || '解析工作流 JSON 失败，请确认使用 ComfyUI 的 Save (API Format) 导出',
      })
    } finally {
      setParsing(false)
    }
  }

  const handleAutoAnalyzeJson = async () => {
    if (!editingWf?.workflow_json.trim()) {
      setFeedback({ ok: false, msg: '请先粘贴或导入 ComfyUI API 格式的 JSON 内容' })
      return
    }
    setParsing(true)
    setFeedback(null)
    try {
      const res = await comfyApi.parseWorkflow(editingWf.workflow_json)
      setParsedNodes(res.nodes || [])
      setEditingWf((prev) =>
        prev
          ? {
              ...prev,
              category: res.suggested_category || prev.category,
              mapping: {
                ...(res.suggested_mapping || prev.mapping),
                exposed_params: prev.mapping.exposed_params,
              },
            }
          : null,
      )
      setFeedback({
        ok: true,
        msg: `成功解析 ${res.nodes.length} 个 ComfyUI 节点（含 /object_info 实时参数），并已完成自动映射推导！`,
      })
    } catch (err: any) {
      setFeedback({ ok: false, msg: err.message || 'JSON 解析失败' })
    } finally {
      setParsing(false)
    }
  }

  // 直接修改工作流模板中某节点的默认参数值
  const handleUpdateWorkflowNodeValue = (nodeId: string, fieldName: string, value: any) => {
    setEditingWf((prev) => {
      if (!prev) return null
      try {
        const graph = JSON.parse(prev.workflow_json)
        if (graph?.[nodeId]?.inputs) {
          graph[nodeId].inputs[fieldName] = value
          return { ...prev, workflow_json: JSON.stringify(graph, null, 2) }
        }
      } catch {
        // ignore invalid raw json
      }
      return prev
    })
    setParsedNodes((prev) =>
      prev.map((n) =>
        n.id !== nodeId
          ? n
          : {
              ...n,
              fields: n.fields.map((f) => {
                if (f.name !== fieldName) return f
                const s = typeof value === 'string' ? value : JSON.stringify(value)
                return {
                  ...f,
                  value,
                  preview: s && s.length > 36 ? s.slice(0, 36) + '...' : s,
                }
              }),
            },
      ),
    )
  }

  const handleToggleExposed = (ref: ComfyFieldRef) => {
    setEditingWf((prev) => {
      if (!prev) return null
      const cur = prev.mapping.exposed_params || []
      const exists = cur.some((r) => r.node_id === ref.node_id && r.field === ref.field)
      const next = exists
        ? cur.filter((r) => !(r.node_id === ref.node_id && r.field === ref.field))
        : [...cur, ref]
      return {
        ...prev,
        mapping: { ...prev.mapping, exposed_params: next },
      }
    })
  }

  const handleQuickAssignRole = (
    role: 'prompt' | 'negative_prompt' | 'seed' | 'steps' | 'cfg' | 'image' | 'output',
    ref: ComfyFieldRef,
  ) => {
    setEditingWf((prev) => {
      if (!prev) return null
      const m = { ...prev.mapping }
      if (role === 'output') {
        m.output_node_id = m.output_node_id === ref.node_id ? '' : ref.node_id
      } else if (role === 'image') {
        const cur = m.images || []
        const exists = cur.some((im) => im.node_id === ref.node_id && im.field === ref.field)
        m.images = exists
          ? cur.filter((im) => !(im.node_id === ref.node_id && im.field === ref.field))
          : [...cur, ref]
      } else {
        const curRef = m[role]
        const isSame = curRef && curRef.node_id === ref.node_id && curRef.field === ref.field
        m[role] = isSame ? undefined : ref
      }
      return { ...prev, mapping: m }
    })
  }

  const handleSaveWorkflow = async () => {
    if (!editingWf) return
    if (!editingWf.workflow_json.trim()) {
      setFeedback({ ok: false, msg: '工作流 JSON 不能为空' })
      return
    }
    setSavingWf(true)
    setFeedback(null)
    try {
      if (editingWf.id) {
        await comfyApi.updateWorkflow(editingWf.id, {
          name: editingWf.name.trim() || '未命名工作流',
          category: editingWf.category,
          is_default: editingWf.is_default,
          workflow_json: editingWf.workflow_json,
          mapping: editingWf.mapping,
        })
      } else {
        await comfyApi.createWorkflow({
          name: editingWf.name.trim() || '未命名工作流',
          category: editingWf.category,
          is_default: editingWf.is_default,
          workflow_json: editingWf.workflow_json,
          mapping: editingWf.mapping,
        })
      }
      const list = await comfyApi.getWorkflows()
      setWorkflows(list)
      setEditingWf(null)
      setFeedback({ ok: true, msg: '工作流模板与参数映射已保存！' })
    } catch (err: any) {
      setFeedback({ ok: false, msg: err.message || '保存工作流失败' })
    } finally {
      setSavingWf(false)
    }
  }

  const handleSetDefault = async (wf: ComfyWorkflowData) => {
    try {
      await comfyApi.updateWorkflow(wf.id, { is_default: true, category: wf.category })
      const list = await comfyApi.getWorkflows()
      setWorkflows(list)
    } catch (err: any) {
      setFeedback({ ok: false, msg: err.message || '设置默认模板失败' })
    }
  }

  const handleDeleteWorkflow = async (wf: ComfyWorkflowData) => {
    try {
      await comfyApi.deleteWorkflow(wf.id)
      const list = await comfyApi.getWorkflows()
      setWorkflows(list)
      if (editingWf?.id === wf.id) {
        setEditingWf(null)
      }
    } catch (err: any) {
      setFeedback({ ok: false, msg: err.message || '删除工作流失败' })
    }
  }

  // 构建所有可选字段列表（供下拉映射器使用）
  const buildFieldOptions = (filterType?: 'string' | 'number' | 'image') => {
    const opts: Array<{ value: string; label: string }> = []
    for (const n of parsedNodes) {
      if (filterType === 'image') {
        const isImageLoader =
          n.class_type.toLowerCase().includes('loadimage') ||
          n.fields.some((f) => f.name === 'image')
        if (!isImageLoader) continue
      }
      for (const f of n.fields) {
        if (filterType === 'string' && f.type !== 'string' && f.type !== 'combo') continue
        if (filterType === 'number' && f.type !== 'number') continue
        if (filterType === 'image' && f.type !== 'string' && f.type !== 'combo') continue
        const previewText = f.preview ? ` = ${f.preview}` : ''
        opts.push({
          value: `${n.id}:::${f.name}`,
          label: `#${n.id} ${n.title} [${n.class_type}] → .${f.name}${previewText}`,
        })
      }
    }
    return opts
  }

  const stringFieldOpts = buildFieldOptions('string')
  const numberFieldOpts = buildFieldOptions('number')
  const imageFieldOpts = buildFieldOptions('image')

  return (
    <div
      style={{
        background: 'var(--surface-subtle)',
        border: '1px solid var(--border)',
        borderRadius: '8px',
        padding: '14px 16px',
        marginBottom: '20px',
        width: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
      }}
    >
      {/* 顶部标题栏 + 在线状态 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Palette size={16} color="var(--accent)" />
          <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text)' }}>
            ComfyUI 生图与工作流引擎
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span
            style={{
              fontSize: '11px',
              padding: '2px 8px',
              borderRadius: '999px',
              fontWeight: 600,
              background: online ? 'var(--success-bg)' : 'var(--surface-2)',
              color: online ? 'var(--success-text)' : 'var(--text-muted)',
              border: `1px solid ${online ? 'var(--success-border)' : 'var(--border)'}`,
            }}
          >
            {online
              ? `🟢 ComfyUI 在线${gpuName ? ` · ${gpuName}` : ''}${vramTotal > 0 ? ` (${vramFree}/${vramTotal}GB 空闲)` : ''}`
              : '⚪ ComfyUI 未连接'}
          </span>
          <button
            className="btn-sm"
            onClick={loadConfig}
            title="刷新检测 ComfyUI 状态"
            style={{ padding: '3px 6px', display: 'flex', alignItems: 'center' }}
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '10px', lineHeight: 1.45 }}>
        直接复用本地或局域网 ComfyUI 的极致显存管理（Tiled VAE / 自动卸载防爆显存），支持导入任意自定义工作流 JSON（Qwen-Image / Flux / SDXL / ControlNet 等）。
      </p>

      {/* ComfyUI 服务地址栏 */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', minWidth: 0 }}>
        <input
          type="text"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="ComfyUI 地址，默认 http://127.0.0.1:8188"
          style={{
            flex: 1,
            minWidth: 0,
            padding: '7px 10px',
            fontSize: '12.5px',
            background: 'var(--bg-input, var(--surface))',
            border: '1px solid var(--border)',
            borderRadius: '4px',
            color: 'var(--text)',
            fontFamily: 'var(--font-mono)',
          }}
        />
        <button
          className="btn-sm primary"
          onClick={handleSaveBaseUrl}
          disabled={savingUrl}
          style={{ display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}
        >
          {savingUrl ? <Loader2 size={13} className="spin" /> : null}
          <span>{savingUrl ? '检测中...' : '测试并保存地址'}</span>
        </button>
      </div>

      {/* 反馈提示条 */}
      {feedback && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: '5px',
            fontSize: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            marginBottom: '12px',
            background: feedback.ok ? 'var(--success-bg)' : 'var(--danger-bg)',
            color: feedback.ok ? 'var(--success-text)' : 'var(--danger-text)',
            border: `1px solid ${feedback.ok ? 'var(--success-border)' : 'var(--danger-border)'}`,
          }}
        >
          {feedback.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
          <span style={{ flex: 1, lineHeight: 1.35 }}>{feedback.msg}</span>
        </div>
      )}

      {/* 工作流模板列表头部 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
        <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text)' }}>
          已配置的工作流模板 ({workflows.length})
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            className="btn-sm"
            onClick={() => fileInputRef.current?.click()}
            style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px' }}
          >
            <Upload size={12} />
            <span>导入 API JSON</span>
          </button>
          <button
            type="button"
            className="btn-sm"
            onClick={() => handleOpenEditor()}
            style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px' }}
          >
            <Plus size={12} />
            <span>粘贴新建</span>
          </button>
        </div>
      </div>

      {workflows.length === 0 && !editingWf && (
        <div
          style={{
            padding: '12px',
            borderRadius: '6px',
            border: '1px dashed var(--border)',
            background: 'var(--surface-subtle)',
            fontSize: '12px',
            color: 'var(--text-muted)',
            lineHeight: 1.5,
            marginBottom: '6px',
          }}
        >
          尚未导入任何 ComfyUI 工作流。请在 ComfyUI 网页端导出 <code style={{ fontFamily: 'var(--font-mono)' }}>Export (API)</code> 格式的 JSON 文件，点击上方 <strong>「导入 API JSON」</strong> 或 <strong>「粘贴新建」</strong> 即可使用。
        </div>
      )}

      {/* 工作流卡片列表 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: editingWf ? '14px' : '4px' }}>
        {[...workflows]
          .sort((a, b) => {
            const diff = (CATEGORY_SORT_ORDER[a.category] ?? 9) - (CATEGORY_SORT_ORDER[b.category] ?? 9)
            if (diff !== 0) return diff
            if (a.is_default !== b.is_default) return a.is_default ? -1 : 1
            return a.name.localeCompare(b.name, 'zh-CN')
          })
          .map((wf) => {
          const catMeta = CATEGORY_LABELS[wf.category] || CATEGORY_LABELS.t2i
          const isEditingThis = editingWf?.id === wf.id
          return (
            <div
              key={wf.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 10px',
                borderRadius: '6px',
                background: isEditingThis ? 'var(--accent-soft)' : 'var(--surface)',
                border: `1px solid ${isEditingThis ? 'var(--accent-border)' : 'var(--border)'}`,
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1, flexWrap: 'wrap' }}>
                <span
                  style={{
                    fontSize: '10.5px',
                    padding: '1px 6px',
                    borderRadius: '4px',
                    fontWeight: 600,
                    color: catMeta.color,
                    background: catMeta.bg,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {catMeta.label}
                </span>
                <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {wf.name}
                </span>
                {wf.is_default && (
                  <span
                    style={{
                      fontSize: '10px',
                      padding: '1px 6px',
                      borderRadius: '4px',
                      background: 'var(--warning-bg)',
                      color: 'var(--warning-text)',
                      fontWeight: 600,
                    }}
                  >
                    ★ 默认
                  </span>
                )}
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  {[
                    wf.mapping?.prompt ? `词:#${wf.mapping.prompt.node_id}` : null,
                    wf.mapping?.width || wf.mapping?.height
                      ? `宽高:#${wf.mapping.width?.node_id || wf.mapping.height?.node_id}`
                      : wf.mapping?.aspect_ratio || wf.mapping?.megapixels
                      ? `动态比例/MP:#${wf.mapping.aspect_ratio?.node_id || wf.mapping.megapixels?.node_id}`
                      : '内置尺寸',
                    wf.mapping?.steps ? `步:#${wf.mapping.steps.node_id}` : '内置步数',
                    wf.mapping?.cfg ? `CFG:#${wf.mapping.cfg.node_id}` : null,
                    wf.mapping?.seed ? `种:#${wf.mapping.seed.node_id}` : null,
                    wf.mapping?.images?.length ? `参考图×${wf.mapping.images.length}` : null,
                    wf.mapping?.detach_unused_images || wf.category === 'universal' ? '自动断图' : null,
                    wf.mapping?.exposed_params?.length ? `📌×${wf.mapping.exposed_params.length}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                {!wf.is_default && (
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => handleSetDefault(wf)}
                    title="设为该类型的默认工作流"
                    style={{ padding: '3px 6px', fontSize: '11px' }}
                  >
                    <Star size={11} />
                  </button>
                )}
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => handleOpenEditor(wf)}
                  style={{ display: 'flex', alignItems: 'center', gap: '3px', padding: '3px 8px', fontSize: '11px' }}
                >
                  <Sliders size={11} />
                  <span>映射/编辑</span>
                </button>
                <button
                  type="button"
                  className="btn-sm danger"
                  onClick={() => handleDeleteWorkflow(wf)}
                  title="删除此工作流模板"
                  style={{ padding: '3px 6px', fontSize: '11px' }}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* 可视化节点/字段映射器独立弹窗 */}
      {editingWf &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 10020,
              background: 'var(--modal-backdrop, rgba(0, 0, 0, 0.58))',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px',
            }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setEditingWf(null)
            }}
          >
            <div
              onMouseDown={(e) => e.stopPropagation()}
              style={{
                width: 'min(1560px, 94vw)',
                height: '92vh',
                maxHeight: '94vh',
                borderRadius: '10px',
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                boxShadow: '0 20px 56px rgba(0, 0, 0, 0.45)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                boxSizing: 'border-box',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border)',
                  background: 'var(--surface-2, var(--surface))',
                  flexShrink: 0,
                }}
              >
                <span
                  style={{
                    fontSize: '14px',
                    fontWeight: 600,
                    color: 'var(--accent)',
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {editingWf.id ? `配置工作流映射：${editingWf.name}` : '导入 / 新建 ComfyUI 工作流'}
                </span>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => setEditingWf(null)}
                  style={{ fontSize: '12px', padding: '3px 10px', flexShrink: 0 }}
                >
                  关闭
                </button>
              </div>

              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflow: 'hidden',
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >

          {/* 基本信息：名称 + 分类 + 默认勾选 */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', minWidth: 0 }}>
            <input
              type="text"
              value={editingWf.name}
              onChange={(e) => setEditingWf({ ...editingWf, name: e.target.value })}
              placeholder="工作流名称（如：Flux Dev 2K 文生图）"
              style={{
                flex: '1 1 200px',
                minWidth: 0,
                height: '30px',
                padding: '0 10px',
                fontSize: '12px',
                lineHeight: '1.2',
                fontFamily: 'var(--font-sans)',
                background: 'var(--bg-input, var(--surface-2))',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                color: 'var(--text)',
                boxSizing: 'border-box',
              }}
            />
            <select
              value={editingWf.category}
              onChange={(e) => {
                const nextCat = e.target.value as 'universal' | 't2i' | 'edit' | 'multi'
                setEditingWf({
                  ...editingWf,
                  category: nextCat,
                  mapping: {
                    ...editingWf.mapping,
                    detach_unused_images:
                      nextCat === 'universal' ? true : editingWf.mapping.detach_unused_images,
                  },
                })
              }}
              style={{
                height: '30px',
                padding: '0 26px 0 10px',
                fontSize: '12px',
                lineHeight: '1.2',
                fontFamily: 'var(--font-sans)',
                backgroundColor: 'var(--bg-input, var(--surface-2))',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                color: 'var(--text)',
                maxWidth: '100%',
                minWidth: 0,
                boxSizing: 'border-box',
              }}
            >
              <option value="t2i">文生图 (无参考图时自动匹配)</option>
              <option value="edit">参考生图 (接入 ≥1 张参考图时匹配，单槽支持自动扩容)</option>
              <option value="multi">参考生图 · 固定多槽 (兼容多 LoadImage 模板)</option>
              <option value="video">视频生成 (AI 生视频工作流)</option>
              {editingWf.category === 'universal' && (
                <option value="universal">全能通用 (旧版配置 · 建议按是否有 LoadImage 分开)</option>
              )}
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', color: 'var(--text)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
              <input
                type="checkbox"
                checked={editingWf.is_default}
                onChange={(e) => setEditingWf({ ...editingWf, is_default: e.target.checked })}
              />
              设为默认
            </label>
          </div>

          {(() => {
            const hasImageSlots = (editingWf.mapping.images?.length || 0) > 0
            const peEditNode = parsedNodes.find(
              (n) =>
                n.class_type === 'QwenImage21PromptEnhancer' &&
                String(n.fields.find((f) => f.name === 'Task')?.value || '')
                  .toLowerCase()
                  .includes('edit'),
            )
            const needsLoadImageWarning =
              parsedNodes.length > 0 &&
              !hasImageSlots &&
              (editingWf.category !== 't2i' || Boolean(peEditNode))

            return (
              <>
                {needsLoadImageWarning && (
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: '5px',
                      background: 'var(--warning-bg)',
                      border: '1px solid var(--warning-border)',
                      color: 'var(--warning-text)',
                      fontSize: '11.5px',
                      lineHeight: 1.45,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>
                      ⚠️ 当前工作流 JSON 中不包含任何 <code style={{ fontFamily: 'var(--font-mono)' }}>LoadImage</code> 节点（未连线 <code style={{ fontFamily: 'var(--font-mono)' }}>Image 1</code>），它是纯文生图结构——画布连接的参考图无法传入 ComfyUI
                      {peEditNode ? '，且当前 Task 处于 Image Edit 模式会触发缺少输入图片报错' : ''}。建议文生图与图片编辑分开配置，或点击恢复为文生图模式。
                    </span>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        if (peEditNode) {
                          handleUpdateWorkflowNodeValue(peEditNode.id, 'Task', 'Auto (by images)')
                        }
                        setEditingWf((prev) =>
                          prev
                            ? {
                                ...prev,
                                category: 't2i',
                                mapping: { ...prev.mapping, detach_unused_images: false },
                              }
                            : null,
                        )
                      }}
                      style={{ flexShrink: 0, fontSize: '11px', padding: '3px 8px' }}
                    >
                      修正为纯文生图 (T2I)
                    </button>
                  </div>
                )}

                {(hasImageSlots || (editingWf.mapping.exposed_params?.length || 0) > 0) && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                    {hasImageSlots ? (
                      <label
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '11.5px',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                        }}
                        title="启用后，当画布传入的参考图数量少于 LoadImage 槽位数（例如 2 图编辑模板仅传入 1 张图）时，自动断开空闲 LoadImage 及其前置连线"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(editingWf.mapping.detach_unused_images) || editingWf.category === 'universal'}
                          disabled={editingWf.category === 'universal'}
                          onChange={(e) =>
                            setEditingWf({
                              ...editingWf,
                              mapping: { ...editingWf.mapping, detach_unused_images: e.target.checked },
                            })
                          }
                        />
                        <span>允许少图运行（空闲 LoadImage 自动断线退化）</span>
                      </label>
                    ) : (
                      <span />
                    )}

                    {(editingWf.mapping.exposed_params?.length || 0) > 0 && (
                      <span style={{ fontSize: '11px', color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Pin size={11} />
                        已固定 {editingWf.mapping.exposed_params!.length} 个参数直接显示在画布卡片
                      </span>
                    )}
                  </div>
                )}
              </>
            )
          })()}

          {/* 展开/收起原始 JSON 输入框 */}
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setShowRawJson(!showRawJson)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  fontSize: '11.5px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: 0,
                }}
              >
                {showRawJson ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                <span>ComfyUI API 格式 JSON ({editingWf.workflow_json.length} 字符)</span>
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={handleAutoAnalyzeJson}
                disabled={parsing}
                style={{ fontSize: '11px', padding: '2px 8px', display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                {parsing ? <Loader2 size={11} className="spin" /> : <RefreshCw size={11} />}
                <span>重新解析节点与自动映射</span>
              </button>
            </div>

            {showRawJson && (
              <textarea
                value={editingWf.workflow_json}
                onChange={(e) => setEditingWf({ ...editingWf, workflow_json: e.target.value })}
                placeholder='在此粘贴从 ComfyUI 菜单「Workflow -> Export (API)」导出的 JSON...'
                rows={6}
                style={{
                  width: '100%',
                  fontFamily: 'var(--font-mono)',
                  fontSize: '11px',
                  padding: '8px',
                  background: 'var(--bg-input, var(--surface-2))',
                  border: '1px solid var(--border)',
                  borderRadius: '4px',
                  color: 'var(--text)',
                  boxSizing: 'border-box',
                }}
              />
            )}
          </div>

          {/* 完整节点检查器 / 核心映射切换 Tab */}
          {parsedNodes.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', borderBottom: '1px solid var(--border)', paddingBottom: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setEditorTab('nodes')}
                style={{
                  padding: '4px 10px',
                  borderRadius: '5px',
                  fontSize: '11.5px',
                  fontWeight: editorTab === 'nodes' ? 600 : 400,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  background: editorTab === 'nodes' ? 'var(--accent-soft)' : 'transparent',
                  border: `1px solid ${editorTab === 'nodes' ? 'var(--accent-border)' : 'var(--border)'}`,
                  color: editorTab === 'nodes' ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                <Cpu size={12} />
                <span>完整 ComfyUI 节点 ({parsedNodes.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorTab('mapping')}
                style={{
                  padding: '4px 10px',
                  borderRadius: '5px',
                  fontSize: '11.5px',
                  fontWeight: editorTab === 'mapping' ? 600 : 400,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  background: editorTab === 'mapping' ? 'var(--accent-soft)' : 'transparent',
                  border: `1px solid ${editorTab === 'mapping' ? 'var(--accent-border)' : 'var(--border)'}`,
                  color: editorTab === 'mapping' ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                <Sliders size={12} />
                <span>核心桥梁映射</span>
              </button>
              <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', marginLeft: 'auto' }}>
                {editorTab === 'nodes'
                  ? '可直改节点默认值，点 📌 固定常用参数到生图编辑面板'
                  : '配置画布 Prompt / 参考图 / 尺寸与 ComfyUI 节点的绑定'}
              </span>
            </div>
          )}

          {/* Tab 1: 完整 ComfyUI 节点与参数浏览/直改 */}
          {parsedNodes.length > 0 && editorTab === 'nodes' && (
            <div
              style={{
                padding: '10px',
                borderRadius: '6px',
                background: 'var(--surface-subtle)',
                border: '1px solid var(--border)',
                width: '100%',
                minWidth: 0,
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                boxSizing: 'border-box',
              }}
            >
              <ComfyNodeInspector
                nodes={parsedNodes}
                mapping={editingWf.mapping}
                ignoredNodes={editingWf.mapping.ignored_nodes || []}
                onToggleIgnoreNode={(nodeId) => {
                  const prev = editingWf.mapping.ignored_nodes || []
                  const next = prev.includes(nodeId)
                    ? prev.filter((id) => id !== nodeId)
                    : [...prev, nodeId]
                  setEditingWf({
                    ...editingWf,
                    mapping: { ...editingWf.mapping, ignored_nodes: next },
                  })
                }}
                onChangeValue={handleUpdateWorkflowNodeValue}
                onToggleExposed={handleToggleExposed}
                onQuickAssignRole={handleQuickAssignRole}
                fillHeight
              />
            </div>
          )}

          {/* Tab 2: 可视化核心节点与字段绑定表格 */}
          {parsedNodes.length > 0 && editorTab === 'mapping' && (() => {
            const mapperSelectStyle = {
              width: '100%',
              minWidth: 0,
              maxWidth: '100%',
              padding: '5px 8px',
              fontSize: '11.5px',
              backgroundColor: 'var(--surface-2)',
              border: '1px solid var(--border)',
              borderRadius: '4px',
              color: 'var(--text)',
              boxSizing: 'border-box' as const,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }
            return (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  padding: '10px',
                  borderRadius: '6px',
                  background: 'var(--surface-subtle)',
                  border: '1px solid var(--border)',
                  width: '100%',
                  flex: 1,
                  minHeight: 0,
                  overflowY: 'auto',
                  minWidth: 0,
                  boxSizing: 'border-box',
                }}
              >
                <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text)' }}>
                  🎯 节点字段绑定（已为您自动推导，无对应参数的特殊工作流可留空沿用内置配置）：
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '142px minmax(0, 1fr)', gap: '6px 10px', alignItems: 'center', fontSize: '12px', width: '100%', minWidth: 0 }}>
                  <span style={{ color: 'var(--text-muted)' }}>正向提示词 (Prompt):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.prompt)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, prompt: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 不注入正向提示词 --</option>
                    {stringFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>反向提示词 (Neg):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.negative_prompt)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, negative_prompt: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 使用工作流内置反向词 --</option>
                    {stringFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>画幅宽度 (Width):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.width)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, width: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 无固定像素宽度 / 沿用工作流内置 --</option>
                    {numberFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>画幅高度 (Height):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.height)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, height: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 无固定像素高度 / 沿用工作流内置 --</option>
                    {numberFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>动态比例 (Ratio):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.aspect_ratio)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, aspect_ratio: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 无动态比例槽位 --</option>
                    {stringFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>像素档位 (Megapixels):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.megapixels)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, megapixels: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 无 Target Megapixels 槽位 --</option>
                    {numberFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>随机种子 (Seed):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.seed)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, seed: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 不注入随机种子 --</option>
                    {numberFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>采样步数 (Steps):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.steps)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, steps: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 未映射 / 沿用工作流内置步数 --</option>
                    {numberFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>引导系数 (CFG):</span>
                  <select
                    value={encodeFieldRef(editingWf.mapping.cfg)}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, cfg: decodeFieldRef(e.target.value) },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 未映射 / 沿用工作流内置 CFG --</option>
                    {numberFieldOpts.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>

                  <span style={{ color: 'var(--text-muted)' }}>输出图片节点:</span>
                  <select
                    value={editingWf.mapping.output_node_id || ''}
                    onChange={(e) =>
                      setEditingWf({
                        ...editingWf,
                        mapping: { ...editingWf.mapping, output_node_id: e.target.value },
                      })
                    }
                    style={mapperSelectStyle}
                  >
                    <option value="">-- 自动取首个输出图片节点 --</option>
                    {parsedNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        #{n.id} {n.title} [{n.class_type}]
                      </option>
                    ))}
                  </select>
                </div>

                {/* 参考图槽位列表 */}
                <div style={{ marginTop: '4px', borderTop: '1px dashed var(--border)', paddingTop: '8px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                      连线参考图注入槽位 (LoadImage 节点，按连线顺序依次填入):
                    </span>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        const cur = editingWf.mapping.images || []
                        const firstCandidate = decodeFieldRef(imageFieldOpts[0]?.value || stringFieldOpts[0]?.value || '')
                        setEditingWf({
                          ...editingWf,
                          mapping: {
                            ...editingWf.mapping,
                            images: [...cur, firstCandidate || { node_id: '', field: 'image' }],
                          },
                        })
                      }}
                      style={{ fontSize: '11px', padding: '1px 6px', flexShrink: 0 }}
                    >
                      + 添加参考图槽位
                    </button>
                  </div>

                  {(editingWf.mapping.images || []).map((imgRef, idx) => (
                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', minWidth: 0 }}>
                      <span style={{ fontSize: '11.5px', color: 'var(--accent)', width: '76px', flexShrink: 0 }}>
                        参考图 #{idx + 1}:
                      </span>
                      <select
                        value={encodeFieldRef(imgRef)}
                        onChange={(e) => {
                          const decoded = decodeFieldRef(e.target.value)
                          const nextImgs = [...(editingWf.mapping.images || [])]
                          if (decoded) nextImgs[idx] = decoded
                          setEditingWf({
                            ...editingWf,
                            mapping: { ...editingWf.mapping, images: nextImgs },
                          })
                        }}
                        style={{ ...mapperSelectStyle, flex: 1 }}
                      >
                        <option value="">-- 选择 LoadImage 节点的 image 字段 --</option>
                        {(imageFieldOpts.length > 0 ? imageFieldOpts : stringFieldOpts).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn-sm danger"
                        onClick={() => {
                          const nextImgs = (editingWf.mapping.images || []).filter((_, i) => i !== idx)
                          setEditingWf({
                            ...editingWf,
                            mapping: { ...editingWf.mapping, images: nextImgs },
                          })
                        }}
                        style={{ padding: '2px 6px', fontSize: '11px', flexShrink: 0 }}
                      >
                        移除
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '8px',
                  padding: '12px 16px',
                  borderTop: '1px solid var(--border)',
                  background: 'var(--surface-2, var(--surface))',
                  flexShrink: 0,
                }}
              >
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => setEditingWf(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn-sm primary"
                  onClick={handleSaveWorkflow}
                  disabled={savingWf}
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {savingWf ? <Loader2 size={12} className="spin" /> : null}
                  <span>保存工作流与映射</span>
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
