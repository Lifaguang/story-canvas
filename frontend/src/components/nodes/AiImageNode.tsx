import { memo, useRef, useState, useEffect } from 'react'
import { Handle, Position, NodeResizer, useReactFlow, useStore as useReactFlowStore } from 'reactflow'
import { Sparkles, Loader2, Maximize2, SlidersHorizontal, AlertCircle } from 'lucide-react'
import { useStore } from '../../store'
import { api } from '../../api'
import { collectUpstreamContext, resolveNodeImageUrls } from './ai-image/upstream'
import { parseAiNodeData, runAiImageGeneration } from '../../utils/aiImageRunner'

// 仅当跨过 1.5 倍缩放阈值时布尔值才变化，避免缩放过程中逐帧重渲染
const zoomSelector = (s: any) => s.transform[2] >= 1.5

export default memo(function AiImageNode({ id, data, selected, type }: any) {
  const inputRef = useRef<HTMLInputElement>(null)
  const autoGenTriggeredRef = useRef(false)
  const { setNodes, getEdges, getNode } = useReactFlow()
  const {
    isWindowMode,
    openPanel,
    openModal,
    renamingNodeId,
    setRenamingNodeId,
    aiGenTasks,
  } = useStore()
  const isHighZoom = useReactFlowStore(zoomSelector)

  const parsedData = parseAiNodeData(data)
  const isVideoNode = type === 'ai_video' || parsedData.media_mode === 'video'
  const mediaMode: 'image' | 'video' = isVideoNode ? 'video' : 'image'
  const defaultTitle = isVideoNode ? 'AI 视频' : 'AI 生图'
  const isVideoOutput =
    parsedData.media_type === 'video' ||
    /\.(mp4|webm|mov|mkv)(\?|$)/i.test(parsedData.url || '')

  const [thumbFailed, setThumbFailed] = useState(false)
  const [fullFailed, setFullFailed] = useState(false)
  const [title, setTitle] = useState<string>(parsedData.title || defaultTitle)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  const genTask = aiGenTasks[id]
  const generating = Boolean(genTask?.running)
  const progressText = genTask?.progress || ''
  const genError = genTask?.error || ''

  useEffect(() => {
    setThumbFailed(false)
    setFullFailed(false)
  }, [parsedData.url, parsedData.base64])

  useEffect(() => {
    if (parsedData.title) setTitle(parsedData.title)
  }, [parsedData.title])

  // 划词「一键 AI 生图」自动触发一次生成
  useEffect(() => {
    if (
      parsedData.autoGen &&
      parsedData.prompt &&
      !parsedData.url &&
      !parsedData.base64 &&
      !autoGenTriggeredRef.current
    ) {
      autoGenTriggeredRef.current = true
      const nextData = { ...parsedData, autoGen: false }
      setNodes((nds) => nds.map((n) => (n.id === id ? { ...n, data: nextData } : n)))
      api.updateNode(id, { data: JSON.stringify(nextData) }).catch(() => {})

      runAiImageGeneration({
        nodeId: id,
        prompt: String(parsedData.prompt),
        workflowId: parsedData.workflow_id || 'auto',
        mediaMode,
        paramOverrides: parsedData.param_overrides || {},
        ignoredNodes: Array.isArray(parsedData.ignored_nodes) ? parsedData.ignored_nodes : [],
        seedLocked: Boolean(parsedData.seed_locked),
        lastSeed: typeof parsedData.seed_used === 'number' ? parsedData.seed_used : null,
        aspectRatio: parsedData.aspectRatio,
        getEdges,
        getNode,
        setNodes,
      })
    }
  }, [parsedData.autoGen, parsedData.prompt, parsedData.url, parsedData.base64, id, mediaMode, getEdges, getNode, setNodes])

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

  const openEditor = () => {
    const panelType = isVideoNode ? 'ai_video' : 'ai_image'
    if (isWindowMode) {
      openModal(panelType, id, title)
    } else {
      openPanel(panelType, id, title)
    }
  }

  const handleRenameConfirm = async () => {
    const finalTitle = renameValue.trim() || defaultTitle
    setTitle(finalTitle)
    setRenameOpen(false)
    const nextData = { ...parsedData, title: finalTitle }
    setNodes((nds) => nds.map((n) => (n.id === id ? { ...n, data: nextData } : n)))
    await api
      .updateNode(id, { title: finalTitle, data: JSON.stringify(nextData) })
      .catch((err: any) => console.error('[AiImageNode] 保存标题失败:', err))
  }

  const handleRenameCancel = () => {
    setRenameOpen(false)
    setRenameValue(title)
  }

  const handleResizeEnd = async (_event: any, params: { width: number; height: number }) => {
    await api
      .updateNode(id, { width: params.width, height: params.height })
      .catch((err: any) => console.error('[AiImageNode] 保存尺寸失败:', err))
  }

  const { fullUrl, thumbUrl } = resolveNodeImageUrls(parsedData.url || '', parsedData.base64 || '')
  const activeSrc = thumbFailed || (selected && isHighZoom) ? fullUrl : thumbUrl
  const imgSrc = fullFailed ? parsedData.base64 || '' : activeSrc
  const hasMedia = Boolean(parsedData.url || parsedData.base64)

  const upstreamCtx = collectUpstreamContext(id, getEdges, getNode)
  const promptPreview = typeof parsedData.prompt === 'string' ? parsedData.prompt.trim() : ''

  const renameOverlay = renameOpen && (
    <div
      className="nodrag nopan"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--modal-backdrop)',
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
          boxShadow: 'var(--shadow-md)',
        }}
      >
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>重命名 AI 生图节点</span>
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
  )

  return (
    <>
      {hasMedia && (
        <NodeResizer
          isVisible={selected}
          minWidth={140}
          minHeight={100}
          keepAspectRatio={true}
          onResizeEnd={handleResizeEnd}
          lineStyle={{ border: '1.5px solid var(--accent)' }}
          handleStyle={{
            width: 8,
            height: 8,
            borderRadius: 2,
            background: 'var(--surface)',
            border: '1.5px solid var(--accent)',
          }}
        />
      )}

      {hasMedia ? (
        /* ===== 已出图/出视频态：平时纯净展示，鼠标移入时才浮现顶部极简标题与操作 ===== */
        <div
          className="ai-img-card-wrap"
          onDoubleClick={(e) => {
            e.stopPropagation()
            openEditor()
          }}
          style={{
            outline: selected ? '2px solid var(--accent)' : 'none',
            border: selected ? 'none' : '1px solid var(--border)',
            boxShadow: 'var(--shadow-sm)',
          }}
        >
          <Handle type="target" position={Position.Left} />
          <Handle type="source" position={Position.Right} />

          {/* 悬停浮现的极简标题条 + 两个操作按钮（离开即完全隐藏） */}
          {!generating && (
            <div className="ai-img-card-hover-bar nodrag nopan">
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 500,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  flex: 1,
                  minWidth: 0,
                  textShadow: '0 1px 3px rgba(0,0,0,0.65)',
                }}
                title={title}
              >
                {title}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                <button
                  type="button"
                  className="ai-img-hover-btn"
                  title={isVideoOutput ? '放大预览视频' : '放大查看原图'}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (fullUrl) {
                      window.dispatchEvent(new CustomEvent('open-image-preview', { detail: { src: fullUrl } }))
                    }
                  }}
                >
                  <Maximize2 size={12} />
                </button>
                <button
                  type="button"
                  className="ai-img-hover-btn"
                  title={isVideoNode ? '打开生视频编辑面板' : '打开生图编辑面板'}
                  onClick={(e) => {
                    e.stopPropagation()
                    openEditor()
                  }}
                >
                  <SlidersHorizontal size={12} />
                </button>
              </div>
            </div>
          )}

          {/* 媒体主体 */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              overflow: 'hidden',
              borderRadius: '6px',
              contain: 'paint layout',
              background: isVideoOutput ? '#000' : 'var(--surface-2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {isVideoOutput ? (
              <video
                src={fullUrl}
                className="nodrag"
                controls
                controlsList="nofullscreen"
                muted
                loop
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const vEl = e.currentTarget
                  if (vEl.videoWidth && vEl.videoHeight) {
                    const naturalRatio = vEl.videoWidth / vEl.videoHeight
                    setNodes((nds) => {
                      const cur = nds.find((n) => n.id === id)
                      if (!cur) return nds
                      const curW = cur.style?.width ? Number(cur.style.width) : cur.width || 320
                      const curH = cur.style?.height ? Number(cur.style.height) : cur.height || 240
                      const curRatio = curW / curH
                      if (Math.abs(curRatio - naturalRatio) > 0.03) {
                        const adaptiveH = Math.round(curW / naturalRatio)
                        api.updateNode(id, { width: curW, height: adaptiveH }).catch(() => {})
                        return nds.map((n) =>
                          n.id === id ? { ...n, style: { ...n.style, width: curW, height: adaptiveH } } : n,
                        )
                      }
                      return nds
                    })
                  }
                }}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                }}
              />
            ) : (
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
                onLoad={(e) => {
                  const imgEl = e.currentTarget
                  if (imgEl.naturalWidth && imgEl.naturalHeight) {
                    const naturalRatio = imgEl.naturalWidth / imgEl.naturalHeight
                    setNodes((nds) => {
                      const cur = nds.find((n) => n.id === id)
                      if (!cur) return nds
                      const curW = cur.style?.width ? Number(cur.style.width) : cur.width || 320
                      const curH = cur.style?.height ? Number(cur.style.height) : cur.height || 240
                      const curRatio = curW / curH
                      if (Math.abs(curRatio - naturalRatio) > 0.03) {
                        const adaptiveH = Math.round(curW / naturalRatio)
                        api.updateNode(id, { width: curW, height: adaptiveH }).catch(() => {})
                        return nds.map((n) =>
                          n.id === id ? { ...n, style: { ...n.style, width: curW, height: adaptiveH } } : n,
                        )
                      }
                      return nds
                    })
                  }
                }}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  pointerEvents: 'none',
                  userSelect: 'none',
                }}
              />
            )}
          </div>

          {/* 后台重新生成中遮罩 */}
          {generating && (
            <div className="ai-img-progress-scrim">
              <Loader2 size={22} className="spin-animate" style={{ color: 'var(--accent)' }} />
              <span style={{ fontSize: '12px', fontWeight: 500 }}>
                {progressText || (isVideoNode ? 'ComfyUI 生视频中...' : 'ComfyUI 生图中...')}
              </span>
            </div>
          )}

          {renameOverlay}
        </div>
      ) : (
        /* ===== 空白态：与文档/对话卡片风格统一的极简轻卡片，双击打开编辑面板 ===== */
        <div
          className={`node-box node-ai-image ${selected ? 'selected' : ''}`}
          onDoubleClick={(e) => {
            e.stopPropagation()
            openEditor()
          }}
          style={{ position: 'relative' }}
        >
          <Handle type="target" position={Position.Left} />

          <div className="node-header">
            <span className="node-icon-badge ai-img">
              <Sparkles size={12} />
            </span>
            <span className="node-title">{title}</span>
            <span className="node-type-pill ai-img">{isVideoNode ? 'AI 视频' : 'AI 生图'}</span>
          </div>

          {promptPreview ? (
            <div className="node-preview">{promptPreview}</div>
          ) : (
            <div className="node-preview empty">
              {isVideoNode ? '双击打开生视频面板…' : '双击打开生图面板…'}
            </div>
          )}

          {(upstreamCtx.refImages.length > 0 ||
            upstreamCtx.refVideos.length > 0 ||
            upstreamCtx.refAudio.length > 0 ||
            upstreamCtx.textUpstreamNodeId ||
            genError) && (
            <div className="node-card-tags">
              {upstreamCtx.refImages.length > 0 && (
                <span className="node-card-tag">参考图 ×{upstreamCtx.refImages.length}</span>
              )}
              {upstreamCtx.refVideos.length > 0 && (
                <span className="node-card-tag">参考视频 ×{upstreamCtx.refVideos.length}</span>
              )}
              {upstreamCtx.refAudio.length > 0 && (
                <span className="node-card-tag">参考音频 ×{upstreamCtx.refAudio.length}</span>
              )}
              {upstreamCtx.textUpstreamNodeId && (
                <span className="node-card-tag">上游文本</span>
              )}
              {genError && (
                <span
                  className="node-card-tag"
                  style={{
                    background: 'var(--danger-bg)',
                    color: 'var(--danger-text)',
                    borderColor: 'var(--danger-border)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                  }}
                  title={genError}
                >
                  <AlertCircle size={10} />
                  生成失败
                </span>
              )}
            </div>
          )}

          {generating && (
            <div className="ai-img-progress-scrim">
              <Loader2 size={20} className="spin-animate" style={{ color: 'var(--accent)' }} />
              <span style={{ fontSize: '11.5px', fontWeight: 500 }}>
                {progressText || (isVideoNode ? 'ComfyUI 生视频中...' : 'ComfyUI 生图中...')}
              </span>
            </div>
          )}

          {renameOverlay}
          <Handle type="source" position={Position.Right} />
        </div>
      )}
    </>
  )
})
