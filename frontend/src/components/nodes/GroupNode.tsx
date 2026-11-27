import { memo, useCallback, useRef, useEffect, useState } from 'react'
import { Handle, Position, NodeProps, useReactFlow, useNodes } from 'reactflow'
import { Folder, Ungroup, Palette, Minimize2 } from 'lucide-react'
import { api } from '../../api'
import { canvasHistoryApi } from '../Canvas'
import { getStoredGroupId } from '../../utils/parse'
import { GROUP_MIN_H, GROUP_MIN_W } from '../../utils/placement'
import {
  getNodeBounds,
  resolveEnclosingGroupId,
  computeGroupExpansionUpdates,
  applyGroupRectMap,
} from '../../utils/position'

const PRESET_COLORS = [
  { name: '琥珀金', value: '#c89b5e' },
  { name: '群青蓝', value: '#4a80d4' },
  { name: '松石绿', value: '#3ea074' },
  { name: '暮云紫', value: '#8b68c8' },
  { name: '珊瑚红', value: '#d45d52' },
  { name: '极简灰', value: '#737984' },
]

function normalizeColor(color?: string): string {
  if (!color || color === 'var(--group-default)') return '#c89b5e'
  if (color.startsWith('#')) return color
  return '#c89b5e'
}

function hexToRgba(hex: string, op: number): string {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex
  let r = 200, g = 155, b = 94
  if (clean.length === 6) {
    r = parseInt(clean.slice(0, 2), 16) || 200
    g = parseInt(clean.slice(2, 4), 16) || 155
    b = parseInt(clean.slice(4, 6), 16) || 94
  } else if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16) || 200
    g = parseInt(clean[1] + clean[1], 16) || 155
    b = parseInt(clean[2] + clean[2], 16) || 94
  }
  return `rgba(${r}, ${g}, ${b}, ${op})`
}

function GroupNode({ id, data, selected }: NodeProps) {
  const { setNodes, getNode, getNodes } = useReactFlow()
  const allNodes = useNodes()
  const saveTimer = useRef<any>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const colorInputRef = useRef<HTMLInputElement>(null)

  const [localColor, setLocalColor] = useState(() => normalizeColor(data.color))
  const [localOpacity, setLocalOpacity] = useState(() => typeof data.opacity === 'number' ? data.opacity : 0.12)
  const [isEditingTitle, setIsEditingTitle] = useState(false)
  const [titleInput, setTitleInput] = useState(data.title || '新分组')

  const currColor = normalizeColor(localColor)

  useEffect(() => {
    setLocalColor(normalizeColor(data.color))
  }, [data.color])

  useEffect(() => {
    if (typeof data.opacity === 'number') {
      setLocalOpacity(data.opacity)
    }
  }, [data.opacity])

  useEffect(() => {
    setTitleInput(data.title || '新分组')
  }, [data.title])

  useEffect(() => {
    if (isEditingTitle) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [isEditingTitle])

  const saveData = useCallback((patch: Record<string, any>) => {
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      const node = getNode(id)
      if (!node) return
      api.updateNode(id, { data: JSON.stringify({ ...node.data, ...patch }) }).catch(() => {})
    }, 400)
  }, [id, getNode])

  const onColorChange = useCallback((val: string) => {
    setLocalColor(val)
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, color: val } } : n))
    saveData({ color: val })
  }, [id, setNodes, saveData])

  const onOpacityChange = useCallback((val: number) => {
    setLocalOpacity(val)
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, opacity: val } } : n))
    saveData({ opacity: val })
  }, [id, setNodes, saveData])

  const handleTitleSubmit = useCallback(() => {
    setIsEditingTitle(false)
    const newTitle = titleInput.trim() || '新分组'
    setTitleInput(newTitle)
    setNodes(nds => nds.map(n => n.id === id ? { ...n, data: { ...n.data, title: newTitle } } : n))
    const node = getNode(id)
    if (node) {
      api.updateNode(id, {
        title: newTitle,
        data: JSON.stringify({ ...node.data, title: newTitle }),
      }).catch(() => {})
    }
  }, [id, titleInput, setNodes, getNode])

  // 快捷一键解组（保留成员，支持撤销）
  const handleUngroup = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    canvasHistoryApi.pushHistory()
    const members = allNodes.filter(n => getStoredGroupId(n) === id)

    setNodes(nds => nds.filter(n => n.id !== id).map(n => {
      if (getStoredGroupId(n) === id) {
        return { ...n, data: { ...n.data, group_id: '' } }
      }
      return n
    }))

    const memberPromises = members.map(m =>
      api.updateNode(m.id, { group_id: '', x: m.position.x, y: m.position.y }).catch(() => {})
    )
    Promise.all([...memberPromises, api.deleteNode(id).catch(() => {})]).catch(() => {})
  }, [id, allNodes, setNodes])

  // 一键贴合收紧边框
  const handleFitToMembers = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    const latestNodes = getNodes()
    const updates = computeGroupExpansionUpdates(latestNodes, [id], undefined, { shrinkToFit: true })
    const rect = updates[id]
    if (!rect) return

    canvasHistoryApi.pushHistory()
    setNodes(nds => applyGroupRectMap(nds, updates))
    api.updateNode(id, rect).catch(() => {})
  }, [id, getNodes, setNodes])

  // 四角缩放逻辑（同步包含关系并支持撤销）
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
    let lastRect = { x: startPos.x, y: startPos.y, width: startW, height: startH }
    let historyPushed = false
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
      if (!historyPushed && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
        historyPushed = true
        canvasHistoryApi.pushHistory()
      }
      let newX = startPos.x, newY = startPos.y, newW = startW, newH = startH
      if (corner.includes('r')) newW = Math.max(GROUP_MIN_W, startW + dx)
      if (corner.includes('l')) { newW = Math.max(GROUP_MIN_W, startW - dx); newX = startPos.x + (startW - newW) }
      if (corner.includes('b')) newH = Math.max(GROUP_MIN_H, startH + dy)
      if (corner.includes('t')) { newH = Math.max(GROUP_MIN_H, startH - dy); newY = startPos.y + (startH - newH) }
      lastRect = { x: newX, y: newY, width: newW, height: newH }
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
      const latestNodes = applyGroupRectMap(getNodes(), { [id]: lastRect })
      const membershipChanges: Array<{ id: string; x: number; y: number; group_id: string }> = []
      const syncedNodes = latestNodes.map(item => {
        if (item.id === id || item.type === 'group') return item
        const curGid = getStoredGroupId(item)
        const box = getNodeBounds(item, latestNodes)
        const enclosingId = resolveEnclosingGroupId(box, latestNodes)
        if (curGid === id && enclosingId !== id) {
          membershipChanges.push({ id: item.id, x: box.x, y: box.y, group_id: enclosingId })
          return { ...item, data: { ...item.data, group_id: enclosingId } }
        }
        if (!curGid && enclosingId === id) {
          membershipChanges.push({ id: item.id, x: box.x, y: box.y, group_id: id })
          return { ...item, data: { ...item.data, group_id: id } }
        }
        return item
      })
      if (membershipChanges.length > 0) {
        setNodes(syncedNodes)
      }
      Promise.all([
        api.updateNode(id, {
          x: lastRect.x,
          y: lastRect.y,
          width: lastRect.width,
          height: lastRect.height,
        }).catch(() => {}),
        ...membershipChanges.map(ch =>
          api.updateNode(ch.id, { group_id: ch.group_id, x: ch.x, y: ch.y }).catch(() => {})
        ),
      ]).catch(() => {})
    }

    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }, [id, setNodes, getNode, getNodes])

  const childCount = allNodes.filter(n => getStoredGroupId(n) === id).length
  const isCustomColor = !PRESET_COLORS.some(c => c.value.toLowerCase() === currColor.toLowerCase())

  const dots = [
    { c: 'tl', style: { top: -5, left: -5 } },
    { c: 'tr', style: { top: -5, right: -5 } },
    { c: 'bl', style: { bottom: -5, left: -5 } },
    { c: 'br', style: { bottom: -5, right: -5 } },
  ]

  const containerStyle = {
    background: hexToRgba(currColor, localOpacity),
    border: selected
      ? `1.5px solid ${hexToRgba(currColor, 0.85)}`
      : `1.5px dashed ${hexToRgba(currColor, Math.min(localOpacity + 0.25, 0.5))}`,
    boxShadow: selected
      ? `0 0 0 1px ${hexToRgba(currColor, 0.25)}, 0 8px 24px -4px rgba(0, 0, 0, 0.25)`
      : 'none',
  }

  return (
    <div className="group-wrap" style={containerStyle}>
      {/* 左右 Handle */}
      <Handle type="target" position={Position.Left} style={{ opacity: 0, pointerEvents: 'none', display: 'none' }} />
      <Handle type="source" position={Position.Right} style={{ opacity: 0, pointerEvents: 'none', display: 'none' }} />

      {/* ── 顶部左上角常驻标头标签（支持按住标题栏拖拽整组，双击重命名） ── */}
      <div
        className={isEditingTitle ? 'group-header-tag nodrag' : 'group-header-tag'}
        onDoubleClick={(e) => {
          e.stopPropagation()
          setIsEditingTitle(true)
        }}
        title="按住可拖拽整组，双击修改分组名称"
      >
        <Folder size={13} className="group-header-icon" style={{ color: currColor }} />
        {isEditingTitle ? (
          <input
            ref={inputRef}
            type="text"
            className="group-title-input"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            onBlur={handleTitleSubmit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleTitleSubmit()
              if (e.key === 'Escape') {
                setTitleInput(data.title || '新分组')
                setIsEditingTitle(false)
              }
            }}
            onPointerDown={(e) => e.stopPropagation()}
          />
        ) : (
          <span className="group-title-label">{titleInput}</span>
        )}
        {childCount > 0 && (
          <span className="group-count-badge">
            {childCount} 节点
          </span>
        )}
      </div>

      {/* ── 选中时悬浮工具胶囊岛（极简调色 + 自定义颜色 + 透明度 + 一键解组） ── */}
      {selected && (
        <div
          className="group-action-island nodrag"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {/* 预设调色盘 */}
          <div className="group-color-palette" title="切换分组预设色">
            {PRESET_COLORS.map(c => (
              <button
                key={c.value}
                className={`group-color-dot ${currColor.toLowerCase() === c.value.toLowerCase() ? 'active' : ''}`}
                style={{ backgroundColor: c.value }}
                onClick={(e) => {
                  e.stopPropagation()
                  onColorChange(c.value)
                }}
                title={c.name}
              />
            ))}

            {/* 自定义颜色拾色器 */}
            <button
              type="button"
              className={`group-color-custom-btn nodrag ${isCustomColor ? 'active' : ''}`}
              title="自定义拾色"
              style={{
                borderColor: isCustomColor ? currColor : undefined,
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                if (colorInputRef.current) {
                  try {
                    if ('showPicker' in HTMLInputElement.prototype) {
                      colorInputRef.current.showPicker()
                      return
                    }
                  } catch {}
                  colorInputRef.current.click()
                }
              }}
            >
              <Palette
                size={11}
                style={{
                  color: isCustomColor ? currColor : 'var(--text-muted)',
                  pointerEvents: 'none',
                }}
              />
              <input
                ref={colorInputRef}
                type="color"
                value={currColor}
                className="nodrag"
                onChange={(e) => onColorChange(e.target.value)}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  inset: 0,
                  opacity: 0,
                  width: '100%',
                  height: '100%',
                  cursor: 'pointer',
                }}
              />
            </button>
          </div>

          <span className="group-island-sep" />

          {/* 背景透明度调节 */}
          <div className="group-opacity-control" title="调整背景透明度">
            <span className="group-opacity-label">透明</span>
            <input
              type="range"
              min={4}
              max={60}
              value={Math.round(localOpacity * 100)}
              onChange={(e) => onOpacityChange(Number(e.target.value) / 100)}
              className="group-opacity-slider"
              style={{ accentColor: currColor }}
            />
            <span className="group-opacity-text">{Math.round(localOpacity * 100)}%</span>
          </div>

          <span className="group-island-sep" />

          {childCount > 0 && (
            <>
              <button
                className="group-island-btn"
                onClick={handleFitToMembers}
                title="自动收缩或扩展边框以贴合组内成员"
              >
                <Minimize2 size={13} />
                <span>贴合</span>
              </button>
              <span className="group-island-sep" />
            </>
          )}

          {/* 一键解组 */}
          <button
            className="group-island-btn"
            onClick={handleUngroup}
            title="解除分组 (保留内部节点)"
          >
            <Ungroup size={13} />
            <span>解组</span>
          </button>
        </div>
      )}

      {/* ── 四角微光缩放手柄 ── */}
      {selected && dots.map(({ c, style }) => (
        <div
          key={c}
          className="group-resize-handle"
          style={{
            ...style,
            borderColor: currColor,
            cursor: c === 'tl' || c === 'br' ? 'nwse-resize' : 'nesw-resize',
          }}
          onPointerDown={(e) => onResizeStart(e, c)}
        />
      ))}
    </div>
  )
}

export default memo(GroupNode)
