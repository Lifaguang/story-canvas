import { memo, useRef, useState, useEffect } from 'react'
import { Handle, Position, NodeResizer, useReactFlow, useStore as useReactFlowStore } from 'reactflow'
import { ImageIcon, Upload, Pencil } from 'lucide-react'
import { useStore } from '../../store'
import { api } from '../../api'

// 仅当跨过 1.5 倍缩放阈值时布尔值才变化，避免缩放过程中逐帧重渲染
const zoomSelector = (s: any) => s.transform[2] >= 1.5

export default memo(function ImageNode({ id, data, selected }: any) {
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const { setNodes } = useReactFlow()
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

  // 双轨 LOD：平时平移与全景概览加载 512px 缩略图；选中且放大到 1.5x 以上或缩略图异常时加载全尺寸原图
  const activeSrc = (thumbFailed || (selected && isHighZoom)) ? fullUrl : thumbUrl
  const imgSrc = fullFailed ? (parsedData.base64 || base64) : activeSrc

  const [title, setTitle] = useState<string>(data.title || '新图片')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  useEffect(() => {
    if (data.title) setTitle(data.title)
  }, [data.title])

  useEffect(() => {
    if (parsedData.base64 && parsedData.base64 !== base64) {
      setBase64(parsedData.base64)
    }
  }, [parsedData.base64])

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
      console.error('[ImageNode] 保存标题失败:', err)
    )
  }

  const handleRenameCancel = () => {
    setRenameOpen(false)
    setRenameValue(title)
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const autoTitle = file.name.replace(/\.[^/.]+$/, '')

    // 1. 获取图片真实自然尺寸
    let naturalWidth = 320
    let naturalHeight = 240
    try {
      const img = new Image()
      const objUrl = URL.createObjectURL(file)
      await new Promise((resolve) => {
        img.onload = resolve
        img.onerror = resolve
        img.src = objUrl
      })
      URL.revokeObjectURL(objUrl)
      if (img.naturalWidth && img.naturalHeight) {
        naturalWidth = img.naturalWidth
        naturalHeight = img.naturalHeight
      }
    } catch {}

    const ratio = naturalWidth / naturalHeight
    const currentWidth = 320
    const adaptiveHeight = Math.round(currentWidth / ratio)

    // 2. 优先通过后端文件流上传（资产落地存盘 + 512px 缩略图同步落盘）
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('id', id)
      formData.append('title', autoTitle)
      formData.append('width', currentWidth.toString())
      formData.append('height', adaptiveHeight.toString())
      formData.append('type', 'image')

      const updatedNode = await api.uploadAndCreateNode(formData)
      if (updatedNode) {
        const parsed = typeof updatedNode.data === 'string' ? JSON.parse(updatedNode.data || '{}') : (updatedNode.data || {})
        setNodes((nds) =>
          nds.map((n) =>
            n.id === id
              ? {
                  ...n,
                  data: { ...n.data, ...parsed, title: autoTitle },
                  title: autoTitle,
                  style: { ...n.style, width: currentWidth, height: adaptiveHeight },
                }
              : n
          )
        )
        setTitle(autoTitle)
        e.target.value = ''
        return
      }
    } catch (err) {
      console.warn('[ImageNode] 后端上传失败，回退到 Base64 存储:', err)
    }

    // 3. Fallback: 本地 Base64 存储
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const b64 = ev.target?.result as string
      setNodes((nds) =>
        nds.map((n) =>
          n.id === id
            ? {
                ...n,
                data: { ...n.data, base64: b64, url: '' },
                title: autoTitle,
                style: { ...n.style, width: currentWidth, height: adaptiveHeight },
              }
            : n
        )
      )
      setBase64(b64)
      setTitle(autoTitle)
      await api.updateNode(id, {
        title: autoTitle,
        width: currentWidth,
        height: adaptiveHeight,
        data: JSON.stringify({ ...parsedData, base64: b64, url: '' }),
      }).catch((err: any) => console.error('[ImageNode] 保存失败:', err))
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const onResizeEnd = async (_: any, params: { width: number; height: number }) => {
    await api.updateNode(id, { width: params.width, height: params.height })
      .catch((err: any) => console.error('[ImageNode] 保存尺寸失败:', err))
  }

  return (
    <>
      <NodeResizer
        color="var(--accent)"
        isVisible={selected}
        minWidth={140}
        minHeight={80}
        keepAspectRatio={Boolean(imgSrc)}
        onResizeEnd={onResizeEnd}
      />

      {imgSrc ? (
        /* ===== 已有图片：纯粹的本地图片展示 ===== */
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
            background: 'var(--surface-2, rgba(0,0,0,0.05))',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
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
              onLoad={(e) => {
                const imgEl = e.currentTarget
                if (imgEl.naturalWidth && imgEl.naturalHeight) {
                  const naturalRatio = imgEl.naturalWidth / imgEl.naturalHeight
                  setNodes((nds) => {
                    const cur = nds.find((n) => n.id === id)
                    if (!cur) return nds
                    const curW = cur.style?.width ? Number(cur.style.width) : (cur.width || 320)
                    const curH = cur.style?.height ? Number(cur.style.height) : (cur.height || 240)
                    const curRatio = curW / curH
                    // 若节点当前长宽比与图片自然长宽比差异超过 3%，自动平滑校准节点高度，彻底杜绝图片被裁
                    if (Math.abs(curRatio - naturalRatio) > 0.03) {
                      const adaptiveH = Math.round(curW / naturalRatio)
                      api.updateNode(id, { width: curW, height: adaptiveH }).catch(() => {})
                      return nds.map((n) =>
                        n.id === id
                          ? { ...n, style: { ...n.style, width: curW, height: adaptiveH } }
                          : n
                      )
                    }
                    return nds
                  })
                }
              }}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                pointerEvents: 'none',
                userSelect: 'none',
              }}
            />

            {fullFailed && !base64 && (
              <div style={{
                position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexDirection: 'column', gap: 8, background: 'var(--surface)'
              }}>
                <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>图片无法加载</span>
              </div>
            )}
          </div>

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
      ) : (
        /* ===== 未上传：纯粹的本地图片上传卡片 ===== */
        <div
          className={`node-box ${selected ? 'selected' : ''}`}
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'visible',
            boxSizing: 'border-box',
            minWidth: '200px',
            minHeight: '140px',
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

          <div className="node-header" style={{ cursor: 'default', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
              <span className="node-icon" style={{ userSelect: 'none', display: 'flex', alignItems: 'center' }}>
                <ImageIcon size={14} />
              </span>
              <span className="node-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {title}
              </span>
            </div>
          </div>

          <div
            className="nodrag nopan"
            onClick={() => fileRef.current?.click()}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              gap: '8px',
              cursor: 'pointer',
              background: 'var(--surface)',
              borderBottomLeftRadius: 'var(--radius-lg)',
              borderBottomRightRadius: 'var(--radius-lg)',
            }}
          >
            <div
              style={{
                width: '100%',
                height: '100%',
                border: '2px dashed var(--border)',
                borderRadius: '8px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                padding: '12px',
                boxSizing: 'border-box',
                transition: 'all 0.15s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = 'var(--accent)'
                e.currentTarget.style.background = 'var(--accent-glow, rgba(200, 155, 94, 0.05))'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--border)'
                e.currentTarget.style.background = 'transparent'
              }}
            >
              <Upload size={22} style={{ color: 'var(--accent)' }} />
              <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text)' }}>
                点击上传本地图片
              </span>
              <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                支持 JPG、PNG、WebP
              </span>
            </div>
          </div>

          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleFileChange} />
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