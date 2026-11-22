import { memo, useRef, useState, useEffect } from 'react'
import { Handle, Position, NodeResizer, useReactFlow } from 'reactflow'
import { Volume2, Upload } from 'lucide-react'
import { useStore } from '../../store'
import { api } from '../../api'

export default memo(function AudioNode({ id, data, selected }: any) {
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
  const [hovered, setHovered] = useState(false)
  const [title, setTitle] = useState<string>(data?.title || '新音频')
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
    const finalTitle = renameValue.trim() || '未命名音频'
    setTitle(finalTitle)
    setRenameOpen(false)
    setNodes((nds) =>
      nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, title: finalTitle } } : n))
    )
    await api.updateNode(id, { title: finalTitle }).catch((err: any) =>
      console.error('[AudioNode] 保存标题失败:', err)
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

    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('id', id)
      formData.append('title', autoTitle)
      formData.append('width', '300')
      formData.append('height', '68')
      formData.append('type', 'audio')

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
                  style: { ...n.style, width: 300, height: 68 },
                }
              : n
          )
        )
        setTitle(autoTitle)
      }
    } catch (err) {
      console.error('[AudioNode] 音频上传失败:', err)
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const onResizeEnd = async (_: any, params: { width: number; height: number }) => {
    await api.updateNode(id, { width: params.width, height: params.height })
      .catch((err: any) => console.error('[AudioNode] 保存尺寸失败:', err))
  }

  const renameOverlay = renameOpen && (
    <div
      className="nodrag nopan"
      style={{
        position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.5)', zIndex: 30, borderRadius: '8px',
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
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>重命名音频</span>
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
  )

  return (
    <>
      <NodeResizer
        color="var(--accent)"
        isVisible={selected}
        minWidth={220}
        minHeight={58}
        onResizeEnd={onResizeEnd}
      />

      {fullUrl ? (
        /* ===== 已上传音频：无外框与标题栏，鼠标移入时上方浮现文件名 ===== */
        <div
          className="ai-img-card-wrap"
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          style={{
            borderRadius: '10px',
            background: 'var(--surface)',
            outline: selected ? '2px solid var(--accent)' : 'none',
            border: selected ? 'none' : '1px solid var(--border)',
            boxShadow: 'var(--shadow-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '10px 12px',
            cursor: 'grab',
          }}
        >
          <Handle type="target" position={Position.Left} />
          <Handle type="source" position={Position.Right} />

          {/* 悬停时浮现的极简文件名标签（悬浮于上方，不遮挡播放器控件） */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              bottom: 'calc(100% + 6px)',
              maxWidth: '100%',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 8px',
              borderRadius: '6px',
              background: 'rgba(0, 0, 0, 0.72)',
              color: '#ffffff',
              fontSize: '11.5px',
              fontWeight: 500,
              pointerEvents: 'none',
              opacity: hovered ? 1 : 0,
              transform: hovered ? 'translateY(0)' : 'translateY(3px)',
              transition: 'opacity 0.15s ease, transform 0.15s ease',
              zIndex: 20,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
            }}
            title={title}
          >
            <Volume2 size={12} style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
          </div>

          <audio
            src={fullUrl}
            controls
            preload="metadata"
            className="nodrag nopan"
            style={{ width: '100%', height: '38px', display: 'block' }}
          />

          {renameOverlay}
        </div>
      ) : (
        /* ===== 未上传：上传卡片 ===== */
        <div
          className={`node-box ${selected ? 'selected' : ''}`}
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'visible',
            boxSizing: 'border-box',
            minWidth: '240px',
            minHeight: '110px',
            position: 'relative',
          }}
        >
          <Handle type="target" position={Position.Left} />

          <div className="node-header" style={{ cursor: 'default', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 }}>
              <span className="node-icon" style={{ userSelect: 'none', display: 'flex', alignItems: 'center', color: 'var(--accent)' }}>
                <Volume2 size={14} />
              </span>
              <span className="node-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {title}
              </span>
            </div>
          </div>

          <div
            className="nodrag nopan"
            onClick={() => !uploading && fileRef.current?.click()}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '10px 12px',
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
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                padding: '8px 12px',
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
              <Upload size={18} style={{ color: 'var(--accent)' }} />
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text)' }}>
                  {uploading ? '正在上传音频…' : '点击上传本地音频'}
                </span>
                <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                  支持 MP3、WAV、FLAC、OGG
                </span>
              </div>
            </div>
          </div>

          <input
            ref={fileRef}
            type="file"
            accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          {renameOverlay}
          <Handle type="source" position={Position.Right} />
        </div>
      )}
    </>
  )
})
