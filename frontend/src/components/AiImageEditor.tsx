import { useState, useEffect, useCallback, useRef } from 'react'
import { useReactFlow, useEdges, useNodes } from 'reactflow'
import { toPlayableVideoUrl, releaseVideoElement, restartVideoFromStart } from './nodes/CanvasVideoPlayer'
import {
  Sparkles,
  Wand2,
  Loader2,
  Copy,
  Check,
  Lock,
  Dices,
  Sliders,
  RotateCcw,
  Save,
  RefreshCw,
  Maximize2,
  AlertCircle,
  X,
  Pencil,
} from 'lucide-react'
import { api, comfyApi, type ComfyWorkflowData, type ComfyNodeInfo, type ComfyNodeFieldInfo } from '../api'
import { useStore } from '../store'
import { extractWorkflowCapabilities, parseNodesLocally } from '../utils/comfyWorkflow'
import { parseAiNodeData, persistAiNodeData, runAiImageGeneration } from '../utils/aiImageRunner'
import { collectUpstreamContext, resolveNodeImageUrls } from './nodes/ai-image/upstream'
import RefImagesBar from './nodes/ai-image/RefImagesBar'
import ComfyNodeInspector from './ComfyNodeInspector'

interface AiImageEditorProps {
  nodeId: string
  mediaMode?: 'image' | 'video'
}

export default function AiImageEditor({ nodeId, mediaMode: propMediaMode }: AiImageEditorProps) {
  const { isWindowMode, closePanel, aiGenTasks, clearAiGenTask } = useStore()
  const { getNode, getEdges, setNodes } = useReactFlow()
  // 订阅画布节点和连线变更，确保上游连线或后台出图完成后编辑器立即刷新
  const allNodes = useNodes()
  const allEdges = useEdges()

  const liveNode = allNodes.find((n) => n.id === nodeId) || getNode(nodeId)
  const parsedData = parseAiNodeData(liveNode?.data)
  const genTask = aiGenTasks[nodeId]
  const generating = Boolean(genTask?.running)
  const progressText = genTask?.progress || ''
  const taskError = genTask?.error || ''

  const [activeTab, setActiveTab] = useState<'compose' | 'params'>('compose')
  const [title, setTitle] = useState<string>(parsedData.title || 'AI 生图')
  const [editingTitle, setEditingTitle] = useState(false)
  const [prompt, setPrompt] = useState<string>(parsedData.prompt || '')
  const [workflowId, setWorkflowId] = useState<string>(parsedData.workflow_id || 'auto')
  const [seedLocked, setSeedLocked] = useState<boolean>(Boolean(parsedData.seed_locked))
  const [paramOverrides, setParamOverrides] = useState<Record<string, Record<string, any>>>(() =>
    parsedData.param_overrides && typeof parsedData.param_overrides === 'object'
      ? parsedData.param_overrides
      : {},
  )
  const [ignoredNodes, setIgnoredNodes] = useState<string[]>(() =>
    Array.isArray(parsedData.ignored_nodes) ? parsedData.ignored_nodes : [],
  )
  const [excludedRefIds, setExcludedRefIds] = useState<Set<string>>(new Set())
  const [videoMediaToggles, setVideoMediaToggles] = useState<Record<string, { video?: boolean; audio?: boolean }>>(() =>
    parsedData.video_media_toggles && typeof parsedData.video_media_toggles === 'object'
      ? parsedData.video_media_toggles
      : {},
  )
  const [guideFrameSeconds, setGuideFrameSeconds] = useState<number[]>(() =>
    Array.isArray(parsedData.guide_frame_seconds) ? parsedData.guide_frame_seconds : [],
  )
  const [workflows, setWorkflows] = useState<ComfyWorkflowData[]>([])
  const [inspectedNodes, setInspectedNodes] = useState<ComfyNodeInfo[]>([])
  const [inspectLoading, setInspectLoading] = useState(false)
  const [syncingWorkflow, setSyncingWorkflow] = useState(false)
  const [polishing, setPolishing] = useState(false)
  const [localError, setLocalError] = useState('')
  const [syncToast, setSyncToast] = useState('')
  const [copiedPrompt, setCopiedPrompt] = useState(false)

  const lastNodeIdRef = useRef<string>(nodeId)
  const promptSaveTimerRef = useRef<number | null>(null)

  // 稳定的 ref 回调：内联箭头函数会在每次重渲染时触发 ref 卸载→releaseVideoElement，导致预览视频黑屏/只播一次
  const setEditorPreviewVideoRef = useCallback((el: HTMLVideoElement | null) => {
    const prev = (window as any).__scEditorPreviewVideo as HTMLVideoElement | undefined
    if (prev && prev !== el) {
      releaseVideoElement(prev)
    }
    ;(window as any).__scEditorPreviewVideo = el || undefined
  }, [])

  // 切换编辑节点时，重新从新节点 data 初始化表单状态
  useEffect(() => {
    if (lastNodeIdRef.current !== nodeId) {
      lastNodeIdRef.current = nodeId
      const d = parseAiNodeData(getNode(nodeId)?.data)
      setTitle(d.title || 'AI 生图')
      setPrompt(d.prompt || '')
      setWorkflowId(d.workflow_id || 'auto')
      setSeedLocked(Boolean(d.seed_locked))
      setParamOverrides(d.param_overrides && typeof d.param_overrides === 'object' ? d.param_overrides : {})
      setIgnoredNodes(Array.isArray(d.ignored_nodes) ? d.ignored_nodes : [])
      setExcludedRefIds(new Set())
      setVideoMediaToggles(
        d.video_media_toggles && typeof d.video_media_toggles === 'object' ? d.video_media_toggles : {},
      )
      setGuideFrameSeconds(Array.isArray(d.guide_frame_seconds) ? d.guide_frame_seconds : [])
      setLocalError('')
      setSyncToast('')
      setActiveTab('compose')
    }
  }, [nodeId, getNode])

  // 当后台生图更新标题（如默认标题自动命名）时同步标题框
  useEffect(() => {
    if (parsedData.title && parsedData.title !== title && document.activeElement?.className !== 'ai-editor-title-input') {
      setTitle(parsedData.title)
    }
  }, [parsedData.title])

  // 加载 ComfyUI 工作流列表
  useEffect(() => {
    let alive = true
    comfyApi
      .getWorkflows()
      .then((list) => {
        if (alive && Array.isArray(list)) setWorkflows(list)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [nodeId])

  const mediaMode: 'image' | 'video' =
    propMediaMode || (liveNode?.type === 'ai_video' || parsedData.media_mode === 'video' ? 'video' : 'image')

  // 收集上游参考图、视频、音频与文本节点
  const upstreamCtx = collectUpstreamContext(nodeId, () => allEdges, (id) => allNodes.find((n) => n.id === id) || getNode(id))
  const refImages = upstreamCtx.refImages
  const refVideos = upstreamCtx.refVideos
  const refAudio = upstreamCtx.refAudio
  const activeRefImages = refImages.filter((r) => !excludedRefIds.has(r.nodeId))
  const textUpstreamNodeId = upstreamCtx.textUpstreamNodeId
  const textUpstreamTitle = upstreamCtx.textUpstreamTitle

  const workflowCaps = extractWorkflowCapabilities(workflows, workflowId, activeRefImages.length, mediaMode)
  const slotCount = workflowCaps.workflow?.mapping?.images?.length ?? 0
  const pinnedRefs = workflowCaps.workflow?.mapping?.exposed_params || []
  const lastSeed = typeof parsedData.seed_used === 'number' && parsedData.seed_used > 0 ? parsedData.seed_used : null

  const overrideCount =
    Object.values(paramOverrides).reduce((sum, fMap) => sum + Object.keys(fMap || {}).length, 0) +
    ignoredNodes.length

  const activeVideoSpecs = refVideos
    .filter((v) => !excludedRefIds.has(v.nodeId))
    .map((v) => {
      const t = videoMediaToggles[v.nodeId] || {}
      return { include_video: t.video !== false, include_audio: t.audio !== false }
    })
    .filter((sp) => sp.include_video || sp.include_audio)
  const activeAudioCount = refAudio.filter((a) => !excludedRefIds.has(a.nodeId)).length
  const isGuideWf = Boolean(workflowCaps.workflow?.workflow_json?.includes('AddGuide'))
  const activeGuideSecs =
    isGuideWf && activeRefImages.length >= 2
      ? Array.from({ length: activeRefImages.length - 1 }, (_, i) => {
          const v = guideFrameSeconds[i]
          return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : Number(((i + 1) * 1.5).toFixed(2))
        })
      : []
  const previewDepsKey = JSON.stringify({
    wfId: workflowCaps.workflow?.id || '',
    imgCount: activeRefImages.length,
    vidSpecs: activeVideoSpecs,
    audCount: activeAudioCount,
    guideSecs: activeGuideSecs,
  })

  // 解析并同步当前激活工作流的 ComfyUI 实时动态节点 Schema（含自动扩容/裁剪后的节点）
  useEffect(() => {
    const activeWf = workflowCaps.workflow
    if (!activeWf) {
      setInspectedNodes([])
      return
    }
    setInspectedNodes(parseNodesLocally(activeWf.workflow_json))

    let alive = true
    setInspectLoading(true)
    comfyApi
      .previewNodes({
        workflow_id: activeWf.id,
        image_count: activeRefImages.length,
        video_specs: activeVideoSpecs,
        audio_count: activeAudioCount,
        guide_frame_seconds: activeGuideSecs,
      })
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
  }, [workflowCaps.workflow?.id, workflowCaps.workflow?.workflow_json, previewDepsKey])

  // 清理防抖定时器
  useEffect(() => {
    return () => {
      if (promptSaveTimerRef.current) window.clearTimeout(promptSaveTimerRef.current)
    }
  }, [])

  const saveOverridesAndIgnored = useCallback(
    (nextOverrides: Record<string, Record<string, any>>, nextIgnored: string[]) => {
      const cleanOverrides: Record<string, Record<string, any>> = {}
      for (const [nid, fm] of Object.entries(nextOverrides)) {
        if (fm && Object.keys(fm).length > 0) cleanOverrides[nid] = fm
      }
      persistAiNodeData(
        nodeId,
        {
          workflow_id: workflowId,
          param_overrides: Object.keys(cleanOverrides).length > 0 ? cleanOverrides : undefined,
          ignored_nodes: nextIgnored.length > 0 ? nextIgnored : undefined,
        },
        getNode,
        setNodes,
      )
    },
    [nodeId, workflowId, getNode, setNodes],
  )

  const handleTitleBlur = () => {
    const finalTitle = title.trim() || 'AI 生图'
    setTitle(finalTitle)
    persistAiNodeData(nodeId, {}, getNode, setNodes, { title: finalTitle })
  }

  const handlePromptChange = (val: string) => {
    setPrompt(val)
    if (promptSaveTimerRef.current) window.clearTimeout(promptSaveTimerRef.current)
    promptSaveTimerRef.current = window.setTimeout(() => {
      persistAiNodeData(nodeId, { prompt: val }, getNode, setNodes)
    }, 350)
  }

  const handleWorkflowIdChange = (nextId: string) => {
    setWorkflowId(nextId)
    if (nextId !== workflowId) {
      setParamOverrides({})
      setIgnoredNodes([])
      persistAiNodeData(
        nodeId,
        { workflow_id: nextId, param_overrides: undefined, ignored_nodes: undefined },
        getNode,
        setNodes,
      )
    }
  }

  const handleToggleSeedLock = () => {
    const next = !seedLocked
    setSeedLocked(next)
    persistAiNodeData(nodeId, { seed_locked: next }, getNode, setNodes)
  }

  const handleChangeOverride = useCallback(
    (targetNodeId: string, fieldName: string, value: any) => {
      setParamOverrides((prev) => {
        const next = {
          ...prev,
          [targetNodeId]: { ...(prev[targetNodeId] || {}), [fieldName]: value },
        }
        saveOverridesAndIgnored(next, ignoredNodes)
        return next
      })
    },
    [ignoredNodes, saveOverridesAndIgnored],
  )

  const handleResetOverride = useCallback(
    (targetNodeId: string, fieldName: string) => {
      setParamOverrides((prev) => {
        const nodeMap = { ...(prev[targetNodeId] || {}) }
        delete nodeMap[fieldName]
        const next = { ...prev }
        if (Object.keys(nodeMap).length === 0) delete next[targetNodeId]
        else next[targetNodeId] = nodeMap
        saveOverridesAndIgnored(next, ignoredNodes)
        return next
      })
    },
    [ignoredNodes, saveOverridesAndIgnored],
  )

  const handleToggleIgnoreNode = useCallback(
    (targetNodeId: string) => {
      setIgnoredNodes((prev) => {
        const next = prev.includes(targetNodeId)
          ? prev.filter((x) => x !== targetNodeId)
          : [...prev, targetNodeId]
        saveOverridesAndIgnored(paramOverrides, next)
        return next
      })
    },
    [paramOverrides, saveOverridesAndIgnored],
  )

  const handleResetAllOverrides = () => {
    setParamOverrides({})
    setIgnoredNodes([])
    saveOverridesAndIgnored({}, [])
  }

  const handleSyncToWorkflow = async () => {
    const wf = workflowCaps.workflow
    if (!wf) return
    setSyncingWorkflow(true)
    setLocalError('')
    try {
      const parsedGraph = JSON.parse(wf.workflow_json || '{}')
      for (const [nid, fm] of Object.entries(paramOverrides)) {
        const nodeObj = parsedGraph?.[nid]
        if (!nodeObj || !nodeObj.inputs || typeof nodeObj.inputs !== 'object') continue
        for (const [fk, fv] of Object.entries(fm || {})) {
          if (Array.isArray(nodeObj.inputs[fk])) continue
          nodeObj.inputs[fk] = fv
        }
      }
      const nextIgnored = Array.from(new Set([...(wf.mapping?.ignored_nodes || []), ...ignoredNodes]))
      const nextMapping = {
        ...(wf.mapping || {}),
        ignored_nodes: nextIgnored.length > 0 ? nextIgnored : undefined,
      }
      await comfyApi.updateWorkflow(wf.id, {
        workflow_json: JSON.stringify(parsedGraph, null, 2),
        mapping: nextMapping,
      })
      const refreshed = await comfyApi.getWorkflows()
      if (Array.isArray(refreshed)) setWorkflows(refreshed)
      setParamOverrides({})
      setIgnoredNodes([])
      saveOverridesAndIgnored({}, [])
      setSyncToast('已同步至工作流默认值')
      window.setTimeout(() => setSyncToast(''), 2200)
    } catch (err: any) {
      setLocalError(err?.message || '同步参数到工作流失败')
    } finally {
      setSyncingWorkflow(false)
    }
  }

  const handleFetchUpstream = async () => {
    if (!textUpstreamNodeId) return
    const upNode = allNodes.find((n) => n.id === textUpstreamNodeId) || getNode(textUpstreamNodeId)
    if (!upNode) return
    try {
      if (upNode.type === 'document') {
        const doc = await api.getDoc(upNode.id)
        if (doc && doc.content) {
          const clean = doc.content.replace(/#+|\*+|`+/g, '').trim()
          setPrompt(clean)
          persistAiNodeData(nodeId, { prompt: clean }, getNode, setNodes)
        }
      } else if (upNode.type === 'chat') {
        const conv = await api.getConversation(upNode.id)
        if (conv && conv.messages) {
          try {
            const msgs = JSON.parse(conv.messages)
            const last = msgs[msgs.length - 1]
            if (last && last.content) {
              const clean = String(last.content).trim()
              setPrompt(clean)
              persistAiNodeData(nodeId, { prompt: clean }, getNode, setNodes)
            }
          } catch {}
        }
      }
    } catch (e) {
      console.error('[AiImageEditor] 读取上游文本失败:', e)
    }
  }

  const handlePolishPrompt = async () => {
    if (!prompt.trim() || polishing || generating) return
    setPolishing(true)
    setLocalError('')
    try {
      const mode = activeRefImages.length > 0 ? 'edit' : 't2i'
      const res = await api.rewriteImagePrompt(prompt.trim(), mode, activeRefImages.length)
      if (res?.prompt) {
        setPrompt(res.prompt)
        persistAiNodeData(nodeId, { prompt: res.prompt }, getNode, setNodes)
      }
    } catch (err: any) {
      setLocalError(err?.message || '提示词润色失败，请确认已配置可用 LLM')
    } finally {
      setPolishing(false)
    }
  }

  const handleGenerate = async () => {
    if (generating || !prompt.trim()) return
    setLocalError('')
    if (promptSaveTimerRef.current) window.clearTimeout(promptSaveTimerRef.current)
    persistAiNodeData(nodeId, { prompt: prompt.trim() }, getNode, setNodes)

    const isGuideWf = Boolean(workflowCaps.workflow?.workflow_json?.includes('AddGuide'))
    const effectiveGuideSecs =
      isGuideWf && activeRefImages.length >= 2
        ? Array.from({ length: activeRefImages.length - 1 }, (_, i) => {
            const v = guideFrameSeconds[i]
            return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : Number(((i + 1) * 1.5).toFixed(2))
          })
        : undefined

    await runAiImageGeneration({
      nodeId,
      prompt: prompt.trim(),
      workflowId,
      mediaMode,
      workflows,
      excludedRefIds,
      videoMediaToggles,
      guideFrameSeconds: effectiveGuideSecs,
      paramOverrides,
      ignoredNodes,
      seedLocked,
      lastSeed,
      getEdges,
      getNode,
      setNodes,
    })
  }

  const updateGuideFrameSecond = (guideIdx: number, val: number) => {
    setGuideFrameSeconds((prev) => {
      const next = [...prev]
      while (next.length <= guideIdx) {
        next.push(Number(((next.length + 1) * 1.5).toFixed(2)))
      }
      next[guideIdx] = Number.isFinite(val) && val >= 0 ? val : 0
      persistAiNodeData(nodeId, { guide_frame_seconds: next }, getNode, setNodes)
      return next
    })
  }

  const toggleExcludeRef = (refNodeId: string) => {
    setExcludedRefIds((prev) => {
      const next = new Set(prev)
      if (next.has(refNodeId)) next.delete(refNodeId)
      else next.add(refNodeId)
      return next
    })
  }

  const toggleVideoTrack = (refNodeId: string, track: 'video' | 'audio') => {
    setVideoMediaToggles((prev) => {
      const cur = prev[refNodeId] || {}
      const curVal = track === 'video' ? cur.video !== false : cur.audio !== false
      const next = {
        ...prev,
        [refNodeId]: {
          ...cur,
          [track]: !curVal,
        },
      }
      persistAiNodeData(nodeId, { video_media_toggles: next }, getNode, setNodes)
      return next
    })
  }

  const { fullUrl } = resolveNodeImageUrls(parsedData.url || '', parsedData.base64 || '')
  const hasImage = Boolean(fullUrl)
  const isVideoOutput =
    parsedData.media_type === 'video' ||
    /\.(mp4|webm|mov|mkv)(\?|$)/i.test(parsedData.url || '')
  const displayError = localError || taskError
  const autoModeHint =
    mediaMode === 'video'
      ? '生视频默认'
      : activeRefImages.length > 0
      ? '参考生图默认'
      : '文生图默认'

  const renderPinnedParams = () => {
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
      <div className="ai-editor-section">
        <span className="ai-editor-section-label">已固定快捷参数</span>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px 12px',
            padding: '8px 10px',
            borderRadius: 'var(--radius)',
            background: 'var(--surface-subtle)',
            border: '1px solid var(--border)',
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
                  gap: '6px',
                  fontSize: '12px',
                  color: hasCustom ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                <span>{field.name}:</span>
                {field.type === 'combo' && field.options && field.options.length > 0 ? (
                  <select
                    disabled={generating || polishing}
                    value={curVal !== undefined && curVal !== null ? String(curVal) : ''}
                    onChange={(e) => handleChangeOverride(ref.node_id, ref.field, e.target.value)}
                    style={{
                      maxWidth: '160px',
                      backgroundColor: 'var(--surface-2)',
                      border: `1px solid ${hasCustom ? 'var(--accent)' : 'var(--border)'}`,
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--text)',
                      fontSize: '12px',
                      padding: '3px 6px',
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
                    disabled={generating || polishing}
                    checked={Boolean(curVal)}
                    onChange={(e) => handleChangeOverride(ref.node_id, ref.field, e.target.checked)}
                  />
                ) : field.type === 'number' ? (
                  <input
                    type="number"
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
                      width: '76px',
                      background: 'var(--surface-2)',
                      border: `1px solid ${hasCustom ? 'var(--accent)' : 'var(--border)'}`,
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--text)',
                      fontSize: '12px',
                      padding: '3px 6px',
                      fontFamily: 'var(--font-mono)',
                    }}
                  />
                ) : (
                  <input
                    type="text"
                    disabled={generating || polishing}
                    value={curVal !== undefined && curVal !== null ? String(curVal) : ''}
                    onChange={(e) => handleChangeOverride(ref.node_id, ref.field, e.target.value)}
                    style={{
                      width: '130px',
                      background: 'var(--surface-2)',
                      border: `1px solid ${hasCustom ? 'var(--accent)' : 'var(--border)'}`,
                      borderRadius: 'var(--radius-sm)',
                      color: 'var(--text)',
                      fontSize: '12px',
                      padding: '3px 6px',
                    }}
                  />
                )}
              </label>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="ai-editor-root">
      {/* ── 顶部栏：图标 + 紧凑标题（双击或点铅笔编辑）+ 宽敞拖拽留白区 + 元数据 + 关闭 ── */}
      <div className="ai-editor-header" style={isWindowMode ? { paddingRight: '46px', cursor: 'grab' } : undefined}>
        <span className="node-icon-badge ai-img" style={{ width: 24, height: 24, borderRadius: 6, flexShrink: 0 }}>
          <Sparkles size={13} />
        </span>
        {editingTitle ? (
          <input
            type="text"
            autoFocus
            className="ai-editor-title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => {
              setEditingTitle(false)
              handleTitleBlur()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setEditingTitle(false)
                handleTitleBlur()
              } else if (e.key === 'Escape') {
                setTitle(parsedData.title || 'AI 生图')
                setEditingTitle(false)
              }
            }}
            placeholder="未命名生图节点"
          />
        ) : (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
            <span
              className="ai-editor-title-text"
              onDoubleClick={() => setEditingTitle(true)}
              title={`${title}（双击重命名）`}
            >
              {title}
            </span>
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              title="重命名"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                padding: '3px',
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: '4px',
                flexShrink: 0,
              }}
            >
              <Pencil size={12} />
            </button>
          </div>
        )}
        <div style={{ flex: 1, minWidth: 24 }} title={isWindowMode ? '按住此处拖动窗口' : undefined} />
        {parsedData.width && parsedData.height && (
          <span
            style={{
              fontSize: '11px',
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-muted)',
              padding: '2px 6px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              flexShrink: 0,
            }}
          >
            {parsedData.width}×{parsedData.height}
          </span>
        )}
        <button className="panel-close" onClick={closePanel} title="关闭面板">
          ×
        </button>
      </div>

      {/* ── 主工作区：多窗口模式下采用左右分栏（左大图预览 + 右创作/参数区），侧边栏模式仅展示创作/参数区 ── */}
      <div className="ai-editor-workspace">
        {isWindowMode && (hasImage || generating) && (
          <div
            className="ai-editor-window-preview"
            onClick={() => {
              if (hasImage && !isVideoOutput) {
                window.dispatchEvent(new CustomEvent('open-image-preview', { detail: { src: fullUrl, title } }))
              }
            }}
            title={hasImage && !isVideoOutput ? '点击全屏查看大图' : undefined}
          >
            {hasImage && (
              isVideoOutput ? (
                <video
                  key={fullUrl}
                  ref={setEditorPreviewVideoRef}
                  src={toPlayableVideoUrl(fullUrl)}
                  width={768}
                  height={1344}
                  preload="metadata"
                  controls
                  muted
                  loop
                  playsInline
                  onEnded={(e) => restartVideoFromStart(e.currentTarget)}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              ) : (
                <img src={fullUrl} alt={title} draggable={false} />
              )
            )}
            {hasImage && !generating && (
              <button
                type="button"
                className="ai-img-hover-btn"
                style={{ position: 'absolute', top: 12, right: 12 }}
                onClick={(e) => {
                  e.stopPropagation()
                  window.dispatchEvent(new CustomEvent('open-image-preview', { detail: { src: fullUrl, title } }))
                }}
                title="全屏放大预览"
              >
                <Maximize2 size={13} />
              </button>
            )}
            {generating && (
              <div className="ai-img-progress-scrim" style={{ cursor: 'default' }}>
                <Loader2 size={24} className="spin-animate" style={{ color: 'var(--accent)' }} />
                <span style={{ fontSize: '13px', fontWeight: 500 }}>
                  {progressText || 'ComfyUI 正在执行生图...'}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="ai-editor-main-col">
      {/* ── 双 Tab 导航栏：创作配置 / 节点参数 ── */}
      <div className="ai-editor-tabs">
        <div className="ai-editor-tab-group">
          <button
            type="button"
            className={`ai-editor-tab ${activeTab === 'compose' ? 'active' : ''}`}
            onClick={() => setActiveTab('compose')}
          >
            <Sparkles size={13} />
            <span>创作配置</span>
          </button>
          <button
            type="button"
            className={`ai-editor-tab ${activeTab === 'params' ? 'active' : ''}`}
            onClick={() => setActiveTab('params')}
          >
            <Sliders size={13} />
            <span>节点参数{overrideCount > 0 ? ` (${overrideCount})` : ''}</span>
          </button>
        </div>

        {activeTab === 'params' && overrideCount > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="btn-sm"
              onClick={handleResetAllOverrides}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', padding: '4px 8px' }}
            >
              <RotateCcw size={11} />
              <span>重置</span>
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={handleSyncToWorkflow}
              disabled={syncingWorkflow}
              title="将当前修改的参数和忽略节点写入工作流模板默认值"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11.5px',
                padding: '4px 8px',
                borderColor: 'var(--accent-border)',
                color: 'var(--accent)',
                background: 'var(--accent-soft)',
              }}
            >
              {syncingWorkflow ? <Loader2 size={11} className="spin-animate" /> : <Save size={11} />}
              <span>同步到工作流</span>
            </button>
          </div>
        )}
      </div>

      {/* ── 主内容滚动区 ── */}
      <div className="ai-editor-body">
        {/* 侧边栏模式下的轻量实时状态条 */}
        {!isWindowMode && generating && (
          <div className="ai-editor-banner info">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <Loader2 size={13} className="spin-animate" />
              <span>{progressText || 'ComfyUI 正在执行生图...'}</span>
            </span>
          </div>
        )}

        {syncToast && (
          <div
            className="ai-editor-banner"
            style={{
              background: 'var(--success-bg)',
              border: '1px solid var(--success-border)',
              color: 'var(--success-text)',
            }}
          >
            <span>✓ {syncToast}</span>
          </div>
        )}

        {displayError && (
          <div className="ai-editor-banner danger">
            <span style={{ display: 'inline-flex', alignItems: 'flex-start', gap: '6px', flex: 1 }}>
              <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span style={{ wordBreak: 'break-word' }}>{displayError}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setLocalError('')
                clearAiGenTask(nodeId)
              }}
              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 2 }}
              title="关闭提示"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {activeTab === 'compose' ? (
          <>
            {/* 1. 上游参考图管理 */}
            <RefImagesBar
              refImages={refImages}
              excludedRefIds={excludedRefIds}
              onToggleExclude={toggleExcludeRef}
              maxRefSlots={
                slotCount === 1 || workflowCaps.workflow?.workflow_json?.includes('AddGuide')
                  ? undefined
                  : slotCount || undefined
              }
            />

            {workflowCaps.workflow?.workflow_json?.includes('AddGuide') && activeRefImages.length >= 2 && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 8px',
                  borderRadius: '6px',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  fontSize: '11px',
                }}
              >
                <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>⏱ 关键帧时间点 (秒):</span>
                <span
                  style={{
                    padding: '2px 6px',
                    borderRadius: '4px',
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    color: 'var(--text-muted)',
                  }}
                >
                  图1: 0s (首帧)
                </span>
                {activeRefImages.slice(1).map((img, idx) => {
                  const secVal =
                    typeof guideFrameSeconds[idx] === 'number' && Number.isFinite(guideFrameSeconds[idx])
                      ? guideFrameSeconds[idx]
                      : Number(((idx + 1) * 1.5).toFixed(2))
                  return (
                    <label
                      key={img.nodeId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        background: 'var(--surface)',
                        border: '1px solid var(--accent-border)',
                        color: 'var(--text)',
                      }}
                      title={`第 ${idx + 2} 张关键帧 (${img.title}) 出现的秒数`}
                    >
                      <span>图{idx + 2}:</span>
                      <input
                        type="number"
                        min={0}
                        step={0.1}
                        value={secVal}
                        onChange={(e) => {
                          const raw = parseFloat(e.target.value)
                          if (!Number.isNaN(raw)) updateGuideFrameSecond(idx, raw)
                        }}
                        style={{
                          width: '48px',
                          padding: '1px 4px',
                          fontSize: '11px',
                          fontFamily: 'var(--font-mono)',
                          background: 'var(--surface-2)',
                          border: '1px solid var(--border)',
                          borderRadius: '3px',
                          color: 'var(--text)',
                        }}
                      />
                      <span style={{ color: 'var(--text-muted)' }}>s</span>
                    </label>
                  )
                })}
              </div>
            )}

            {(refVideos.length > 0 || refAudio.length > 0) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '-2px' }}>
                {refVideos.map((v, i) => {
                  const t = videoMediaToggles[v.nodeId] || {}
                  const incVideo = t.video !== false
                  const incAudio = t.audio !== false
                  const fullyOff = !incVideo && !incAudio
                  return (
                    <div
                      key={v.nodeId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '3px 7px',
                        borderRadius: '6px',
                        border: `1px solid ${fullyOff ? 'var(--border)' : 'var(--accent-border)'}`,
                        background: fullyOff ? 'var(--surface-2)' : 'var(--accent-soft)',
                        fontSize: '11px',
                        color: fullyOff ? 'var(--text-muted)' : 'var(--text)',
                        opacity: fullyOff ? 0.65 : 1,
                      }}
                      title={v.src}
                    >
                      <span style={{ maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        🎬 视频{i + 1} · {v.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleVideoTrack(v.nodeId, 'video')}
                        title={incVideo ? '点击断开此视频的画面输入' : '点击连接此视频的画面输入'}
                        style={{
                          fontSize: '10px',
                          padding: '1px 5px',
                          borderRadius: '4px',
                          border: `1px solid ${incVideo ? 'var(--accent)' : 'var(--border)'}`,
                          background: incVideo ? 'var(--accent)' : 'transparent',
                          color: incVideo ? 'var(--text-on-accent)' : 'var(--text-muted)',
                          cursor: 'pointer',
                          textDecoration: incVideo ? 'none' : 'line-through',
                        }}
                      >
                        画面
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleVideoTrack(v.nodeId, 'audio')}
                        title={incAudio ? '点击断开此视频的原声音轨' : '点击连接此视频的原声音轨'}
                        style={{
                          fontSize: '10px',
                          padding: '1px 5px',
                          borderRadius: '4px',
                          border: `1px solid ${incAudio ? 'var(--accent)' : 'var(--border)'}`,
                          background: incAudio ? 'var(--accent)' : 'transparent',
                          color: incAudio ? 'var(--text-on-accent)' : 'var(--text-muted)',
                          cursor: 'pointer',
                          textDecoration: incAudio ? 'none' : 'line-through',
                        }}
                      >
                        原声
                      </button>
                    </div>
                  )
                })}
                {refAudio.map((a, i) => {
                  const excluded = excludedRefIds.has(a.nodeId)
                  return (
                    <button
                      key={a.nodeId}
                      type="button"
                      onClick={() => toggleExcludeRef(a.nodeId)}
                      title={excluded ? `已断开「${a.title}」，点击重新连接` : `已连接「${a.title}」，点击断开`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '3px 8px',
                        borderRadius: '6px',
                        border: `1px solid ${excluded ? 'var(--border)' : 'var(--accent-border)'}`,
                        background: excluded ? 'var(--surface-2)' : 'var(--accent-soft)',
                        fontSize: '11px',
                        color: excluded ? 'var(--text-muted)' : 'var(--text)',
                        opacity: excluded ? 0.65 : 1,
                        cursor: 'pointer',
                        textDecoration: excluded ? 'line-through' : 'none',
                      }}
                    >
                      <span>🎵 音频{i + 1} · {a.title}</span>
                      <span style={{ fontSize: '10px', opacity: 0.8 }}>{excluded ? '已断' : '已连'}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {/* 槽位不匹配告警 */}
            {workflowCaps.workflow && activeRefImages.length > 0 && slotCount === 0 && (
              <div className="ai-editor-banner warning">
                <span>
                  ⚠️ 「{workflowCaps.workflow.name}」为纯文生图模板（无 LoadImage 槽），请改选参考生图工作流
                </span>
                {workflowId !== 'auto' && (
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => handleWorkflowIdChange('auto')}
                    style={{
                      fontSize: '11px',
                      padding: '2px 8px',
                      borderColor: 'var(--warning-border)',
                      color: 'var(--warning-text)',
                    }}
                  >
                    切回 ⚡自动匹配
                  </button>
                )}
              </div>
            )}

            {workflowCaps.workflow &&
              slotCount > 1 &&
              !workflowCaps.workflow.workflow_json?.includes('AddGuide') &&
              activeRefImages.length > slotCount && (
              <div className="ai-editor-banner warning">
                <span>
                  ⚠️ 已连接 {activeRefImages.length} 张参考图，当前固定多槽模板仅有 {slotCount} 个槽位，第 {slotCount + 1}～{activeRefImages.length} 张不会生效
                </span>
              </div>
            )}

            {/* 2. 工作流选择 + 锁种 */}
            <div className="ai-editor-section">
              <div className="ai-editor-section-header">
                <span className="ai-editor-section-label">ComfyUI 工作流</span>
                {lastSeed && (
                  <span style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                    Seed: {lastSeed}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <select
                  value={workflowId || 'auto'}
                  onChange={(e) => handleWorkflowIdChange(e.target.value)}
                  disabled={generating || polishing}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    backgroundColor: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    color: 'var(--text)',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '12.5px',
                    padding: '6px 8px',
                    outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <option value="auto">⚡ 自动匹配 ({autoModeHint})</option>
                  {[...workflows]
                    .sort((a, b) => {
                      const order: Record<string, number> = { t2i: 0, edit: 1, multi: 2, universal: 3, video: 4 }
                      const diff = (order[a.category] ?? 9) - (order[b.category] ?? 9)
                      if (diff !== 0) return diff
                      if (a.is_default !== b.is_default) return a.is_default ? -1 : 1
                      return a.name.localeCompare(b.name, 'zh-CN')
                    })
                    .map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      [{wf.category === 'video' ? '视频' : wf.category === 'universal' ? '全能' : wf.category === 'multi' || wf.category === 'edit' ? '参考生图' : '文生图'}] {wf.name}
                      {wf.is_default ? ' ★' : ''}
                    </option>
                  ))}
                </select>

                {workflowCaps.hasSeed && (
                  <button
                    type="button"
                    disabled={generating || !lastSeed}
                    onClick={handleToggleSeedLock}
                    title={
                      !lastSeed
                        ? '生成一次后可锁定随机种子微调提示词'
                        : seedLocked
                        ? `已锁定种子: ${lastSeed}（点击切换为随机）`
                        : `当前随机抽卡（点击锁定上次种子: ${lastSeed}）`
                    }
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '6px 10px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '12px',
                      background: seedLocked ? 'var(--accent-soft)' : 'var(--surface-2)',
                      border: `1px solid ${seedLocked ? 'var(--accent-border)' : 'var(--border)'}`,
                      color: seedLocked ? 'var(--accent)' : 'var(--text-muted)',
                      cursor: generating || !lastSeed ? 'not-allowed' : 'pointer',
                      opacity: !lastSeed ? 0.5 : 1,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {seedLocked ? <Lock size={12} /> : <Dices size={12} />}
                    <span>{seedLocked ? '已锁种' : '随机'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* 3. 提示词编辑区 */}
            <div className="ai-editor-section" style={{ flex: 1, minHeight: 0 }}>
              <div className="ai-editor-section-header">
                <span className="ai-editor-section-label">画面提示词</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  {Boolean(textUpstreamNodeId) && (
                    <button
                      type="button"
                      onClick={handleFetchUpstream}
                      title={`完整读取前置节点【${textUpstreamTitle}】中的文字`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '3px 8px',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '11.5px',
                        background: 'var(--accent-soft)',
                        border: '1px solid var(--accent-border)',
                        color: 'var(--accent)',
                        cursor: 'pointer',
                      }}
                    >
                      <Wand2 size={11} />
                      <span>读取上游【{textUpstreamTitle.slice(0, 8)}】</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handlePolishPrompt}
                    disabled={generating || polishing || !prompt.trim()}
                    title="调用默认 LLM 扩写润色为高细节画面描述"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '3px 8px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '11.5px',
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border)',
                      color: polishing ? 'var(--accent)' : 'var(--text)',
                      cursor: generating || polishing || !prompt.trim() ? 'not-allowed' : 'pointer',
                      opacity: generating || !prompt.trim() ? 0.55 : 1,
                    }}
                  >
                    {polishing ? <Loader2 size={11} className="spin-animate" /> : <Wand2 size={11} style={{ color: 'var(--accent)' }} />}
                    <span>{polishing ? '润色中...' : 'AI 润色'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      if (!prompt) return
                      await navigator.clipboard.writeText(prompt)
                      setCopiedPrompt(true)
                      window.setTimeout(() => setCopiedPrompt(false), 1500)
                    }}
                    disabled={!prompt}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px',
                      padding: '3px 8px',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: '11.5px',
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border)',
                      color: copiedPrompt ? 'var(--accent)' : 'var(--text-muted)',
                      cursor: prompt ? 'pointer' : 'not-allowed',
                      opacity: prompt ? 1 : 0.5,
                    }}
                  >
                    {copiedPrompt ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedPrompt ? '已复制' : '复制'}</span>
                  </button>
                </div>
              </div>

              <textarea
                className="ai-editor-textarea"
                value={prompt}
                onChange={(e) => handlePromptChange(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault()
                    handleGenerate()
                  }
                }}
                placeholder={
                  activeRefImages.length > 0
                    ? '描述如何结合参考图生成画面（可用 <image1>、<image2> 指代对应参考图）...'
                    : '输入画面描述，或连接左侧文档/对话节点后点击「读取上游」...'
                }
              />
            </div>

            {/* 4. 工作流固定到表面的常用参数 */}
            {renderPinnedParams()}
          </>
        ) : (
          /* Tab 2: 完整 ComfyUI 节点参数检查器 */
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', minHeight: 0 }}>
            {inspectLoading && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--accent)' }}>
                <Loader2 size={12} className="spin-animate" />
                <span>正在同步 ComfyUI 节点参数枚举...</span>
              </div>
            )}
            {workflowCaps.workflow ? (
              <ComfyNodeInspector
                nodes={inspectedNodes}
                overrides={paramOverrides}
                ignoredNodes={ignoredNodes}
                onToggleIgnoreNode={handleToggleIgnoreNode}
                onChangeValue={handleChangeOverride}
                onResetField={handleResetOverride}
                mapping={workflowCaps.workflow.mapping}
                maxHeight="none"
              />
            ) : (
              <div style={{ padding: '24px', textAlign: 'center', fontSize: '12.5px', color: 'var(--text-muted)' }}>
                尚未配置 ComfyUI 工作流，请先在「系统设置」中导入工作流。
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── 固定底部主操作栏 ── */}
      <div className="ai-editor-footer">
        <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
          {workflowCaps.workflow ? `当前工作流：${workflowCaps.workflow.name}` : '未匹配到工作流'}
          {' · '}Ctrl+Enter 生成
        </span>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={generating || polishing || !prompt.trim()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 16px',
            borderRadius: 'var(--radius-sm)',
            border: 'none',
            background: 'var(--accent)',
            color: 'var(--text-on-accent)',
            fontSize: '13px',
            fontWeight: 600,
            cursor: generating || polishing || !prompt.trim() ? 'not-allowed' : 'pointer',
            opacity: generating || polishing || !prompt.trim() ? 0.58 : 1,
            whiteSpace: 'nowrap',
          }}
        >
          {generating ? (
            <>
              <Loader2 size={14} className="spin-animate" />
              <span>生成中...</span>
            </>
          ) : (
            <>
              {hasImage ? <RefreshCw size={13} /> : <Sparkles size={13} />}
              <span>{hasImage ? '重新生成' : '开始生成'}</span>
            </>
          )}
        </button>
      </div>
        </div>
      </div>
    </div>
  )
}
