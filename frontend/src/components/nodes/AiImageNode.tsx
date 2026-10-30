import { memo, useRef, useState, useEffect } from 'react'
import { Handle, Position, NodeResizer, useReactFlow, useStore as useReactFlowStore } from 'reactflow'
import { Sparkles, Wand2, Loader2, RefreshCw, X, Copy, Check, Pencil, Palette, Layers, Plus, Image as ImageIcon } from 'lucide-react'
import { useStore } from '../../store'
import { api, imageGenApi } from '../../api'
import { getStoredRatio, setStoredRatio } from '../../utils/imageGen'

export interface RefImage {
  nodeId: string
  title: string
  src: string
  thumbSrc?: string
  index: number
}

// 仅当跨过 1.5 倍缩放阈值时布尔值才变化，避免缩放过程中逐帧重渲染
const zoomSelector = (s: any) => s.transform[2] >= 1.5

export default memo(function AiImageNode({ id, data, selected }: any) {
  const inputRef = useRef<HTMLInputElement>(null)
  const { setNodes, getEdges, getNode } = useReactFlow()
  const { renamingNodeId, setRenamingNodeId } = useStore()
  const isHighZoom = useReactFlowStore(zoomSelector)

  const parsedData = typeof data === 'string' ? JSON.parse(data || '{}') : (data || {})
  const [base64, setBase64] = useState<string>(parsedData.base64 || '')
  
  // 状态化降级容灾：缩略图失败平滑切全量原图，全量失败切 base64
  const [thumbFailed, setThumbFailed] = useState(false)
  const [fullFailed, setFullFailed] = useState(false)

  useEffect(() => {
    setThumbFailed(false)
    setFullFailed(false)
  }, [parsedData.url, parsedData.base64])

  const rawUrl = parsedData.url || ''
  const fullUrl = rawUrl
    ? (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('data:')
        ? rawUrl
        : `http://127.0.0.1:8088${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`)
    : (parsedData.base64 || base64)

  const thumbUrl = rawUrl
    ? (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
        ? (rawUrl.includes('?') ? `${rawUrl}&type=thumb` : `${rawUrl}?type=thumb`)
        : `http://127.0.0.1:8088${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}?type=thumb`)
    : fullUrl

  const activeSrc = (thumbFailed || (selected && isHighZoom)) ? fullUrl : thumbUrl
  const imgSrc = fullFailed ? (parsedData.base64 || base64) : activeSrc

  const [title, setTitle] = useState<string>(data.title || 'AI 配图')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  // AI 生图状态
  const [prompt, setPrompt] = useState<string>(parsedData.prompt || '')
  const [aspectRatio, setAspectRatio] = useState<string>(parsedData.aspect_ratio || getStoredRatio())
  const [generating, setGenerating] = useState<boolean>(Boolean(parsedData.autoGen && !parsedData.base64 && !parsedData.url))
  const [genError, setGenError] = useState('')
  const [refImages, setRefImages] = useState<RefImage[]>([])
  const [excludedRefIds, setExcludedRefIds] = useState<Set<string>>(new Set())
  const [hasTextUpstream, setHasTextUpstream] = useState(false)
  const [textUpstreamTitle, setTextUpstreamTitle] = useState('')
  const [textUpstreamNodeId, setTextUpstreamNodeId] = useState('')
  const [showPromptPanel, setShowPromptPanel] = useState(false)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const autoGenTriggeredRef = useRef(false)

  // 实时检测上游连接（同时捕获上游图片节点与上游文本节点）
  useEffect(() => {
    const inEdges = getEdges().filter((e) => e.target === id)
    const images: RefImage[] = []
    let textFoundTitle = ''
    let textFoundId = ''

    for (const edge of inEdges) {
      const upNode = getNode(edge.source)
      if (!upNode) continue

      const upData = typeof upNode.data === 'string' ? JSON.parse(upNode.data || '{}') : (upNode.data || {})
      const upTitle = upData.title || upNode.data?.title || '上游节点'

      // 图片来源：普通图片节点 (image) 或已出图的 AI 图片节点 (ai_image)
      if (upNode.type === 'image' || upNode.type === 'ai_image') {
        const rawUpUrl = (upData.url || '').trim()
        const cleanUpUrl = rawUpUrl.replace(/[?&]type=thumb\b/g, '').replace(/\?$/, '')
        const upSrc = cleanUpUrl
          ? (cleanUpUrl.startsWith('http://') || cleanUpUrl.startsWith('https://') || cleanUpUrl.startsWith('data:')
              ? cleanUpUrl
              : `http://127.0.0.1:8088${cleanUpUrl.startsWith('/') ? '' : '/'}${cleanUpUrl}`)
          : upData.base64
        const upThumb = cleanUpUrl
          ? (cleanUpUrl.startsWith('http://') || cleanUpUrl.startsWith('https://')
              ? (cleanUpUrl.includes('?') ? `${cleanUpUrl}&type=thumb` : `${cleanUpUrl}?type=thumb`)
              : `http://127.0.0.1:8088${cleanUpUrl.startsWith('/') ? '' : '/'}${cleanUpUrl}?type=thumb`)
          : upSrc
        if (upSrc) {
          images.push({
            nodeId: upNode.id,
            title: upTitle,
            src: upSrc,
            thumbSrc: upThumb || upSrc,
            index: images.length + 1,
          })
        }
      } else if (upNode.type === 'document' || upNode.type === 'chat') {
        if (!textFoundId) {
          textFoundId = upNode.id
          textFoundTitle = upTitle
        }
      }
    }

    setRefImages(images)
    if (textFoundId) {
      setHasTextUpstream(true)
      setTextUpstreamTitle(textFoundTitle)
      setTextUpstreamNodeId(textFoundId)
    } else {
      setHasTextUpstream(false)
      setTextUpstreamTitle('')
      setTextUpstreamNodeId('')
    }
  }, [id, getEdges, getNode, selected])

  const activeRefImages = refImages.filter((img) => !excludedRefIds.has(img.nodeId))

  const toggleExcludeRef = (nodeId: string) => {
    setExcludedRefIds((prev) => {
      const next = new Set(prev)
      if (next.has(nodeId)) next.delete(nodeId)
      else next.add(nodeId)
      return next
    })
  }

  // 同步属性
  useEffect(() => {
    if (parsedData.prompt && !prompt) setPrompt(parsedData.prompt)
    if (parsedData.aspect_ratio && !aspectRatio) setAspectRatio(parsedData.aspect_ratio)
  }, [parsedData.prompt, parsedData.aspect_ratio])

  // 划选创建时自动触发一次生图
  useEffect(() => {
    if (parsedData.autoGen && parsedData.prompt && !base64 && !autoGenTriggeredRef.current) {
      autoGenTriggeredRef.current = true
      setPrompt(parsedData.prompt)
      // 立即在前端和后端抹除 autoGen 标记，避免任何后续刷新重复派发生图
      setNodes((nds) =>
        nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, autoGen: false } } : n))
      )
      api.updateNode(id, {
        data: JSON.stringify({ ...parsedData, autoGen: false }),
      }).catch(() => {})
      doGenerate(parsedData.prompt, parsedData.aspect_ratio || '1:1')
    }
  }, [])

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
      nds.map((n) => n.id === id ? { ...n, data: { ...n.data, title: finalTitle } } : n)
    )
    await api.updateNode(id, { title: finalTitle }).catch((err: any) =>
      console.error('[AiImageNode] 保存标题失败:', err)
    )
  }

  const handleRenameCancel = () => {
    setRenameOpen(false)
    setRenameValue(title)
  }

  const onResizeEnd = async (_: any, params: { width: number; height: number }) => {
    await api.updateNode(id, { width: params.width, height: params.height })
      .catch((err: any) => console.error('[AiImageNode] 保存尺寸失败:', err))
  }

  // 读取上游文本节点文字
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

  // 执行 AI 生图 / 图片编辑 / 多图融合
  const doGenerate = async (customPrompt?: string, customRatio?: string) => {
    if (generating) return
    const targetPrompt = (customPrompt ?? prompt).trim()
    const targetRatio = customRatio ?? aspectRatio
    if (!targetPrompt) {
      setGenError('请输入描述词')
      return
    }

    setPrompt(targetPrompt)
    setAspectRatio(targetRatio)
    if (targetRatio !== 'original') setStoredRatio(targetRatio)
    setGenerating(true)
    setGenError('')

    const refBase64s = activeRefImages.map((r) => r.src).filter(Boolean)

    try {
      const res = await imageGenApi.generate({
        prompt: targetPrompt,
        aspect_ratio: targetRatio,
        images: refBase64s,
      })

      if (res && res.image) {
        const b64 = res.image
        await new Promise<void>((resolve) => {
          const img = new Image()
          img.onload = async () => {
            try {
              const ratio = img.naturalWidth / img.naturalHeight
              const currentWidth = 320
              const adaptiveHeight = Math.round(currentWidth / ratio)
              const prefix = refBase64s.length > 1 ? '融合：' : refBase64s.length === 1 ? '编辑：' : ''
              const newTitle = prefix + targetPrompt.slice(0, 10) + (targetPrompt.length > 10 ? '...' : '')
              const nextData = {
                ...parsedData,
                base64: b64,
                prompt: targetPrompt,
                aspect_ratio: targetRatio,
                autoGen: false,
                ref_count: refBase64s.length,
              }
              setNodes((nds) =>
                nds.map((n) =>
                  n.id === id
                    ? {
                        ...n,
                        data: nextData,
                        title: newTitle,
                        style: { ...n.style, width: currentWidth, height: adaptiveHeight },
                      }
                    : n
                )
              )
              setBase64(b64)
              setTitle(newTitle)
              setShowPromptPanel(false)
              await api.updateNode(id, {
                title: newTitle,
                width: currentWidth,
                height: adaptiveHeight,
                data: JSON.stringify(nextData),
              }).catch((err: any) => console.error('[AiImageNode] 保存失败:', err))
            } finally {
              resolve()
            }
          }
          img.onerror = () => {
            setGenError('图片加载失败')
            resolve()
          }
          img.src = b64
        })
      }
    } catch (err: any) {
      console.error('[AiImageNode] 生图/编辑失败:', err)
      setGenError(err.message || '生图/图片编辑失败，请确认 Qwen-Image 服务 (端口 8099) 已启动')
    } finally {
      setGenerating(false)
    }
  }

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
          <Handle
            type="target"
            position={Position.Left}
            style={{
              left: '-8px',
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 50,
            }}
          />
          <Handle
            type="source"
            position={Position.Right}
            style={{
              right: '-8px',
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 50,
            }}
          />

          <div style={{
            position: 'absolute',
            top: 0, left: 0, width: '100%', height: '100%',
            overflow: 'hidden',
            borderRadius: '6px',
            contain: 'paint layout',
          }}>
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

          {/* 重新生图中的加载状态浮层 */}
          {generating && (
            <div
              className="nodrag nopan"
              style={{
                position: 'absolute',
                top: 0, left: 0, width: '100%', height: '100%',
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
              <span style={{ fontSize: '12px', fontWeight: 500 }}>AI 重新生成中 (约8~9秒)...</span>
              {prompt && (
                <span style={{ fontSize: '10px', color: 'rgba(255,255,255,0.7)', maxWidth: '90%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {prompt}
                </span>
              )}
            </div>
          )}

          {/* 底部常驻提示词胶囊条 */}
          {prompt && !showPromptPanel && !generating && (
            <div
              className="nodrag nopan"
              onClick={(e) => { e.stopPropagation(); setShowPromptPanel(true); }}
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
              onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(15, 17, 23, 0.95)' }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(15, 17, 23, 0.8)' }}
            >
              {parsedData.ref_count > 1 ? (
                <Layers size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              ) : parsedData.ref_count === 1 ? (
                <Palette size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              ) : (
                <Sparkles size={11} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              )}
              <span style={{
                flex: 1,
                fontSize: '11px',
                color: '#f0f0f0',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                lineHeight: 1.3,
              }}>
                {prompt}
              </span>
              <span style={{
                fontSize: '9.5px',
                padding: '1px 5px',
                background: parsedData.ref_count > 0 ? 'var(--accent)' : 'var(--surface-3)',
                color: parsedData.ref_count > 0 ? 'var(--text-on-accent)' : 'var(--text)',
                borderRadius: '3px',
                fontWeight: 600,
                flexShrink: 0,
              }}>
                {parsedData.ref_count > 1 ? '多图融合' : parsedData.ref_count === 1 ? '图编辑' : '提示词'}
              </span>
            </div>
          )}

          {/* 全功能提示词抽屉 / 覆盖面板 */}
          {showPromptPanel && (
            <div
              className="nodrag nopan nowheel"
              style={{
                position: 'absolute',
                top: 0, left: 0, width: '100%', height: '100%',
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
              {/* 顶栏：标题 + 快捷复制 + 关闭 */}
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
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      padding: '2px',
                      display: 'flex',
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {/* 参考图快捷横条 */}
              {refImages.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', padding: '2px 0' }}>
                  {refImages.map((refImg, i) => {
                    const isExcluded = excludedRefIds.has(refImg.nodeId)
                    return (
                      <div
                        key={refImg.nodeId}
                        style={{
                          display: 'flex', alignItems: 'center', gap: '4px',
                          background: isExcluded ? 'var(--surface-2)' : 'rgba(200, 155, 94, 0.12)',
                          border: isExcluded ? '1px dashed var(--border)' : '1px solid var(--accent)',
                          borderRadius: '4px', padding: '1px 5px 1px 2px',
                          opacity: isExcluded ? 0.5 : 1, flexShrink: 0,
                        }}
                      >
                        <img
                          src={refImg.thumbSrc || refImg.src}
                          alt={refImg.title}
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          style={{ width: '22px', height: '22px', borderRadius: '2px', objectFit: 'cover' }}
                        />
                        <span style={{ fontSize: '9px', fontWeight: 600, color: 'var(--accent)', fontFamily: 'DM Mono' }}>图{i + 1}</span>
                        <button
                          onClick={() => toggleExcludeRef(refImg.nodeId)}
                          style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0, display: 'flex' }}
                        >
                          {isExcluded ? <Plus size={9} /> : <X size={9} />}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* 上游连线快捷读取条 */}
              {hasTextUpstream && (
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

              {/* 描述词编辑框 */}
              <textarea
                className="nowheel nodrag nopan"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onWheel={(e) => e.stopPropagation()}
                placeholder={
                  activeRefImages.length > 1
                    ? '输入多图融合指令（如：将图1的角色放到图2的场景中）...'
                    : activeRefImages.length === 1
                    ? '输入图片编辑指令（如：把背景换成雪山 / 改为水彩插画风）...'
                    : '输入或修改画面描述词...'
                }
                disabled={generating}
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

              {/* 比例与重新生成按钮栏 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'space-between' }}>
                <select
                  value={aspectRatio}
                  onChange={(e) => {
                    setAspectRatio(e.target.value)
                    if (e.target.value !== 'original') setStoredRatio(e.target.value)
                  }}
                  disabled={generating}
                  style={{
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    color: 'var(--text)',
                    borderRadius: '4px',
                    fontSize: '10.5px',
                    padding: '3px 4px',
                    outline: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {activeRefImages.length > 0 && (
                    <option value="original">保持参考图比例</option>
                  )}
                  <option value="1:1">1:1 正方 (1024×1024)</option>
                  <option value="16:9">16:9 横版 (1344×768)</option>
                  <option value="9:16">9:16 竖版 (768×1344)</option>
                  <option value="4:3">4:3 风景 (1152×896)</option>
                  <option value="3:4">3:4 肖像 (896×1152)</option>
                  <option value="3:2">3:2 相机 (1248×832)</option>
                  <option value="2:3">2:3 立绘 (832×1248)</option>
                </select>

                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    onClick={() => setShowPromptPanel(false)}
                    style={{
                      background: 'transparent',
                      border: '1px solid var(--border)',
                      borderRadius: '4px',
                      color: 'var(--text-muted)',
                      padding: '3px 8px',
                      fontSize: '10.5px',
                      cursor: 'pointer',
                    }}
                  >
                    返回图片
                  </button>
                  <button
                    onClick={async () => {
                      await doGenerate(prompt, aspectRatio)
                    }}
                    disabled={generating || !prompt.trim()}
                    style={{
                      background: 'var(--accent)',
                      border: 'none',
                      borderRadius: '4px',
                      color: 'var(--text-on-accent)',
                      padding: '3px 10px',
                      fontSize: '10.5px',
                      fontWeight: 600,
                      cursor: generating || !prompt.trim() ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <RefreshCw size={10} />
                    <span>{activeRefImages.length > 1 ? '多图融合' : activeRefImages.length === 1 ? '重新编辑' : '重新生成'}</span>
                  </button>
                </div>
              </div>

              {genError && (
                <div style={{ fontSize: '10px', color: 'var(--danger, #e06c75)', lineHeight: '1.2' }}>
                  {genError}
                </div>
              )}
            </div>
          )}

          {/* 重命名弹窗 */}
          {renameOpen && (
            <div
              className="nodrag nopan"
              style={{
                position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: 'rgba(0,0,0,0.5)', zIndex: 30, borderRadius: '6px',
              }}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                borderRadius: '8px',
                padding: '14px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                minWidth: '180px',
                boxShadow: '0 4px 20px var(--shadow)',
              }}>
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
                      padding: '4px 12px', cursor: 'pointer', fontSize: '12px',
                      background: 'transparent', border: '1px solid var(--border)',
                      borderRadius: '4px', color: 'var(--text-muted)'
                    }}
                  >取消</button>
                  <button
                    onClick={handleRenameConfirm}
                    style={{
                      padding: '4px 12px', cursor: 'pointer', fontSize: '12px',
                      background: 'var(--accent)', border: 'none',
                      borderRadius: '4px', color: 'var(--text-on-accent)'
                    }}
                  >确认</button>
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
          <Handle
            type="target"
            position={Position.Left}
            style={{
              left: '-8px',
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 50,
            }}
          />
          <div className="node-header" style={{ cursor: 'default', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
              <Sparkles size={14} className="spin-animate" style={{ color: 'var(--accent)' }} />
              <span className="node-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {title}
              </span>
            </div>
            <span style={{ fontSize: '9.5px', padding: '1px 6px', borderRadius: '9999px', background: 'var(--accent-glow, rgba(200, 155, 94, 0.15))', border: '1px solid var(--accent)', color: 'var(--accent)', fontWeight: 600 }}>
              {aspectRatio}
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
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Loader2 size={28} className="spin-animate" style={{ color: 'var(--accent)' }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text)' }}>
                AI 正在绘制配图...
              </span>
              <span style={{ fontSize: '10.5px', color: 'var(--text-muted)', maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', lineHeight: '1.4' }}>
                {prompt}
              </span>
            </div>
            <span style={{ fontSize: '9.5px', color: 'var(--accent)', opacity: 0.85 }}>
              原生全精度极速绘制中 (约 6 秒)
            </span>
          </div>

          <Handle
            type="source"
            position={Position.Right}
            style={{
              right: '-8px',
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 50,
            }}
          />
        </div>
      ) : (
        /* ===== 未生图：纯粹的 AI 生图配置工作台 ===== */
        <div
          className={`node-box node-chat ${selected ? 'selected' : ''}`}
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'visible',
            boxSizing: 'border-box',
            minWidth: '240px',
            minHeight: '160px',
            position: 'relative',
          }}
        >
          <Handle
            type="target"
            position={Position.Left}
            style={{
              left: '-8px',
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 50,
            }}
          />

          {/* 卡片顶栏 */}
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

          {/* AI 生图交互面板 */}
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
            {/* 🎨 参考图列表栏（图生图 / 图像编辑 / 多图融合模式） */}
            {refImages.length > 0 && (
              <div
                style={{
                  background: 'var(--surface-2)',
                  border: '1px solid rgba(200, 155, 94, 0.35)',
                  borderRadius: '6px',
                  padding: '6px 8px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '5px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Palette size={11} style={{ color: 'var(--accent)' }} />
                    <span style={{ fontSize: '10.5px', fontWeight: 600, color: 'var(--accent)' }}>
                      {activeRefImages.length > 1 ? `已连接 ${activeRefImages.length} 张参考图 (多图融合)` : `已连接 1 张参考图 (图片编辑)`}
                    </span>
                  </div>
                  <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
                    提示词中可用"图1"、"图2"指代
                  </span>
                </div>

                {/* 缩略图横排 */}
                <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' }}>
                  {refImages.map((refImg, i) => {
                    const isExcluded = excludedRefIds.has(refImg.nodeId)
                    return (
                      <div
                        key={refImg.nodeId}
                        style={{
                          position: 'relative',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '5px',
                          background: isExcluded ? 'var(--surface-3)' : 'rgba(0,0,0,0.25)',
                          border: isExcluded ? '1px dashed var(--border)' : '1px solid var(--accent)',
                          borderRadius: '4px',
                          padding: '2px 6px 2px 3px',
                          opacity: isExcluded ? 0.45 : 1,
                          transition: 'all 0.15s ease',
                          flexShrink: 0,
                        }}
                      >
                        <img
                          src={refImg.thumbSrc || refImg.src}
                          alt={refImg.title}
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          style={{
                            width: '28px',
                            height: '28px',
                            borderRadius: '3px',
                            objectFit: 'cover',
                          }}
                        />
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                          <span
                            style={{
                              fontSize: '9.5px',
                              fontWeight: 700,
                              color: isExcluded ? 'var(--text-muted)' : 'var(--accent)',
                              fontFamily: 'DM Mono, monospace',
                            }}
                          >
                            图{i + 1}
                          </span>
                          <span
                            style={{
                              fontSize: '9px',
                              color: 'var(--text-muted)',
                              maxWidth: '65px',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={refImg.title}
                          >
                            {refImg.title}
                          </span>
                        </div>

                        {/* 启用/禁用切换按钮 */}
                        <button
                          onClick={() => toggleExcludeRef(refImg.nodeId)}
                          title={isExcluded ? '点击启用该参考图' : '点击暂时排除该参考图'}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: isExcluded ? 'var(--text-muted)' : 'var(--accent)',
                            cursor: 'pointer',
                            padding: '2px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginLeft: '2px',
                          }}
                        >
                          {isExcluded ? <Plus size={10} /> : <X size={10} />}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* 上游文本连线快捷读取条 */}
            {hasTextUpstream && (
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

            {/* 描述词输入框 */}
            <textarea
              className="nowheel nodrag nopan"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onWheel={(e) => e.stopPropagation()}
              placeholder={
                activeRefImages.length > 1
                  ? '输入多图融合指令（如：将图1的角色放到图2的场景中 / 融合图1与图2的风格）...'
                  : activeRefImages.length === 1
                  ? '输入图片编辑指令（如：把背景换成雪山 / 改为水墨插画风 / 添加一顶帽子）...'
                  : '输入画面描述词（如：水墨仙侠少年，持剑立于云海之巅）...'
              }
              rows={3}
              disabled={generating}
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

            {/* 比例与生成按钮栏 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'space-between' }}>
              <select
                value={aspectRatio}
                onChange={(e) => {
                  setAspectRatio(e.target.value)
                  if (e.target.value !== 'original') setStoredRatio(e.target.value)
                }}
                disabled={generating}
                style={{
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  color: 'var(--text)',
                  borderRadius: '4px',
                  fontSize: '11px',
                  padding: '3px 4px',
                  outline: 'none',
                  cursor: 'pointer',
                }}
              >
                {activeRefImages.length > 0 && (
                  <option value="original">保持参考图比例</option>
                )}
                <option value="1:1">1:1 正方 (1024×1024)</option>
                <option value="16:9">16:9 横版 (1344×768)</option>
                <option value="9:16">9:16 竖版 (768×1344)</option>
                <option value="4:3">4:3 风景 (1152×896)</option>
                <option value="3:4">3:4 肖像 (896×1152)</option>
                <option value="3:2">3:2 相机 (1248×832)</option>
                <option value="2:3">2:3 立绘 (832×1248)</option>
              </select>

              <button
                onClick={() => doGenerate()}
                disabled={generating || !prompt.trim()}
                style={{
                  background: 'var(--accent)',
                  border: 'none',
                  borderRadius: '4px',
                  color: 'var(--text-on-accent)',
                  padding: '4px 14px',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: generating || !prompt.trim() ? 'not-allowed' : 'pointer',
                  opacity: generating || !prompt.trim() ? 0.6 : 1,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                {generating ? (
                  <>
                    <Loader2 size={12} className="spin-animate" />
                    <span>{activeRefImages.length > 0 ? '正在编辑中...' : '生图中...'}</span>
                  </>
                ) : (
                  <>
                    {activeRefImages.length > 1 ? (
                      <Layers size={12} />
                    ) : activeRefImages.length === 1 ? (
                      <Palette size={12} />
                    ) : (
                      <Sparkles size={12} />
                    )}
                    <span>
                      {activeRefImages.length > 1
                        ? '多图融合生成'
                        : activeRefImages.length === 1
                        ? '编辑生成'
                        : '生成图片'}
                    </span>
                  </>
                )}
              </button>
            </div>

            {genError && (
              <div style={{ fontSize: '10px', color: 'var(--danger, #e06c75)', lineHeight: '1.3', marginTop: '2px' }}>
                {genError}
              </div>
            )}
          </div>

          <Handle
            type="source"
            position={Position.Right}
            style={{
              right: '-8px',
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 50,
            }}
          />
        </div>
      )}
    </>
  )
})
