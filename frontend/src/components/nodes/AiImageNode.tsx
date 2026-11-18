import { memo, useRef, useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Handle, Position, NodeResizer, useReactFlow, useStore as useReactFlowStore } from 'reactflow'
import { Sparkles, Wand2, Loader2, X, Copy, Check, Palette, Layers, Sliders, RotateCcw } from 'lucide-react'
import { useStore } from '../../store'
import { api, comfyApi, type ComfyWorkflowData, type ComfyNodeInfo, type ComfyNodeFieldInfo } from '../../api'
import {
  getStoredRatio,
  setStoredRatio,
  getStoredResolutionTier,
  setStoredResolutionTier,
  type ResolutionTier,
} from '../../utils/imageGen'
import { extractWorkflowCapabilities, parseNodesLocally } from '../../utils/comfyWorkflow'
import { collectUpstreamContext, resolveNodeImageUrls, type RefImage } from './ai-image/upstream'
import RefImagesBar from './ai-image/RefImagesBar'
import PromptControls from './ai-image/PromptControls'
import ComfyNodeInspector from '../ComfyNodeInspector'

export type { RefImage }

// 仅当跨过 1.5 倍缩放阈值时布尔值才变化，避免缩放过程中逐帧重渲染
const zoomSelector = (s: any) => s.transform[2] >= 1.5

export default memo(function AiImageNode({ id, data, selected }: any) {
  const inputRef = useRef<HTMLInputElement>(null)
  const { setNodes, getEdges, getNode } = useReactFlow()
  const { renamingNodeId, setRenamingNodeId } = useStore()
  const isHighZoom = useReactFlowStore(zoomSelector)

  const parsedData = typeof data === 'string' ? JSON.parse(data || '{}') : (data || {})

  const [assetUrl, setAssetUrl] = useState<string>(parsedData.url || '')
  const [base64, setBase64] = useState<string>(parsedData.base64 || '')
  const [thumbFailed, setThumbFailed] = useState(false)
  const [fullFailed, setFullFailed] = useState(false)

  useEffect(() => {
    setAssetUrl(parsedData.url || '')
    setBase64(parsedData.base64 || '')
    setThumbFailed(false)
    setFullFailed(false)
  }, [parsedData.url, parsedData.base64])

  const { fullUrl, thumbUrl } = resolveNodeImageUrls(assetUrl, base64)
  const activeSrc = assetUrl ? (thumbFailed || (selected && isHighZoom) ? fullUrl : thumbUrl) : fullUrl
  const imgSrc = fullFailed ? base64 : activeSrc

  const [title, setTitle] = useState<string>(data.title || 'AI 配图')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  // AI 生图参数与 ComfyUI 工作流运行态
  const [prompt, setPrompt] = useState<string>(parsedData.prompt || '')
  const [negativePrompt, setNegativePrompt] = useState<string>(parsedData.negative_prompt || '')
  const [aspectRatio, setAspectRatio] = useState<string>(parsedData.aspect_ratio || getStoredRatio())
  const [resolutionTier, setResolutionTier] = useState<ResolutionTier>(
    parsedData.resolution_tier === '2k' ? '2k' : getStoredResolutionTier(),
  )
  const [stepsInput, setStepsInput] = useState<string>(
    typeof parsedData.steps === 'number' && parsedData.steps > 0 ? String(parsedData.steps) : '',
  )
  const [cfgInput, setCfgInput] = useState<string>(
    typeof parsedData.cfg === 'number' && parsedData.cfg > 0 ? String(parsedData.cfg) : '',
  )
  const [workflowId, setWorkflowId] = useState<string>(parsedData.workflow_id || 'auto')
  const [workflows, setWorkflows] = useState<ComfyWorkflowData[]>([])
  const [lastSeed, setLastSeed] = useState<number | null>(
    typeof parsedData.seed_used === 'number' && parsedData.seed_used > 0 ? parsedData.seed_used : null,
  )
  const [seedLocked, setSeedLocked] = useState<boolean>(Boolean(parsedData.seed_locked))
  const [paramOverrides, setParamOverrides] = useState<Record<string, Record<string, any>>>(() =>
    parsedData.param_overrides && typeof parsedData.param_overrides === 'object'
      ? parsedData.param_overrides
      : {},
  )
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [inspectedNodes, setInspectedNodes] = useState<ComfyNodeInfo[]>([])
  const [inspectLoading, setInspectLoading] = useState(false)
  const [progressText, setProgressText] = useState<string>('')

  const [generating, setGenerating] = useState<boolean>(
    Boolean(parsedData.autoGen && !parsedData.base64 && !parsedData.url),
  )
  const [polishing, setPolishing] = useState(false)
  const [genError, setGenError] = useState('')

  const [refImages, setRefImages] = useState<RefImage[]>([])
  const [excludedRefIds, setExcludedRefIds] = useState<Set<string>>(new Set())
  const [textUpstreamNodeId, setTextUpstreamNodeId] = useState('')
  const [textUpstreamTitle, setTextUpstreamTitle] = useState('')
  const [showPromptPanel, setShowPromptPanel] = useState(false)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const autoGenTriggeredRef = useRef(false)

  // 加载可用的 ComfyUI 工作流模板列表
  useEffect(() => {
    let alive = true
    comfyApi
      .getWorkflows()
      .then((list) => {
        if (alive && Array.isArray(list)) {
          setWorkflows(list)
          if (!parsedData.aspect_ratio && !parsedData.url) {
            const initCaps = extractWorkflowCapabilities(list, workflowId, activeRefImages.length)
            if (
              initCaps.hasAspectRatio &&
              !initCaps.hasPixelSize &&
              initCaps.defaultAspectRatio?.toLowerCase().includes('auto')
            ) {
              setAspectRatio('auto')
            }
          }
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [selected, showPromptPanel])

  // 同步收集上游图片与文本节点
  useEffect(() => {
    const ctx = collectUpstreamContext(id, getEdges, getNode)
    setRefImages(ctx.refImages)
    setTextUpstreamNodeId(ctx.textUpstreamNodeId)
    setTextUpstreamTitle(ctx.textUpstreamTitle)
  }, [id, getEdges, getNode, selected])

  const activeRefImages = refImages.filter((img) => !excludedRefIds.has(img.nodeId))
  const workflowCaps = extractWorkflowCapabilities(workflows, workflowId, activeRefImages.length)

  const overrideCount = Object.values(paramOverrides).reduce(
    (sum, fMap) => sum + Object.keys(fMap || {}).length,
    0,
  )
  const pinnedRefs = workflowCaps.workflow?.mapping?.exposed_params || []

  useEffect(() => {
    const activeWf = workflowCaps.workflow
    if (!activeWf) {
      setInspectedNodes([])
      return
    }
    setInspectedNodes(parseNodesLocally(activeWf.workflow_json))

    if (!inspectorOpen && !(activeWf.mapping?.exposed_params?.length)) {
      return
    }

    let alive = true
    setInspectLoading(true)
    comfyApi
      .inspectWorkflow(activeWf.id)
      .then((res) => {
        if (alive && Array.isArray(res?.nodes) && res.nodes.length > 0) {
          setInspectedNodes(res.nodes)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setInspectLoading(false)
      })
    return () => {
      alive = false
    }
  }, [workflowCaps.workflow?.id, workflowCaps.workflow?.workflow_json, inspectorOpen])

  const handleChangeOverride = useCallback((nodeId: string, fieldName: string, value: any) => {
    setParamOverrides((prev) => ({
      ...prev,
      [nodeId]: { ...(prev[nodeId] || {}), [fieldName]: value },
    }))
  }, [])

  const handleResetOverride = useCallback((nodeId: string, fieldName: string) => {
    setParamOverrides((prev) => {
      const nodeMap = { ...(prev[nodeId] || {}) }
      delete nodeMap[fieldName]
      const next = { ...prev }
      if (Object.keys(nodeMap).length === 0) {
        delete next[nodeId]
      } else {
        next[nodeId] = nodeMap
      }
      return next
    })
  }, [])

  const renderPinnedParams = (compact = false) => {
    if (!pinnedRefs.length || !inspectedNodes.length) return null
    const items = pinnedRefs
      .map((ref) => {
        const node = inspectedNodes.find((n) => n.id === ref.node_id)
        const field = node?.fields.find((f) => f.name === ref.field)
        if (!field || field.type === 'link') return null
        return { ref, node, field }
      })
      .filter(Boolean) as Array<{ ref: { node_id: string; field: string }; node: ComfyNodeInfo; field: ComfyNodeFieldInfo }>

    if (!items.length) return null
    return (
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '4px 8px',
          padding: compact ? '3px 5px' : '4px 6px',
          borderRadius: '4px',
          background: 'rgba(99, 102, 241, 0.08)',
          border: '1px solid rgba(99, 102, 241, 0.25)',
          alignItems: 'center',
        }}
      >
        {items.map(({ ref, node, field }) => {
          const hasCustom =
            paramOverrides[ref.node_id] &&
            Object.prototype.hasOwnProperty.call(paramOverrides[ref.node_id], ref.field)
          const curVal = hasCustom ? paramOverrides[ref.node_id][ref.field] : field.value
          const key = `${ref.node_id}:::${ref.field}`

          return (
            <label
              key={key}
              title={`来自节点 #${node.id} ${node.title} (${field.name})`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '9.5px',
                color: hasCustom ? 'var(--accent)' : 'var(--text-muted)',
              }}
            >
              <span style={{ whiteSpace: 'nowrap' }}>{field.name}:</span>
              {field.type === 'combo' && field.options && field.options.length > 0 ? (
                <select
                  className="nodrag nopan"
                  disabled={generating || polishing}
                  value={curVal !== undefined && curVal !== null ? String(curVal) : ''}
                  onChange={(e) => handleChangeOverride(ref.node_id, ref.field, e.target.value)}
                  style={{
                    maxWidth: '120px',
                    background: 'var(--surface-2)',
                    border: `1px solid ${hasCustom ? 'var(--accent)' : 'var(--border)'}`,
                    borderRadius: '3px',
                    color: 'var(--text)',
                    fontSize: '9.5px',
                    padding: '1px 4px',
                  }}
                >
                  {field.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : field.type === 'boolean' ? (
                <input
                  type="checkbox"
                  className="nodrag nopan"
                  disabled={generating || polishing}
                  checked={Boolean(curVal)}
                  onChange={(e) => handleChangeOverride(ref.node_id, ref.field, e.target.checked)}
                />
              ) : field.type === 'number' ? (
                <input
                  type="number"
                  className="nodrag nopan"
                  disabled={generating || polishing}
                  value={curVal !== undefined && curVal !== null ? String(curVal) : ''}
                  min={field.min}
                  max={field.max}
                  step={field.step ?? 'any'}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (Number.isFinite(n)) handleChangeOverride(ref.node_id, ref.field, n)
                  }}
                  style={{
                    width: '54px',
                    background: 'var(--surface-2)',
                    border: `1px solid ${hasCustom ? 'var(--accent)' : 'var(--border)'}`,
                    borderRadius: '3px',
                    color: 'var(--text)',
                    fontSize: '9.5px',
                    padding: '1px 4px',
                    fontFamily: 'DM Mono, monospace',
                  }}
                />
              ) : (
                <input
                  type="text"
                  className="nodrag nopan"
                  disabled={generating || polishing}
                  value={typeof curVal === 'string' ? curVal : curVal != null ? String(curVal) : ''}
                  onChange={(e) => handleChangeOverride(ref.node_id, ref.field, e.target.value)}
                  style={{
                    width: '92px',
                    background: 'var(--surface-2)',
                    border: `1px solid ${hasCustom ? 'var(--accent)' : 'var(--border)'}`,
                    borderRadius: '3px',
                    color: 'var(--text)',
                    fontSize: '9.5px',
                    padding: '1px 4px',
                  }}
                />
              )}
            </label>
          )
        })}
      </div>
    )
  }

  const renderMissingRefSlotWarning = () => {
    if (activeRefImages.length === 0 || !workflowCaps.workflow) return null
    const slotCount = workflowCaps.workflow.mapping?.images?.length || 0

    if (slotCount === 0) {
      return (
        <div
          style={{
            padding: '4px 6px',
            borderRadius: '4px',
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#fbbf24',
            fontSize: '9.5px',
            lineHeight: 1.35,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            flexWrap: 'wrap',
          }}
        >
          <span>
            ⚠️ 「{workflowCaps.workflow.name}」为纯文生图模板（无 LoadImage 槽），请改选带参考图槽位的编辑工作流
          </span>
          {workflowId !== 'auto' && (
            <button
              type="button"
              className="nodrag nopan"
              onClick={() => handleWorkflowIdChange('auto')}
              style={{
                background: 'rgba(245, 158, 11, 0.2)',
                border: '1px solid rgba(245, 158, 11, 0.5)',
                borderRadius: '3px',
                color: '#fde68a',
                fontSize: '9.5px',
                padding: '1px 6px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              切回 ⚡自动匹配
            </button>
          )}
        </div>
      )
    }

    if (activeRefImages.length > slotCount) {
      const capableWf = workflows.find((w) => (w.mapping?.images?.length || 0) >= activeRefImages.length)
      return (
        <div
          style={{
            padding: '4px 6px',
            borderRadius: '4px',
            background: 'rgba(245, 158, 11, 0.14)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: '#fbbf24',
            fontSize: '9.5px',
            lineHeight: 1.35,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            flexWrap: 'wrap',
          }}
        >
          <span>
            ⚠️ 已连接 {activeRefImages.length} 张参考图，但当前工作流「{workflowCaps.workflow.name}」仅有 {slotCount} 个 LoadImage 槽，第 {slotCount + 1}～{activeRefImages.length} 张不会生效
          </span>
          {capableWf && capableWf.id !== workflowCaps.workflow.id && (
            <button
              type="button"
              className="nodrag nopan"
              onClick={() => handleWorkflowIdChange(capableWf.id)}
              style={{
                background: 'rgba(245, 158, 11, 0.2)',
                border: '1px solid rgba(245, 158, 11, 0.5)',
                borderRadius: '3px',
                color: '#fde68a',
                fontSize: '9.5px',
                padding: '1px 6px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              改用 {capableWf.mapping?.images?.length} 槽模板
            </button>
          )}
        </div>
      )
    }

    return null
  }

  const handleWorkflowIdChange = useCallback(
    (nextId: string) => {
      if (nextId !== workflowId) {
        setParamOverrides({})
      }
      setWorkflowId(nextId)
      const nextCaps = extractWorkflowCapabilities(workflows, nextId, activeRefImages.length)
      if (
        nextCaps.hasAspectRatio &&
        !nextCaps.hasPixelSize &&
        nextCaps.defaultAspectRatio?.toLowerCase().includes('auto')
      ) {
        setAspectRatio('auto')
      } else if (!nextCaps.hasAspectRatio && aspectRatio === 'auto') {
        setAspectRatio(getStoredRatio())
      }
    },
    [workflows, workflowId, activeRefImages.length, aspectRatio],
  )

  const toggleExcludeRef = useCallback((nodeId: string) => {
    setExcludedRefIds((prev) => {
      const next = new Set(prev)
      if (next.has(nodeId)) next.delete(nodeId)
      else next.add(nodeId)
      return next
    })
  }, [])

  useEffect(() => {
    if (parsedData.prompt && !prompt) setPrompt(parsedData.prompt)
    if (parsedData.aspect_ratio && !aspectRatio) setAspectRatio(parsedData.aspect_ratio)
  }, [parsedData.prompt, parsedData.aspect_ratio])

  useEffect(() => {
    if (data.title) setTitle(data.title)
  }, [data.title])

  useEffect(() => {
    if (renamingNodeId === id) {
      setRenamingNodeId(null)
      setRenameValue(title)
      setRenameOpen(true)
    }
  }, [renamingNodeId, id, setRenamingNodeId, title])

  useEffect(() => {
    if (renameOpen) {
      setTimeout(() => inputRef.current?.focus(), 30)
    }
  }, [renameOpen])

  const handleRenameConfirm = async () => {
    const finalTitle = renameValue.trim() || '未命名图片'
    setTitle(finalTitle)
    setRenameOpen(false)
    setNodes((nds) =>
      nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, title: finalTitle } } : n)),
    )
    await api.updateNode(id, { title: finalTitle }).catch((err: any) =>
      console.error('[AiImageNode] 保存标题失败:', err),
    )
  }

  const handleRenameCancel = () => {
    setRenameOpen(false)
    setRenameValue(title)
  }

  const onResizeEnd = async (_: any, params: { width: number; height: number }) => {
    await api
      .updateNode(id, { width: params.width, height: params.height })
      .catch((err: any) => console.error('[AiImageNode] 保存尺寸失败:', err))
  }

  const handleFetchUpstream = async () => {
    if (!textUpstreamNodeId) return
    const upNode = getNode(textUpstreamNodeId)
    if (!upNode) return

    try {
      if (upNode.type === 'document') {
        const doc = await api.getDoc(upNode.id)
        if (doc && doc.content) {
          const clean = doc.content.replace(/#+|\*+|`+/g, '').trim().slice(0, 300)
          setPrompt(clean)
        }
      } else if (upNode.type === 'chat') {
        const conv = await api.getConversation(upNode.id)
        if (conv && conv.messages) {
          try {
            const msgs = JSON.parse(conv.messages)
            const last = msgs[msgs.length - 1]
            if (last && last.content) {
              setPrompt(String(last.content).slice(0, 300))
            }
          } catch {}
        }
      }
    } catch (e) {
      console.error('[AiImageNode] 读取上游文本失败:', e)
    }
  }

  const handlePolishPrompt = async () => {
    if (!prompt.trim() || polishing || generating) return
    setPolishing(true)
    setGenError('')
    try {
      const liveCtx = collectUpstreamContext(id, getEdges, getNode)
      const activeCount = liveCtx.refImages.filter((r) => !excludedRefIds.has(r.nodeId)).length
      const mode = activeCount > 0 ? 'edit' : 't2i'
      const res = await api.rewriteImagePrompt(prompt.trim(), mode, activeCount)
      if (res?.prompt) {
        setPrompt(res.prompt)
      }
    } catch (err: any) {
      setGenError(err.message || '提示词润色失败，请确认已配置可用 LLM')
    } finally {
      setPolishing(false)
    }
  }

  const doGenerate = async (customPrompt?: string, customRatio?: string) => {
    if (generating) return
    const targetPrompt = (customPrompt ?? prompt).trim()
    const targetRatio = customRatio ?? aspectRatio
    if (!targetPrompt) {
      setGenError('请输入描述词')
      return
    }

    // 同步读取实时上游参考图，彻底杜绝首帧挂载时的闭包竞态
    const liveCtx = collectUpstreamContext(id, getEdges, getNode)
    setRefImages(liveCtx.refImages)
    const liveActiveRefs = liveCtx.refImages.filter((r) => !excludedRefIds.has(r.nodeId))
    const refSrcs = liveActiveRefs.map((r) => r.src).filter(Boolean)
    const liveCaps = extractWorkflowCapabilities(workflows, workflowId, liveActiveRefs.length)

    const parsedSteps = Number.parseInt(stepsInput, 10)
    const parsedCfg = Number.parseFloat(cfgInput)
    const validSteps = liveCaps.hasSteps && Number.isFinite(parsedSteps) && parsedSteps > 0 ? parsedSteps : undefined
    const validCfg = liveCaps.hasCfg && Number.isFinite(parsedCfg) && parsedCfg > 0 ? parsedCfg : undefined
    const trimmedNeg = negativePrompt.trim()

    setPrompt(targetPrompt)
    setAspectRatio(targetRatio)
    if (targetRatio !== 'original' && targetRatio !== 'auto' && targetRatio !== 'workflow') {
      setStoredRatio(targetRatio)
    }
    setStoredResolutionTier(resolutionTier)
    setGenerating(true)
    setProgressText('正在提交工作流到 ComfyUI...')
    setGenError('')

    const taskId = `task_${id}_${Date.now()}`
    const pollTimer = window.setInterval(async () => {
      try {
        const prog = await comfyApi.getProgress(taskId)
        if (prog.max_steps > 0 && prog.step > 0) {
          setProgressText(`ComfyUI 采样中 ${prog.step} / ${prog.max_steps} 步...`)
        } else if (prog.message) {
          setProgressText(prog.message)
        }
      } catch {
        // ignore transient polling error
      }
    }, 500)

    const resolvedAspectRatio =
      !liveCaps.hasPixelSize && !liveCaps.hasAspectRatio
        ? 'workflow'
        : targetRatio === 'original'
        ? '1:1'
        : targetRatio

    const cleanOverrides: Record<string, Record<string, any>> = {}
    for (const [nid, fm] of Object.entries(paramOverrides)) {
      if (fm && Object.keys(fm).length > 0) cleanOverrides[nid] = fm
    }
    const hasOverrides = Object.keys(cleanOverrides).length > 0

    try {
      const res = await comfyApi.generate({
        task_id: taskId,
        workflow_id: workflowId,
        prompt: targetPrompt,
        negative_prompt: trimmedNeg || undefined,
        aspect_ratio: resolvedAspectRatio,
        size: targetRatio === 'original' ? 'original' : resolutionTier,
        steps: validSteps,
        cfg: validCfg,
        seed: seedLocked && lastSeed ? lastSeed : -1,
        image_urls: refSrcs,
        param_overrides: hasOverrides ? cleanOverrides : undefined,
      })

      if (res && res.url) {
        const prefix = refSrcs.length > 1 ? '融合：' : refSrcs.length === 1 ? '编辑：' : ''
        const newTitle = prefix + targetPrompt.slice(0, 10) + (targetPrompt.length > 10 ? '...' : '')

        const imgWidth = res.width || 1024
        const imgHeight = res.height || 1024
        const currentWidth = 320
        const adaptiveHeight = Math.max(120, Math.round(currentWidth / (imgWidth / imgHeight)))

        if (typeof res.seed_used === 'number' && res.seed_used > 0) {
          setLastSeed(res.seed_used)
        }

        const nextData: Record<string, any> = {
          ...parsedData,
          prompt: targetPrompt,
          negative_prompt: trimmedNeg || undefined,
          aspect_ratio: targetRatio,
          resolution_tier: resolutionTier,
          steps: validSteps,
          cfg: validCfg,
          workflow_id: workflowId,
          workflow_name: res.workflow_name,
          seed_used: res.seed_used,
          seed_locked: seedLocked,
          param_overrides: hasOverrides ? cleanOverrides : undefined,
          autoGen: false,
          ref_count: refSrcs.length,
          width: imgWidth,
          height: imgHeight,
          title: newTitle,
          url: res.url,
          asset_id: res.asset_id,
        }
        delete nextData.base64

        await api
          .updateNode(id, {
            title: newTitle,
            width: currentWidth,
            height: adaptiveHeight,
            data: JSON.stringify(nextData),
          })
          .catch((err: any) => {
            console.error('[AiImageNode] 保存失败:', err)
          })

        setAssetUrl(res.url)
        setBase64('')
        setThumbFailed(false)
        setFullFailed(false)
        setTitle(newTitle)
        setShowPromptPanel(false)

        setNodes((nds) =>
          nds.map((n) =>
            n.id === id
              ? {
                  ...n,
                  data: nextData,
                  title: newTitle,
                  style: { ...n.style, width: currentWidth, height: adaptiveHeight },
                }
              : n,
          ),
        )
      }
    } catch (err: any) {
      console.error('[AiImageNode] ComfyUI 生图/编辑失败:', err)
      setGenError(err.message || 'ComfyUI 生图失败，请确认 ComfyUI 已启动并在设置中配置了工作流')
    } finally {
      window.clearInterval(pollTimer)
      setGenerating(false)
      setProgressText('')
    }
  }

  // 支持划选创建或 Agent --auto-gen 触发一次生图
  useEffect(() => {
    if (parsedData.autoGen && parsedData.prompt && !base64 && !parsedData.url && !autoGenTriggeredRef.current) {
      autoGenTriggeredRef.current = true
      setPrompt(parsedData.prompt)
      setNodes((nds) =>
        nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, autoGen: false } } : n)),
      )
      api
        .updateNode(id, {
          data: JSON.stringify({ ...parsedData, autoGen: false }),
        })
        .catch(() => {})
      doGenerate(parsedData.prompt, parsedData.aspect_ratio || '1:1')
    }
  }, [parsedData.autoGen, parsedData.prompt, parsedData.url, base64])

  const generatingHint = progressText || 'ComfyUI 正在执行工作流...'

  return (
    <>
      <NodeResizer
        color="var(--accent)"
        isVisible={selected}
        minWidth={160}
        minHeight={120}
        keepAspectRatio={Boolean(imgSrc)}
        onResizeEnd={onResizeEnd}
      />

      {imgSrc ? (
        /* ===== 已生成图片：展示图像 + 提示词交互浮岛 ===== */
        <div
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            boxSizing: 'border-box',
            outline: selected ? '2px solid var(--accent)' : 'none',
            border: selected ? 'none' : '1px solid var(--border)',
            boxShadow: 'var(--shadow-sm)',
            borderRadius: '6px',
            overflow: 'visible',
            willChange: 'transform',
          }}
        >
          <Handle type="target" position={Position.Left} />
          <Handle type="source" position={Position.Right} />

          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              overflow: 'hidden',
              borderRadius: '6px',
              contain: 'paint layout',
            }}
          >
            <img
              src={imgSrc}
              alt={title}
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => {
                if (!thumbFailed && activeSrc === thumbUrl) {
                  setThumbFailed(true)
                } else if (!fullFailed && activeSrc === fullUrl) {
                  setFullFailed(true)
                }
              }}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                pointerEvents: 'none',
                userSelect: 'none',
              }}
            />
          </div>

          {generating && (
            <div
              className="nodrag nopan"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                background: 'rgba(0, 0, 0, 0.65)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                zIndex: 35,
                color: '#fff',
                padding: '16px',
                textAlign: 'center',
                borderRadius: '6px',
              }}
            >
              <Loader2 size={24} className="spin-animate" style={{ color: 'var(--accent)' }} />
              <span style={{ fontSize: '12px', fontWeight: 500 }}>{generatingHint}</span>
              {prompt && (
                <span
                  style={{
                    fontSize: '10px',
                    color: 'rgba(255,255,255,0.7)',
                    maxWidth: '90%',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {prompt}
                </span>
              )}
            </div>
          )}

          {prompt && !showPromptPanel && !generating && (
            <div
              className="nodrag nopan"
              onClick={(e) => {
                e.stopPropagation()
                setShowPromptPanel(true)
              }}
              title={`生图提示词：\n${prompt}\n\n(点击展开查看完整内容或重新编辑)`}
              style={{
                position: 'absolute',
                bottom: '6px',
                left: '6px',
                right: '6px',
                background: 'rgba(15, 17, 23, 0.8)',
                backdropFilter: 'blur(8px)',
                border: '1px solid rgba(255, 255, 255, 0.15)',
                borderRadius: '6px',
                padding: '4px 8px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer',
                zIndex: 25,
                boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(15, 17, 23, 0.95)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'rgba(15, 17, 23, 0.8)'
              }}
            >
              {parsedData.ref_count > 1 ? (
                <Layers size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              ) : parsedData.ref_count === 1 ? (
                <Palette size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              ) : (
                <Sparkles size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              )}
              <span
                style={{
                  flex: 1,
                  fontSize: '11px',
                  color: '#f0f0f0',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  lineHeight: 1.3,
                }}
              >
                {prompt}
              </span>
              <span
                style={{
                  fontSize: '9.5px',
                  padding: '1px 5px',
                  background: parsedData.ref_count > 0 ? 'var(--accent)' : 'var(--surface-3)',
                  color: parsedData.ref_count > 0 ? 'var(--text-on-accent)' : 'var(--text)',
                  borderRadius: '3px',
                  fontWeight: 600,
                  flexShrink: 0,
                }}
              >
                {parsedData.ref_count > 1 ? '多图融合' : parsedData.ref_count === 1 ? '图编辑' : '提示词'}
              </span>
            </div>
          )}

          {showPromptPanel && (
            <div
              className="nodrag nopan nowheel"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                borderRadius: '6px',
                display: 'flex',
                flexDirection: 'column',
                padding: '8px 10px',
                gap: '6px',
                zIndex: 30,
                boxSizing: 'border-box',
                boxShadow: '0 8px 24px var(--shadow)',
                overflowY: 'auto',
                overscrollBehavior: 'contain',
              }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border)', paddingBottom: '4px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  {activeRefImages.length > 1 ? (
                    <Layers size={12} style={{ color: 'var(--accent)' }} />
                  ) : activeRefImages.length === 1 ? (
                    <Palette size={12} style={{ color: 'var(--accent)' }} />
                  ) : (
                    <Sparkles size={12} style={{ color: 'var(--accent)' }} />
                  )}
                  <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text)' }}>
                    {activeRefImages.length > 1 ? '多图融合提示词' : activeRefImages.length === 1 ? '图片编辑提示词' : 'AI 生图提示词'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    onClick={async () => {
                      if (prompt) {
                        await navigator.clipboard.writeText(prompt)
                        setCopiedPrompt(true)
                        setTimeout(() => setCopiedPrompt(false), 1500)
                      }
                    }}
                    title="复制提示词"
                    style={{
                      background: 'none',
                      border: 'none',
                      color: copiedPrompt ? 'var(--accent)' : 'var(--text-muted)',
                      cursor: 'pointer',
                      padding: '2px 4px',
                      display: 'flex',
                      alignItems: 'center',
                      fontSize: '10.5px',
                      gap: '2px',
                    }}
                  >
                    {copiedPrompt ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedPrompt ? '已复制' : '复制'}</span>
                  </button>
                  <button
                    onClick={() => setShowPromptPanel(false)}
                    title="收起并查看图片"
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '2px', display: 'flex' }}
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              <RefImagesBar
                refImages={refImages}
                excludedRefIds={excludedRefIds}
                onToggleExclude={toggleExcludeRef}
                maxRefSlots={workflowCaps.workflow?.mapping?.images?.length}
                compact
              />

              {Boolean(textUpstreamNodeId) && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <button
                    onClick={handleFetchUpstream}
                    title={`读取前置节点【${textUpstreamTitle}】中的文字作为生图描述`}
                    style={{
                      background: 'var(--accent-glow, rgba(200, 155, 94, 0.12))',
                      border: '1px solid var(--accent)',
                      borderRadius: '4px',
                      color: 'var(--accent)',
                      padding: '2px 6px',
                      fontSize: '10px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <Wand2 size={10} />
                    <span>读取上游【{textUpstreamTitle.slice(0, 6)}】</span>
                  </button>
                  <span style={{ fontSize: '9.5px', color: 'var(--text-muted)' }}>覆盖当前描述</span>
                </div>
              )}

              <textarea
                className="nowheel nodrag nopan"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onWheel={(e) => e.stopPropagation()}
                placeholder={
                  activeRefImages.length > 1
                    ? '输入多图融合指令（如：将 <image1> 的角色放到 <image2> 的场景中）...'
                    : activeRefImages.length === 1
                    ? '输入图片编辑指令（如：把背景换成雪山 / 改为水彩插画风）...'
                    : '输入或修改画面描述词...'
                }
                disabled={generating || polishing}
                style={{
                  width: '100%',
                  flex: 1,
                  minHeight: '44px',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  borderRadius: '4px',
                  color: 'var(--text)',
                  fontSize: '11px',
                  padding: '6px',
                  resize: 'none',
                  outline: 'none',
                  boxSizing: 'border-box',
                  lineHeight: '1.4',
                  overflowY: 'auto',
                  overscrollBehavior: 'contain',
                }}
              />

              {renderMissingRefSlotWarning()}
              {renderPinnedParams(true)}

              <PromptControls
                aspectRatio={aspectRatio}
                onAspectRatioChange={(r) => {
                  setAspectRatio(r)
                  if (r !== 'original' && r !== 'auto' && r !== 'workflow') setStoredRatio(r)
                }}
                resolutionTier={resolutionTier}
                onResolutionTierChange={(t) => {
                  setResolutionTier(t)
                  setStoredResolutionTier(t)
                }}
                workflowId={workflowId}
                onWorkflowIdChange={handleWorkflowIdChange}
                workflows={workflows}
                workflowCaps={workflowCaps}
                stepsInput={stepsInput}
                onStepsInputChange={setStepsInput}
                cfgInput={cfgInput}
                onCfgInputChange={setCfgInput}
                negativePrompt={negativePrompt}
                onNegativePromptChange={setNegativePrompt}
                seedLocked={seedLocked}
                onToggleSeedLock={() => setSeedLocked((prev) => !prev)}
                lastSeed={lastSeed}
                overrideCount={overrideCount}
                onOpenNodeInspector={() => setInspectorOpen(true)}
                activeRefCount={activeRefImages.length}
                promptEmpty={!prompt.trim()}
                generating={generating}
                polishing={polishing}
                isRegen
                onPolishPrompt={handlePolishPrompt}
                onGenerate={() => doGenerate(prompt, aspectRatio)}
                onCancelPanel={() => setShowPromptPanel(false)}
              />

              {genError && (
                <div style={{ fontSize: '10px', color: 'var(--danger, #e06c75)', lineHeight: '1.2' }}>
                  {genError}
                </div>
              )}
            </div>
          )}

          {renameOpen && (
            <div
              className="nodrag nopan"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(0,0,0,0.5)',
                zIndex: 30,
                borderRadius: '6px',
              }}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  padding: '14px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  minWidth: '180px',
                  boxShadow: '0 4px 20px var(--shadow)',
                }}
              >
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>重命名图片</span>
                <input
                  ref={inputRef}
                  type="text"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameConfirm()
                    if (e.key === 'Escape') handleRenameCancel()
                    e.stopPropagation()
                  }}
                  style={{
                    background: 'var(--surface-2)',
                    border: '1px solid var(--accent)',
                    color: 'var(--text)',
                    fontSize: '13px',
                    padding: '6px 8px',
                    borderRadius: '4px',
                    outline: 'none',
                    width: '100%',
                    boxSizing: 'border-box',
                  }}
                />
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                  <button
                    onClick={handleRenameCancel}
                    style={{
                      padding: '4px 12px',
                      cursor: 'pointer',
                      fontSize: '12px',
                      background: 'transparent',
                      border: '1px solid var(--border)',
                      borderRadius: '4px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    取消
                  </button>
                  <button
                    onClick={handleRenameConfirm}
                    style={{
                      padding: '4px 12px',
                      cursor: 'pointer',
                      fontSize: '12px',
                      background: 'var(--accent)',
                      border: 'none',
                      borderRadius: '4px',
                      color: 'var(--text-on-accent)',
                    }}
                  >
                    确认
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : generating ? (
        /* ===== 正在生图中：沉浸式绘制卡片 ===== */
        <div
          className={`node-box node-chat ${selected ? 'selected' : ''}`}
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxSizing: 'border-box',
            minWidth: '220px',
            minHeight: '140px',
            position: 'relative',
            border: '1px solid var(--accent)',
            boxShadow: '0 0 16px rgba(200, 155, 94, 0.25)',
          }}
        >
          <Handle type="target" position={Position.Left} />
          <div className="node-header" style={{ cursor: 'default', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
              <Sparkles size={14} className="spin-animate" style={{ color: 'var(--accent)' }} />
              <span className="node-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {title}
              </span>
            </div>
            <span
              style={{
                fontSize: '9.5px',
                padding: '1px 6px',
                borderRadius: '9999px',
                background: 'var(--accent-glow, rgba(200, 155, 94, 0.15))',
                border: '1px solid var(--accent)',
                color: 'var(--accent)',
                fontWeight: 600,
              }}
            >
              {aspectRatio === 'auto'
                ? '自动比例'
                : !workflowCaps.hasPixelSize && !workflowCaps.hasAspectRatio
                ? '内置尺寸'
                : aspectRatio}
              {' · '}
              {!workflowCaps.hasPixelSize && !workflowCaps.hasMegapixels
                ? '工作流'
                : resolutionTier.toUpperCase()}
            </span>
          </div>

          <div
            className="nodrag nopan"
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px 12px',
              gap: '10px',
              background: 'var(--surface)',
              textAlign: 'center',
            }}
          >
            <Loader2 size={28} className="spin-animate" style={{ color: 'var(--accent)' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text)' }}>{generatingHint}</span>
              <span
                style={{
                  fontSize: '10.5px',
                  color: 'var(--text-muted)',
                  maxWidth: '240px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  lineHeight: '1.4',
                }}
              >
                {prompt}
              </span>
            </div>
          </div>

          <Handle type="source" position={Position.Right} />
        </div>
      ) : (
        /* ===== 未生图：AI 生图配置工作台 ===== */
        <div
          className={`node-box node-chat ${selected ? 'selected' : ''}`}
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'visible',
            boxSizing: 'border-box',
            minWidth: '268px',
            minHeight: '220px',
            position: 'relative',
          }}
        >
          <Handle type="target" position={Position.Left} />

          <div className="node-header" style={{ cursor: 'default', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
              <span className="node-icon" style={{ userSelect: 'none', display: 'flex', alignItems: 'center', color: 'var(--accent)' }}>
                {activeRefImages.length > 1 ? (
                  <Layers size={14} />
                ) : activeRefImages.length === 1 ? (
                  <Palette size={14} />
                ) : (
                  <Sparkles size={14} />
                )}
              </span>
              <span className="node-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {title}
              </span>
            </div>
            {activeRefImages.length > 0 && (
              <span
                style={{
                  fontSize: '9.5px',
                  padding: '1px 6px',
                  borderRadius: '9999px',
                  background: 'var(--accent-glow, rgba(200, 155, 94, 0.15))',
                  border: '1px solid var(--accent)',
                  color: 'var(--accent)',
                  fontWeight: 600,
                  flexShrink: 0,
                }}
              >
                {activeRefImages.length > 1 ? '多图融合' : '图生图/编辑'}
              </span>
            )}
          </div>

          <div
            className="nodrag nopan nowheel"
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              padding: '8px 10px',
              gap: '6px',
              background: 'var(--surface)',
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              borderBottomLeftRadius: 'var(--radius-lg)',
              borderBottomRightRadius: 'var(--radius-lg)',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
          >
            <RefImagesBar
              refImages={refImages}
              excludedRefIds={excludedRefIds}
              onToggleExclude={toggleExcludeRef}
              maxRefSlots={workflowCaps.workflow?.mapping?.images?.length}
            />

            {Boolean(textUpstreamNodeId) && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <button
                  onClick={handleFetchUpstream}
                  title={`读取前置节点【${textUpstreamTitle}】中的文字作为生图描述`}
                  style={{
                    background: 'var(--accent-glow, rgba(200, 155, 94, 0.12))',
                    border: '1px solid var(--accent)',
                    borderRadius: '4px',
                    color: 'var(--accent)',
                    padding: '2px 7px',
                    fontSize: '10.5px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontWeight: 500,
                  }}
                >
                  <Wand2 size={11} />
                  <span>读取上游【{textUpstreamTitle.slice(0, 6)}】</span>
                </button>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>自动带入</span>
              </div>
            )}

            <textarea
              className="nowheel nodrag nopan"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onWheel={(e) => e.stopPropagation()}
              placeholder={
                activeRefImages.length > 1
                  ? '输入多图融合指令（如：将 <image1> 的角色放到 <image2> 的场景中）...'
                  : activeRefImages.length === 1
                  ? '输入图片编辑指令（如：把背景换成雪山 / 改为水墨插画风）...'
                  : '输入画面描述词（如：水墨仙侠少年，持剑立于云海之巅）...'
              }
              rows={3}
              disabled={generating || polishing}
              style={{
                width: '100%',
                flex: 1,
                minHeight: '52px',
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                borderRadius: '4px',
                color: 'var(--text)',
                fontSize: '11.5px',
                padding: '6px',
                resize: 'none',
                outline: 'none',
                boxSizing: 'border-box',
                lineHeight: '1.4',
                overflowY: 'auto',
                overscrollBehavior: 'contain',
              }}
            />

            {renderMissingRefSlotWarning()}
            {renderPinnedParams(false)}

            <PromptControls
              aspectRatio={aspectRatio}
              onAspectRatioChange={(r) => {
                setAspectRatio(r)
                if (r !== 'original' && r !== 'auto' && r !== 'workflow') setStoredRatio(r)
              }}
              resolutionTier={resolutionTier}
              onResolutionTierChange={(t) => {
                setResolutionTier(t)
                setStoredResolutionTier(t)
              }}
              workflowId={workflowId}
              onWorkflowIdChange={handleWorkflowIdChange}
              workflows={workflows}
              workflowCaps={workflowCaps}
              stepsInput={stepsInput}
              onStepsInputChange={setStepsInput}
              cfgInput={cfgInput}
              onCfgInputChange={setCfgInput}
              negativePrompt={negativePrompt}
              onNegativePromptChange={setNegativePrompt}
              seedLocked={seedLocked}
              onToggleSeedLock={() => setSeedLocked((prev) => !prev)}
              lastSeed={lastSeed}
              overrideCount={overrideCount}
              onOpenNodeInspector={() => setInspectorOpen(true)}
              activeRefCount={activeRefImages.length}
              promptEmpty={!prompt.trim()}
              generating={generating}
              polishing={polishing}
              onPolishPrompt={handlePolishPrompt}
              onGenerate={() => doGenerate()}
            />

            {genError && (
              <div style={{ fontSize: '10px', color: 'var(--danger, #e06c75)', lineHeight: '1.3', marginTop: '2px' }}>
                {genError}
              </div>
            )}
          </div>

          <Handle type="source" position={Position.Right} />
        </div>
      )}

      {inspectorOpen &&
        workflowCaps.workflow &&
        createPortal(
          <div
            className="nodrag nopan nowheel"
            onClick={(e) => {
              if (e.target === e.currentTarget) setInspectorOpen(false)
            }}
            onWheel={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              background: 'rgba(0, 0, 0, 0.58)',
              backdropFilter: 'blur(4px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '20px',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 'min(780px, 94vw)',
                maxHeight: '86vh',
                display: 'flex',
                flexDirection: 'column',
                borderRadius: '10px',
                background: 'var(--surface, #16181f)',
                border: '1px solid var(--border)',
                boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderBottom: '1px solid var(--border)',
                  gap: '10px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexWrap: 'wrap' }}>
                  <Sliders size={15} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text)' }}>
                    ComfyUI 完整节点参数：{workflowCaps.workflow.name}
                  </span>
                  <span
                    style={{
                      fontSize: '10.5px',
                      padding: '1px 6px',
                      borderRadius: '4px',
                      background: 'rgba(99, 102, 241, 0.16)',
                      color: 'var(--accent)',
                      fontWeight: 600,
                    }}
                  >
                    {workflowCaps.workflow.category === 'universal'
                      ? '全能通用 (0/1/多图自动)'
                      : workflowCaps.workflow.category === 'multi'
                      ? '多图融合'
                      : workflowCaps.workflow.category === 'edit'
                      ? '单图编辑'
                      : '文生图'}
                  </span>
                  {inspectLoading && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: 'var(--text-muted)' }}>
                      <Loader2 size={11} className="spin" />
                      同步实时 ComfyUI /object_info...
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                  {overrideCount > 0 && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => setParamOverrides({})}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '11.5px',
                        padding: '4px 10px',
                      }}
                    >
                      <RotateCcw size={11} />
                      <span>全部重置 ({overrideCount})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-sm primary"
                    onClick={() => setInspectorOpen(false)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11.5px',
                      padding: '4px 12px',
                    }}
                  >
                    <X size={12} />
                    <span>完成</span>
                  </button>
                </div>
              </div>

              <div style={{ padding: '14px 16px', overflowY: 'auto', flex: 1 }}>
                <ComfyNodeInspector
                  nodes={inspectedNodes}
                  overrides={paramOverrides}
                  onChangeValue={handleChangeOverride}
                  onResetField={handleResetOverride}
                  mapping={workflowCaps.workflow.mapping}
                  maxHeight="58vh"
                />
              </div>

              <div
                style={{
                  padding: '8px 16px',
                  borderTop: '1px solid var(--border)',
                  fontSize: '11px',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  此处修改仅对当前画布卡片本次/后续生图生效；若需把常用字段固定到卡片表面，可在「设置 → ComfyUI 工作流」中点击参数右侧的 📌 图标。
                </span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
})
