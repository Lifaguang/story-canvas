import { memo, useRef, useState, useEffect } from 'react'
import { Handle, Position, NodeResizer, useReactFlow } from 'reactflow'
import { Film, Upload } from 'lucide-react'
import { useStore } from '../../store'
import { api } from '../../api'

export default memo(function VideoNode({ id, data, selected }: any) {
  const fileRef = useRef<HTMLInputElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const { setNodes } = useReactFlow()
  const { renamingNodeId, setRenamingNodeId } = useStore()

  const parsedData = typeof data === 'string' ? JSON.parse(data || '{}') : (data || {})
  const rawUrl = parsedData.url || ''
  const fullUrl = rawUrl
    ? (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('data:')
        ? rawUrl
        : `http://127.0.0.1:8088${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`)
    : ''

  const [uploading, setUploading] = useState(false)
  const [title, setTitle] = useState<string>(data?.title || '新视频')
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')

  useEffect(() => {
    if (data?.title) setTitle(data.title)
  }, [data?.title])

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
    const finalTitle = renameValue.trim() || '未命名视频'
    setTitle(finalTitle)
    setRenameOpen(false)
    setNodes((nds) =>
      nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, title: finalTitle } } : n))
    )
    await api.updateNode(id, { title: finalTitle }).catch((err: any) =>
      console.error('[VideoNode] 保存标题失败:', err)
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

    let naturalWidth = 360
    let naturalHeight = 203
    try {
      const videoEl = document.createElement('video')
      const objUrl = URL.createObjectURL(file)
      videoEl.preload = 'metadata'
      await new Promise<void>((resolve) => {
        videoEl.onloadedmetadata = () => resolve()
        videoEl.onerror = () => resolve()
        videoEl.src = objUrl
      })
      if (videoEl.videoWidth && videoEl.videoHeight) {
        const ratio = videoEl.videoWidth / videoEl.videoHeight
        naturalWidth = 360
        naturalHeight = Math.round(naturalWidth / ratio) + 32 // 预留顶部标题栏高度
      }
      URL.revokeObjectURL(objUrl)
    } catch {}

    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('id', id)
      formData.append('title', autoTitle)
      formData.append('width', naturalWidth.toString())
      formData.append('height', naturalHeight.toString())
      formData.append('type', 'video')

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
                  style: { ...n.style, width: naturalWidth, height: naturalHeight },
                }
              : n
          )
        )
        setTitle(autoTitle)
      }
    } catch (err) {
      console.error('[VideoNode] 视频上传失败:', err)
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const onResizeEnd = async (_: any, params: { width: number; height: number }) => {
    await api.updateNode(id, { width: params.width, height: params.height })
      .catch((err: any) => console.error('[VideoNode] 保存尺寸失败:', err))
  }

  return (
    <>
      <NodeResizer
        color="var(--accent)"
        isVisible={selected}
        minWidth={220}
        minHeight={150}
        onResizeEnd={onResizeEnd}
      />

      <div
        className={`node-box ${selected ? 'selected' : ''}`}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'visible',
          boxSizing: 'border-box',
          minWidth: '220px',
          minHeight: '150px',
          position: 'relative',
        }}
      >
        <Handle type="target" position={Position.Left} />

        <div className="node-header" style={{ cursor: 'grab', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
            <span className="node-icon" style={{ userSelect: 'none', display: 'flex', alignItems: 'center', color: 'var(--accent)' }}>
              <Film size={14} />
            </span>
            <span className="node-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {title}
            </span>
          </div>
          <span style={{ fontSize: '10px', color: 'var(--text-muted)', flexShrink: 0 }}>视频</span>
        </div>

        {fullUrl ? (
          <div
            className="nodrag nopan"
            style={{
              flex: 1,
              position: 'relative',
              background: '#000',
              borderBottomLeftRadius: 'var(--radius-lg)',
              borderBottomRightRadius: 'var(--radius-lg)',
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <video
              src={fullUrl}
              controls
              loop
              playsInline
              preload="metadata"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </div>
        ) : (
          <div
            className="nodrag nopan"
            onClick={() => !uploading && fileRef.current?.click()}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              gap: '8px',
              cursor: uploading ? 'wait' : 'pointer',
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
                {uploading ? '正在上传视频…' : '点击上传本地视频'}
              </span>
              <span style={{ fontSize: '10.5px', color: 'var(--text-muted)' }}>
                支持 MP4、WebM、MOV（直链流式播放）
              </span>
            </div>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.mkv"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />

        {renameOpen && (
          <div
            className="nodrag nopan"
            style={{
              position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'rgba(0,0,0,0.5)', zIndex: 30, borderRadius: 'var(--radius-lg)',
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
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>重命名视频</span>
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

        <Handle type="source" position={Position.Right} />
      </div>
    </>
  )
})
