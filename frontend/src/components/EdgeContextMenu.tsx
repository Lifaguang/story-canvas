import { useRef, useEffect, useState } from 'react'
import { useStore } from '../store'
import { api } from '../api'
import { Pencil, Trash2 } from 'lucide-react'
import type { CanvasEdgeData } from '../types'

const EDGE_OPTIONS = [
  { type: 'inherit',   label: '情节继承', color: 'var(--edge-inherit)', desc: '因果/顺序关系' },
  { type: 'reference', label: '伏笔参考', color: 'var(--edge-reference)', desc: '伏笔/暗示关系' },
  { type: 'conflict',  label: '矛盾冲突', color: 'var(--edge-conflict)', desc: '冲突/对立关系' },
  { type: 'weak',      label: '弱关联',   color: 'var(--edge-weak)',    desc: '弱/模糊关联' },
]

export default function EdgeContextMenu() {
  const { edgeMenu, closeEdgeMenu, refresh } = useStore()
  const ref = useRef<HTMLDivElement>(null)
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (edgeMenu) {
      setNote(edgeMenu.note || '')
      setEditing(false)
    }
  }, [edgeMenu])

  // 点击外部关闭
  useEffect(() => {
    if (!edgeMenu) return
    const handleDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        closeEdgeMenu()
      }
    }
    document.addEventListener('pointerdown', handleDown, true)
    return () => document.removeEventListener('pointerdown', handleDown, true)
  }, [edgeMenu, closeEdgeMenu])

  if (!edgeMenu) return null

  const changeType = (newType: string) => {
    console.log('[edge-menu] change type:', edgeMenu.edgeId, '->', newType)
    api.updateEdge(edgeMenu.edgeId, { type: newType as CanvasEdgeData['type'] })
      .then(() => { console.log('[edge-menu] update OK'); refresh() })
      .catch(err => console.error('[edge-menu] update failed:', err))
    closeEdgeMenu()
  }

  const saveNote = () => {
    console.log('[edge-menu] save note:', edgeMenu.edgeId, note)
    api.updateEdge(edgeMenu.edgeId, { note })
      .then(() => { console.log('[edge-menu] note OK'); refresh() })
      .catch(err => console.error('[edge-menu] note failed:', err))
    closeEdgeMenu()
  }

  const deleteEdge = () => {
    console.log('[edge-menu] delete:', edgeMenu.edgeId)
    api.deleteEdge(edgeMenu.edgeId)
      .then(() => { console.log('[edge-menu] delete OK'); refresh() })
      .catch(err => console.error('[edge-menu] delete failed:', err))
    closeEdgeMenu()
  }

  return (
    <div
      ref={ref}
      className="edge-menu"
      style={{ left: edgeMenu.x, top: edgeMenu.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="edge-menu-label">连线类型</div>

      <div className="edge-menu-grid">
        {EDGE_OPTIONS.map(opt => (
          <button
            key={opt.type}
            className={`edge-menu-type ${edgeMenu.edgeType === opt.type ? 'active' : ''}`}
            onPointerDown={(e) => {
              e.stopPropagation()
              e.preventDefault()
              changeType(opt.type)
            }}
          >
            <span className="edge-menu-dot" style={{ background: opt.color }} />
            <span>{opt.label}</span>
          </button>
        ))}
      </div>

      <div className="edge-menu-sep" />

      <div className="edge-menu-note-section">
        {!editing ? (
          <button
            className="edge-menu-btn"
            onPointerDown={(e) => {
              e.stopPropagation()
              e.preventDefault()
              setEditing(true)
            }}
          >
            <span><Pencil size={14} /></span>
            <span>{edgeMenu.note ? '编辑备注' : '添加备注'}</span>
          </button>
        ) : (
          <div className="edge-menu-note-edit">
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="输入备注..."
              rows={3}
              autoFocus
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveNote() }
                if (e.key === 'Escape') setEditing(false)
              }}
            />
            <button
              className="edge-menu-save"
              onPointerDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                saveNote()
              }}
            >
              保存
            </button>
          </div>
        )}

        {edgeMenu.note && !editing && (
          <div className="edge-menu-note-preview">{edgeMenu.note}</div>
        )}
      </div>

      <div className="edge-menu-sep" />

      <button
        className="edge-menu-btn danger"
        onPointerDown={(e) => {
          e.stopPropagation()
          e.preventDefault()
          deleteEdge()
        }}
      >
        <span><Trash2 size={14} /></span>
        <span>删除连线</span>
      </button>
    </div>
  )
}
