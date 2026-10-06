import { memo, useCallback, useRef, useEffect, useState } from 'react'
import { Handle, Position, NodeProps, useReactFlow } from 'reactflow'
import { FolderOpen } from 'lucide-react'
import { api } from '../../api'

function GroupNode({ id, data, selected }: NodeProps) {
  const { setNodes, getNode } = useReactFlow()
  const titleRef = useRef<HTMLSpanElement>(null)
  const saveTimer = useRef<any>(null)

  const color = data.color || 'var(--group-default)'
  const opacity = typeof data.opacity === 'number' ? data.opacity : 0.12

  const [localOpacity, setLocalOpacity] = useState(opacity)
  const [localColor, setLocalColor] = useState(color)

  useEffect(() => { setLocalOpacity(typeof data.opacity === 'number' ? data.opacity : 0.12) }, [data.opacity])
  useEffect(() => { setLocalColor(data.color || 'var(--group-default)') }, [data.color])

  const hexToRgba = (hex: string, op: number) => {
    const r = parseInt(hex.slice(1, 3), 16)
    const g = parseInt(hex.slice(3, 5), 16)
    const b = parseInt(hex.slice(5, 7), 16)
    return `rgba(${r},${g},${b},${op})`
  }

  const saveData = useCallback((patch: Record<string, any>) => {
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      const node = getNode(id)
      if (!node) return
      api.updateNode(id, { data: JSON.stringify({ ...node.data, ...patch }) }).catch(() => {})
    }, 500)
  }, [id, getNode])

  const onOpacityChange = useCallback((val: number) => {
    setLocalOpacity(val)
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, opacity: val } } : n))
    saveData({ opacity: val })
  }, [id, setNodes, saveData])

  const onColorChange = useCallback((val: string) => {
    setLocalColor(val)
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, color: val } } : n))
    saveData({ color: val })
  }, [id, setNodes, saveData])

  const commitTitle = useCallback(() => {
    const el = titleRef.current
    if (!el) return
    const newTitle = el.textContent?.trim() || '分组'
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, title: newTitle } } : n))
    const node = getNode(id)
    if (node) {
      api.updateNode(id, {
        title: newTitle,
        data: JSON.stringify({ ...node.data, title: newTitle }),
      }).catch(() => {})
    }
  }, [id, setNodes, getNode])

  const onResizeStart = useCallback((e: React.PointerEvent, corner: string) => {
    e.stopPropagation()
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    const node = getNode(id)
    if (!node) return
    const startPos = { x: node.position.x, y: node.position.y }
    const startW = Number(node.style?.width) || 400
    const startH = Number(node.style?.height) || 250
    const cursors: Record<string, string> = {
      tl: 'nwse-resize', tr: 'nesw-resize',
      bl: 'nesw-resize', br: 'nwse-resize',
    }
    document.body.style.cursor = cursors[corner]
    document.body.style.userSelect = 'none'

    const onMove = (me: PointerEvent) => {
      me.preventDefault()
      const dx = me.clientX - startX
      const dy = me.clientY - startY
      let newX = startPos.x, newY = startPos.y, newW = startW, newH = startH
      if (corner.includes('r')) newW = Math.max(200, startW + dx)
      if (corner.includes('l')) { newW = Math.max(200, startW - dx); newX = startPos.x + (startW - newW) }
      if (corner.includes('b')) newH = Math.max(150, startH + dy)
      if (corner.includes('t')) { newH = Math.max(150, startH - dy); newY = startPos.y + (startH - newH) }
      setNodes(nds => nds.map(n => n.id === id ? {
        ...n,
        position: { x: newX, y: newY },
        style: { ...n.style, width: newW, height: newH },
      } : n))
    }

    const onUp = () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      const n = getNode(id)
      if (n) {
        api.updateNode(id, {
          x: n.position.x, y: n.position.y,
          width: Number(n.style?.width) || 400,
          height: Number(n.style?.height) || 250,
        }).catch(() => {})
      }
    }

    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }, [id, setNodes, getNode])

  const borderColor = hexToRgba(localColor, Math.min(localOpacity + 0.15, 0.45))
  const title = data.title || ''

  const dots = [
    { c: 'tl', style: { top: -5, left: -5 } },
    { c: 'tr', style: { top: -5, right: -5 } },
    { c: 'bl', style: { bottom: -5, left: -5 } },
    { c: 'br', style: { bottom: -5, right: -5 } },
  ]

  return (
    <div
      className="group-wrap"
      style={{
        background: hexToRgba(localColor, localOpacity),
        border: `1.5px dashed ${borderColor}`,
      }}
    >
      {/* 左右 Handle */}
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Right} />

      {/* 未选中：水印标题 */}
      {!selected && title && (
        <div style={{
          position: 'absolute', inset: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '24px 20px', pointerEvents: 'none', overflow: 'hidden',
        }}>
          <span style={{
            fontFamily: 'var(--font-display)',
            fontSize: (() => {
              const node = getNode(id)
              const nodeW = Number(node?.style?.width) || 400
              const maxW = nodeW - 80
              const fitSize = Math.floor(maxW / (title.length * 1.15))
              return Math.max(18, Math.min(fitSize, 72))
            })(),
            color: hexToRgba(localColor, Math.min(localOpacity + 0.3, 0.7)),
            whiteSpace: 'nowrap', letterSpacing: '0.06em',
            fontWeight: 400, fontStyle: 'italic',
            userSelect: 'none', overflow: 'hidden',
            textOverflow: 'ellipsis', maxWidth: '100%', lineHeight: 1.2,
          }}>
            {title}
          </span>
        </div>
      )}

      {/* 选中：编辑区 */}
      {selected && (
        <>
          <div className="nodrag" style={{ padding: '10px 14px 8px', cursor: 'default', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 12, opacity: 0.5 }}><FolderOpen size={14} /></span>
            <span
              ref={titleRef}
              className="group-title-text"
              contentEditable
              suppressContentEditableWarning
              onBlur={commitTitle}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur() } }}
              onPointerDown={(e) => e.stopPropagation()}
              dangerouslySetInnerHTML={{ __html: title || '分组' }}
            />
          </div>

          <div className="nodrag" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 14px 6px' }} onPointerDown={(e) => e.stopPropagation()}>
            <input type="color" value={localColor} onChange={(e) => onColorChange(e.target.value)} onPointerDown={(e) => e.stopPropagation()} className="group-color-btn" title="选择颜色" />
            <span style={{ fontSize: 10, color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>透明</span>
            <input type="range" min={5} max={60} value={Math.round(localOpacity * 100)} onChange={(e) => onOpacityChange(Number(e.target.value) / 100)} onPointerDown={(e) => e.stopPropagation()} className="group-opacity-track" />
            <span className="group-opacity-val">{Math.round(localOpacity * 100)}%</span>
          </div>
        </>
      )}

      {/* 四角拖拽 */}
      {dots.map(({ c, style }) => (
        <div
          key={c}
          className={`resize-dot ${selected ? '' : 'hidden'}`}
          style={{ ...style, cursor: c === 'tl' || c === 'br' ? 'nwse-resize' : 'nesw-resize' }}
          onPointerDown={(e) => onResizeStart(e, c)}
        />
      ))}
    </div>
  )
}

export default memo(GroupNode)
