import { memo, useRef, useState, useEffect } from 'react'
import { Handle, Position, NodeResizer, useReactFlow } from 'reactflow'
import { ImageIcon } from 'lucide-react'
import { useStore } from '../../store'
import { api } from '../../api'

export default memo(function ImageNode({ id, data, selected }: any) {
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const { setNodes } = useReactFlow()
  const { renamingNodeId, setRenamingNodeId } = useStore()

  const parsedData = typeof data === 'string' ? JSON.parse(data || '{}') : data
  const [base64, setBase64] = useState<string>(parsedData.base64 || '')
  const imgSrc = parsedData.url ? `http://127.0.0.1:8088${parsedData.url}` : base64

  const [title, setTitle] = useState<string>(data.title || '新图片')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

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
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const b64 = ev.target?.result as string
      const img = new Image()
      img.onload = async () => {
        const ratio = img.naturalWidth / img.naturalHeight
        const currentWidth = 320
        const adaptiveHeight = Math.round(currentWidth / ratio)
        setNodes((nds) =>
          nds.map((n) =>
            n.id === id
              ? { ...n, data: { ...n.data, base64: b64 }, title: autoTitle, style: { ...n.style, width: currentWidth, height: adaptiveHeight } }
              : n
          )
        )
        setBase64(b64)
        setTitle(autoTitle)
        await api.updateNode(id, {
          title: autoTitle, width: currentWidth, height: adaptiveHeight,
          data: JSON.stringify({ ...parsedData, base64: b64 })
        }).catch((err: any) => console.error('[ImageNode] 保存失败:', err))
      }
      img.src = b64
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
        minWidth={120}
        minHeight={60}
        keepAspectRatio={true}
        onResizeEnd={onResizeEnd}
      />

      {imgSrc ? (
        /* ===== 有图片：纯图片节点，无标题栏 ===== */
        <div
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            boxSizing: 'border-box',
            /* ⚠️ 外层不设 overflow:hidden，Handle 才不会被裁切 */
            outline: selected ? '2px solid var(--accent)' : 'none',
            borderRadius: '6px',
          }}
        >
          {/* Handle 放外层，不受图片容器裁切 */}
          <Handle type="target" position={Position.Left} style={{ zIndex: 20 }} />
          <Handle type="source" position={Position.Right} style={{ zIndex: 20 }} />

          {/* 图片独立容器，overflow:hidden 只裁切这里 */}
          <div style={{
            position: 'absolute',
            top: 0, left: 0, width: '100%', height: '100%',
            overflow: 'hidden',
            borderRadius: '6px',
          }}>
            <img
              src={imgSrc}
              alt={title}
              loading="lazy"
              decoding="async"
              onError={(e) => {
                const target = e.currentTarget
                if (parsedData.url) {
                  target.style.display = 'none'
                  const sib = target.nextElementSibling as HTMLElement | null
                  if (sib) sib.style.display = 'flex'
                }
              }}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', objectFit: 'cover' }}
            />

            {parsedData.url && (
              <div style={{
                position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
                display: 'none', alignItems: 'center', justifyContent: 'center',
                flexDirection: 'column', gap: 8, background: 'var(--surface)'
              }}>
                <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>图片无法加载</span>
                <button
                  onClick={() => fileRef.current?.click()}
                  style={{ padding: '4px 12px', cursor: 'pointer', background: 'var(--accent)', border: 'none', borderRadius: '4px', color: 'var(--text-on-accent)', fontSize: 11 }}
                >重新上传</button>
              </div>
            )}
          </div>

          {/* 重命名弹窗 — 用项目真实 CSS 变量，跟随主题 */}
          {renameOpen && (
            <div
              className="nodrag nopan"
              style={{
                position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: 'rgba(0,0,0,0.45)', zIndex: 30, borderRadius: '6px',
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

          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleFileChange} />
        </div>
      ) : (
        /* ===== 无图片：正常带标题栏节点 ===== */
        <div
          className={`node-box node-chat ${selected ? 'selected' : ''}`}
          style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box' }}
        >
          <Handle type="target" position={Position.Left} />
          <div className="node-header" style={{ cursor: 'default' }}>
            <span className="node-icon" style={{ userSelect: 'none' }}><ImageIcon size={14} /></span>
            <span className="node-title" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {title}
            </span>
          </div>
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <button
              onClick={() => fileRef.current?.click()}
              style={{ padding: '8px 16px', cursor: 'pointer', background: 'transparent', border: '1px dashed var(--border)', borderRadius: '6px', color: 'var(--text-muted)' }}
            >
              选择图片
            </button>
          </div>
          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleFileChange} />
          <Handle type="source" position={Position.Right} />
        </div>
      )}
    </>
  )
})