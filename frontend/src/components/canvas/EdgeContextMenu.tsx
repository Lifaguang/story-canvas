import React from 'react'
import { Scissors, Link2, Tag } from 'lucide-react'
import { useAppStore } from '../../stores/appStore'
import { api } from '../../api'

const RELATIONS = [
  { type: 'inherit', label: '继承关系 (默认)', color: 'text-blue-400' },
  { type: 'reference', label: '参考借鉴', color: 'text-emerald-400' },
  { type: 'conflict', label: '剧本冲突', color: 'text-red-400' },
  { type: 'weak', label: '弱相关 / 虚线', color: 'text-slate-400' },
]

export default function EdgeContextMenu() {
  const { edgeMenu, setEdgeMenu, triggerRefresh } = useAppStore()

  if (!edgeMenu) return null

  const { x, y, edgeId, edgeType, note } = edgeMenu

  const handleUpdateType = async (newType: string) => {
    setEdgeMenu(null)
    try {
      await api.updateEdge(edgeId, { type: newType, note })
      triggerRefresh()
    } catch (err) {
      console.error(err)
    }
  }

  const handleDelete = async () => {
    setEdgeMenu(null)
    try {
      await api.deleteEdge(edgeId)
      triggerRefresh()
    } catch (err) {
      console.error(err)
    }
  }

  return (
    <div
      style={{ left: x, top: y }}
      className="fixed z-50 min-w-[180px] rounded-2xl border border-canvas-border bg-canvas-panel/95 p-1.5 shadow-2xl backdrop-blur-xl text-xs space-y-1"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="px-3 py-1.5 font-bold text-[11px] text-canvas-muted uppercase tracking-wider border-b border-canvas-border/50">
        连线语义属性
      </div>

      {RELATIONS.map((r) => (
        <button
          key={r.type}
          onClick={() => handleUpdateType(r.type)}
          className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left transition ${
            edgeType === r.type ? 'bg-canvas-hover font-semibold' : 'hover:bg-canvas-hover'
          }`}
        >
          <span className={r.color}>{r.label}</span>
          {edgeType === r.type && <span className="text-[10px] text-blue-400">✓</span>}
        </button>
      ))}

      <div className="border-t border-canvas-border/50 pt-1">
        <button
          onClick={handleDelete}
          className="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-red-400 hover:bg-red-500/10 transition"
        >
          <Scissors className="h-3.5 w-3.5" />
          <span>切断此连线</span>
        </button>
      </div>
    </div>
  )
}
